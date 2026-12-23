-- Gallring av sparade fakturakopior (20261231891200) och godkända uppskattningar (20261231892000).
--
-- Förteckningen docs/gdpr/erasure-flow.md, raden accounting_records: räkenskapsinformation bevaras till utgången av det
-- sjunde kalenderåret efter det år då räkenskapsåret avslutades (bokföringslagen 7 kap. 2 §, samma beräkning som
-- gridex_bookkeeping_retention_end_v1). Kopian och en uppskattning som ligger till grund för en faktura följer den regeln.
-- En uppskattning som aldrig fakturerades är ingen räkenskapsinformation: den gallras 36 månader efter perioden, som
-- mätvärdena (normalized_metering_values).
--
-- Rättslig spärr (legal_hold) och begränsad behandling stoppar gallringen. När kunden anonymiseras tas det bort som har
-- passerat sin tid; anonymisering tillåts först efter lagringstiden. Före tiden går kopian fortfarande inte att ta bort.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_invoice_copies.customer_is_held_v1(p_company uuid, p_customer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (SELECT FROM public.customers c WHERE (c.company_id, c.id) = (p_company, p_customer) AND c.legal_hold)
    OR EXISTS (SELECT FROM public.customer_processing_restrictions r WHERE (r.company_id, r.customer_id) = (p_company, p_customer) AND r.status IN ('active', 'lift_decided'))
$$;

-- Sista dagen kopian ska finnas kvar. Räknas från fakturans senaste händelse: utfärdad, betald eller krediterad.
CREATE FUNCTION gridex_invoice_copies.kept_until_v1(p_company uuid, p_invoice uuid) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT public.gridex_bookkeeping_retention_end_v1((greatest(i.issued_at, i.paid_at, i.created_at,
      (SELECT max(n.issued_at) FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.original_invoice_id) = (i.company_id, i.id)))
    AT TIME ZONE 'Europe/Stockholm')::date, NULL)
  FROM public.customer_invoices i WHERE (i.company_id, i.id) = (p_company, p_invoice)
$$;

