-- Owner decision 2026-12-03: the customer's payment period is counted from the day the invoice is actually sent.
-- 1. Approval of an unsent grouped draft is refused when its frozen term is shorter than the 20 days that apply,
--    also for drafts prepared before the 20-day rule. The refusal carries the required due date (if sent today)
--    in DETAIL so the handler can update the draft and approve again.
-- 2. The due date is computed again at send: send date + max(term, 20). A delay never shortens the period.
-- 3. Consumer invoices (Elhandel 2025 K point 4.1): the due date falls no earlier than the 28th of the due month.
--    A later agreed date wins. Only customer_type 'business' uses the business rule; a missing customer or any
--    other type gets the stricter consumer rule (fail closed).
-- 4. Already sent (issued) invoices keep their outcome and due date: the idempotent replay returns before any check
--    and nothing is backfilled.
-- Single invoices: the shared approval rule now also requires 20 days for the legacy file_default basis.
-- Their due date is computed at send by the application with the same rule (lib/billing/invoicePaymentPeriod.ts).
BEGIN;

CREATE FUNCTION public.gridex_invoice_required_due_date_v1(p_send_date date, p_payment_days integer, p_consumer boolean)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
  SELECT CASE
    WHEN p_send_date IS NULL OR p_payment_days IS NULL OR p_payment_days < 0 THEN NULL
    WHEN coalesce(p_consumer, true) AND extract(day FROM p_send_date + greatest(p_payment_days, 20)) < 28
      THEN date_trunc('month', p_send_date + greatest(p_payment_days, 20))::date + 27
    ELSE p_send_date + greatest(p_payment_days, 20)
  END
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_required_due_date_v1(date,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_required_due_date_v1(date,integer,boolean) TO service_role;

CREATE FUNCTION gridex_invoice_groups.customer_is_consumer_v1(p_company uuid, p_customer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT coalesce((SELECT c.customer_type IS DISTINCT FROM 'business' FROM public.customers c
                   WHERE c.company_id = p_company AND c.id = p_customer), true)
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.customer_is_consumer_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION gridex_invoice_groups.require_payment_period_v1(p_company uuid, p_customer uuid, p_snapshot jsonb)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  days integer;
  send_date date := (transaction_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF jsonb_typeof(p_snapshot->'paymentTermsDueDays') = 'number' AND (p_snapshot->>'paymentTermsDueDays') ~ '^[0-9]{1,3}$' THEN
    days := (p_snapshot->>'paymentTermsDueDays')::integer;
  END IF;
  IF days IS NULL OR days < 20 THEN
    RAISE EXCEPTION 'invoice_payment_period_too_short' USING ERRCODE = '23514',
      DETAIL = jsonb_build_object(
        'requiredDueDate', public.gridex_invoice_required_due_date_v1(send_date, 20,
          gridex_invoice_groups.customer_is_consumer_v1(p_company, p_customer)),
        'requiredPaymentDays', 20, 'draftPaymentDays', days)::text;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.require_payment_period_v1(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;

DO $change$
DECLARE
  approve constant regprocedure := 'public.gridex_approve_consolidated_invoice_draft_v1(uuid,uuid,uuid,text)'::regprocedure;
  finish constant regprocedure := 'public.gridex_finish_consolidated_invoice_v1(uuid,uuid,uuid,text,text,text)'::regprocedure;
  fn record;
  approve_old constant text := $a_old$
 -- The same authority and source reads used in preparation must still agree.$a_old$;
  approve_new constant text := $a_new$
 -- Owner decision 2026-12-03: an unsent draft whose term is shorter than the one that applies is not approved.
 PERFORM gridex_invoice_groups.require_payment_period_v1(p_company_id,grouped.customer_id,invoice.calculation_snapshot);
 -- The same authority and source reads used in preparation must still agree.$a_new$;
  finish_old constant text := $f_old$    due_value := (clock AT TIME ZONE 'Europe/Stockholm')::date + (invoice.calculation_snapshot->>'paymentTermsDueDays')::int;$f_old$;
  finish_new constant text := $f_new$    -- Owner decision 2026-12-03: counted from the actual send date; consumer due dates no earlier than the 28th.
    PERFORM gridex_invoice_groups.require_payment_period_v1(p_company_id,draft.customer_id,invoice.calculation_snapshot);
    due_value := public.gridex_invoice_required_due_date_v1((clock AT TIME ZONE 'Europe/Stockholm')::date,
      (invoice.calculation_snapshot->>'paymentTermsDueDays')::int,
      gridex_invoice_groups.customer_is_consumer_v1(p_company_id,draft.customer_id));$f_new$;
  targets constant jsonb := jsonb_build_array(
    jsonb_build_object('oid', approve::oid, 'pre', '0c3b4a642de09fe3866d79d8b300454ba74148356b54f57307e048a435e81b43',
      'post', '8e456c586f0029afa4290c1585664f41af1f5292f1862c064d4ad3120f38152c', 'old', approve_old, 'new', approve_new),
    jsonb_build_object('oid', finish::oid, 'pre', 'fba69eca00e595649f2b8d343158f4c861517bf45af3d19c49951d740d0fa599',
      'post', '83faa79541d9b4f7e18c85b6ba526b2043418ba1aea24333d8dceda3b862adf3', 'old', finish_old, 'new', finish_new));
  target jsonb;
  body_hash text;
BEGIN
  FOR target IN SELECT value FROM jsonb_array_elements(targets) LOOP
    SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid) AS definition, to_jsonb(p) - 'prosrc' AS metadata, p.prosecdef
      INTO STRICT fn FROM pg_proc p WHERE p.oid = (target->>'oid')::oid;
    body_hash := encode(sha256(convert_to(fn.prosrc, 'UTF8')), 'hex');
    CONTINUE WHEN body_hash = target->>'post';
    IF body_hash IS DISTINCT FROM target->>'pre' OR fn.prosecdef IS NOT TRUE
      OR strpos(fn.prosrc, target->>'old') = 0 OR strpos(fn.prosrc, target->>'new') > 0 THEN
      RAISE EXCEPTION 'invoice_payment_period_preimage_required:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(fn.definition, fn.prosrc, replace(fn.prosrc, target->>'old', target->>'new'));
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM fn.metadata
      OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = fn.oid) IS DISTINCT FROM target->>'post' THEN
      RAISE EXCEPTION 'invoice_payment_period_install_failed:%', fn.oid::regprocedure USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$change$;

-- Same rule as 20261203100200, except that a legacy file_default term also needs at least 20 days.
CREATE OR REPLACE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(
  p_company_id uuid,
  p_provider text,
  p_terms jsonb,
  p_calculation jsonb,
  p_configuration jsonb,
  p_configuration_sha256 text
) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $$
  SELECT coalesce(CASE
    WHEN jsonb_typeof(p_calculation) = 'object' AND p_calculation ? 'payment_terms' THEN
      p_terms->>'basis' = 'company_settings'
      AND jsonb_typeof(p_terms->'payment_days') = 'number'
      AND (p_terms->>'payment_days') ~ '^[0-9]{1,2}$'
      AND (p_terms->>'payment_days')::integer BETWEEN 20 AND 90
      AND jsonb_typeof(p_calculation->'payment_terms') = 'object'
      AND p_calculation#>>'{payment_terms,source}' = 'company_billing_settings'
      AND p_calculation#>'{payment_terms,due_days}' = p_terms->'payment_days'
      AND coalesce(p_configuration_sha256, '') ~ '^[0-9a-f]{64}$'
      AND p_calculation->>'billing_configuration_snapshot_sha256' = p_configuration_sha256
      AND p_configuration->>'schema' = 'billing_configuration_v1'
      AND p_configuration->>'company_id' = p_company_id::text
      AND p_configuration#>>'{payment_terms,defaulted}' = 'false'
      AND p_configuration#>'{payment_terms,dueDays}' = p_terms->'payment_days'
    ELSE
      (p_provider IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'file_default'
        AND jsonb_typeof(p_terms->'payment_days') = 'number'
        AND (p_terms->>'payment_days') ~ '^[1-9][0-9]{0,2}$'
        AND (p_terms->>'payment_days')::integer BETWEEN 20 AND 365)
      OR (p_provider NOT IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'provider_config'
        AND p_terms->'payment_days' = 'null'::jsonb)
  END, false)
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) TO service_role;
COMMIT;