CREATE FUNCTION gridex_consumption_estimates.kept_until_v1(p_approval gridex_consumption_estimates.approvals) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN EXISTS (SELECT FROM gridex_billing_source.underlay_bindings b
                           WHERE b.company_id = p_approval.company_id AND b.source_basis#>>'{estimate,approvalId}' = p_approval.id::text)
    THEN greatest(public.gridex_bookkeeping_retention_end_v1((p_approval.approved_at AT TIME ZONE 'Europe/Stockholm')::date, NULL),
      (SELECT max(gridex_invoice_copies.kept_until_v1(i.company_id, i.id)) FROM gridex_billing_source.underlay_bindings b
       JOIN public.customer_invoices i ON (i.company_id, i.billing_underlay_id) = (b.company_id, b.underlay_id)
       WHERE b.company_id = p_approval.company_id AND b.source_basis#>>'{estimate,approvalId}' = p_approval.id::text))
    ELSE ((p_approval.period_end + interval '36 months') AT TIME ZONE 'Europe/Stockholm')::date END
$$;

CREATE OR REPLACE FUNCTION gridex_invoice_copies.keep_unchanged_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_customer uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT i.customer_id INTO v_customer FROM public.customer_invoices i WHERE (i.company_id, i.id) = (OLD.company_id, OLD.invoice_id);
    IF NOT FOUND THEN RETURN OLD; END IF;
    -- Lagringstiden har gått ut och ingen spärr finns.
    IF gridex_invoice_copies.kept_until_v1(OLD.company_id, OLD.invoice_id) < current_date
      AND NOT gridex_invoice_copies.customer_is_held_v1(OLD.company_id, v_customer) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'invoice_copy_is_unchangeable' USING ERRCODE = '42501';
END
$$;

-- En gallrad kopia skapas inte på nytt.
CREATE FUNCTION gridex_invoice_copies.skip_expired_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  RETURN CASE WHEN gridex_invoice_copies.kept_until_v1(NEW.company_id, NEW.invoice_id) < current_date THEN NULL ELSE NEW END;
END
$$;
CREATE TRIGGER copies_skip_expired BEFORE INSERT ON gridex_invoice_copies.copies
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_copies.skip_expired_v1();

CREATE OR REPLACE FUNCTION gridex_consumption_estimates.keep_evidence_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'approvals' THEN
    IF OLD.replaced_at IS NULL AND NEW.replaced_at IS NOT NULL
      AND to_jsonb(NEW) - 'replaced_at' = to_jsonb(OLD) - 'replaced_at' THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'approvals' THEN
    IF NOT EXISTS (SELECT FROM public.customers c WHERE (c.company_id, c.id) = (OLD.company_id, OLD.customer_id)) THEN RETURN OLD; END IF;
    IF gridex_consumption_estimates.kept_until_v1(OLD) < current_date
      AND NOT gridex_invoice_copies.customer_is_held_v1(OLD.company_id, OLD.customer_id) THEN RETURN OLD; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT FROM gridex_consumption_estimates.approvals a WHERE a.id = OLD.approval_id) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'consumption_estimate_is_unchangeable' USING ERRCODE = '42501';
END
$$;

-- Tar bort det som har passerat sin tid för bolaget eller en av dess kunder. Bara antal lämnas ut.
CREATE FUNCTION gridex_invoice_copies.purge_v1(p_company uuid, p_customer uuid, p_dry_run boolean, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_copies integer;
  v_estimates integer;
BEGIN
  WITH due AS (
    SELECT c.document_kind, c.document_id FROM gridex_invoice_copies.copies c
    JOIN public.customer_invoices i ON (i.company_id, i.id) = (c.company_id, c.invoice_id)
    WHERE c.company_id = p_company AND (p_customer IS NULL OR i.customer_id = p_customer)
      AND c.created_at < now() - interval '7 years' AND gridex_invoice_copies.kept_until_v1(c.company_id, c.invoice_id) < current_date
      AND NOT gridex_invoice_copies.customer_is_held_v1(i.company_id, i.customer_id)
    ORDER BY c.document_id LIMIT p_limit
  ), gone AS (
    DELETE FROM gridex_invoice_copies.copies c USING due d
    WHERE NOT p_dry_run AND (c.company_id, c.document_kind, c.document_id) = (p_company, d.document_kind, d.document_id) RETURNING 1
  ) SELECT CASE WHEN p_dry_run THEN (SELECT count(*) FROM due) ELSE (SELECT count(*) FROM gone) END INTO v_copies;
  WITH due AS (
    SELECT a.id FROM gridex_consumption_estimates.approvals a
    WHERE a.company_id = p_company AND (p_customer IS NULL OR a.customer_id = p_customer)
      AND a.period_end < now() - interval '36 months' AND gridex_consumption_estimates.kept_until_v1(a) < current_date
      AND NOT gridex_invoice_copies.customer_is_held_v1(a.company_id, a.customer_id)
    ORDER BY a.id LIMIT p_limit
  ), gone AS (
    DELETE FROM gridex_consumption_estimates.approvals a USING due d WHERE NOT p_dry_run AND a.id = d.id RETURNING 1
  ) SELECT CASE WHEN p_dry_run THEN (SELECT count(*) FROM due) ELSE (SELECT count(*) FROM gone) END INTO v_estimates;
  RETURN jsonb_build_object('invoiceCopies', v_copies, 'consumptionEstimates', v_estimates);
END
$$;

-- Det dagliga gallringsjobbet (app/api/cron/gdpr/portal-retention). Högst 5 000 av varje per körning; resten tas nästa dag.
CREATE FUNCTION public.gridex_purge_invoice_evidence_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'invoice_evidence_retention_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'invoice_evidence_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice_evidence_retention:' || p_company_id::text, 0));
  v_result := gridex_invoice_copies.purge_v1(p_company_id, NULL, p_dry_run, 5000);
  IF NOT p_dry_run AND ((v_result->>'invoiceCopies')::int > 0 OR (v_result->>'consumptionEstimates')::int > 0) THEN
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_evidence', p_company_id, 'invoice_evidence.purged', v_result);
  END IF;
  RETURN v_result || jsonb_build_object('mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END);
END
$$;

CREATE FUNCTION gridex_invoice_copies.customer_anonymized_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  PERFORM gridex_invoice_copies.purge_v1(NEW.company_id, NEW.id, false, 2147483647);
  RETURN NULL;
END
$$;
CREATE TRIGGER customers_invoice_evidence_anonymized AFTER UPDATE OF anonymized_at ON public.customers
  FOR EACH ROW WHEN (NEW.anonymized_at IS NOT NULL) EXECUTE FUNCTION gridex_invoice_copies.customer_anonymized_v1();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_invoice_copies FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_consumption_estimates FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_purge_invoice_evidence_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_invoice_evidence_v1(uuid, uuid, boolean) TO service_role;

COMMIT;
