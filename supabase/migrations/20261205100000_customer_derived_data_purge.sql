-- Gallring av härledda kunddata (ägarbeslut 2026-12-04): customer_monthly_metrics,
-- normalized_metering_values och customer_case_attachments (+ lagrade filer).
--
-- * Kategorin prövas mot beslutad lagringstid. Ingen lagringstid är beslutad i
--   repot för någon av kategorierna (se docs/data-retention-gdpr-checklist.md,
--   docs/gdpr/erasure-flow.md), så policyraden saknas och allt blockeras med
--   no_decided_retention_period (fail closed). Lagringstiden sätts per bolag och
--   kategori endast via gridex_set_customer_data_purge_policy_v1 (service_role).
-- * Varje post prövas mot undantag: legal hold, aktiv behandlingsbegränsning,
--   ofakturerat underlag, fakturaunderlag/räkenskapsinformation (bokföringslagen,
--   gridex_customer_retention_until_v1), rättelse-/tvistunderlag, underlag för
--   lagstadgad rapportering och avtalsbevis (bedöms efter funktion, även i
--   vanliga ärenden).
-- * Dry-run (p_dry_run = true) ändrar ingenting och skriver ingen audit-rad.
-- * Verkställande raderar endast berättigade poster, köar lagringsobjekt för
--   borttagning (ingen direkt storage-radering i SQL) och skriver audit via
--   public.audit_logs. Funktionen kvalificeras i audit19-källkontraktet i
--   20261205100100.
-- Portalidentiteter/inloggningar och webb-/onboardingansökningar omfattas INTE.
BEGIN;

CREATE TABLE public.customer_data_purge_policies (
  company_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments')),
  retention_months integer NOT NULL CHECK (retention_months BETWEEN 1 AND 600),
  decision_reference text NOT NULL CHECK (length(btrim(decision_reference)) BETWEEN 3 AND 500),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, category)
);
ALTER TABLE public.customer_data_purge_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_data_purge_policies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_data_purge_policies TO service_role;

CREATE TABLE public.customer_data_purge_storage_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  run_id uuid NOT NULL,
  source_table text NOT NULL CHECK (source_table = 'customer_case_attachments'),
  source_id uuid NOT NULL,
  bucket text NOT NULL,
  storage_path text NOT NULL,
  path_sha256 text NOT NULL CHECK (path_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deleted', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, source_table, source_id)
);
ALTER TABLE public.customer_data_purge_storage_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_data_purge_storage_queue FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE (status, attempts) ON public.customer_data_purge_storage_queue TO service_role;

-- Per-post bedömning. Läser bara; inga skrivningar.
CREATE FUNCTION public.gridex_customer_data_purge_candidates_v1(p_company_id uuid, p_categories text[])
RETURNS TABLE (category text, record_id uuid, customer_id uuid, reason_codes text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
WITH pol AS (
  SELECT p.category, p.retention_months FROM public.customer_data_purge_policies p WHERE p.company_id = p_company_id
), cust AS (
  SELECT c.id,
    c.legal_hold,
    EXISTS (SELECT FROM public.customer_processing_restrictions r
            WHERE r.company_id = c.company_id AND r.customer_id = c.id AND r.status IN ('active', 'lift_decided')) AS restricted,
    current_date < public.gridex_customer_retention_until_v1(c.id) AS within_bookkeeping
  FROM public.customers c WHERE c.company_id = p_company_id
), mm AS (
  SELECT 'customer_monthly_metrics'::text AS category, m.id, m.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.retention_months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.customer_id = m.customer_id
           AND i.status = 'draft' AND i.period_start < (m.month + interval '1 month')::date AND i.period_end >= m.month)
         THEN 'pending_invoicing' END,
    CASE WHEN cu.within_bookkeeping AND EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id
           AND i.customer_id = m.customer_id AND i.status <> 'draft'
           AND i.period_start < (m.month + interval '1 month')::date AND i.period_end >= m.month)
         THEN 'bookkeeping_retention' END,
    CASE WHEN pol.retention_months IS NOT NULL
           AND (m.month + interval '1 month') + make_interval(months => pol.retention_months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.customer_monthly_metrics m
  LEFT JOIN cust cu ON cu.id = m.customer_id
  LEFT JOIN pol ON pol.category = 'customer_monthly_metrics'
  WHERE m.company_id = p_company_id AND 'customer_monthly_metrics' = ANY (p_categories)
), nmv AS (
  SELECT 'normalized_metering_values'::text AS category, n.id, n.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.retention_months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN n.billing_status IN ('pending_match', 'billable', 'blocked', 'conflict') THEN 'pending_invoicing' END,
    CASE WHEN EXISTS (SELECT FROM public.billing_underlay_items b WHERE b.company_id = p_company_id
           AND (b.source_normalized_metering_value_id = n.id OR b.meter_value_id = n.id))
         THEN 'invoice_basis' END,
    CASE WHEN n.billing_status IN ('invoiced', 'credited') AND coalesce(cu.within_bookkeeping, true)
         THEN 'bookkeeping_retention' END,
    CASE WHEN EXISTS (SELECT FROM public.billing_adjustment_cases a WHERE a.company_id = p_company_id AND a.source_normalized_metering_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_billing_source.correction_journal j WHERE j.previous_normalized_value_id = n.id OR j.new_normalized_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_e66_intake.mixed_billing_correction_holds h WHERE h.previous_normalized_value_id = n.id OR h.new_normalized_value_id = n.id)
         THEN 'correction_basis' END,
    CASE WHEN EXISTS (SELECT FROM gridex_e66_metering_stage.effects e WHERE e.normalized_id = n.id)
         THEN 'statutory_reporting_basis' END,
    CASE WHEN pol.retention_months IS NOT NULL AND n.period_end + make_interval(months => pol.retention_months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.normalized_metering_values n
  LEFT JOIN cust cu ON cu.id = n.customer_id
  LEFT JOIN pol ON pol.category = 'normalized_metering_values'
  WHERE n.company_id = p_company_id AND 'normalized_metering_values' = ANY (p_categories)
), att AS (
  SELECT 'customer_case_attachments'::text AS category, a.id, a.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.retention_months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN cu.id IS NULL OR cc.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    -- Avtalsbevis bedöms efter funktion, inte efter ärendets etikett.
    CASE WHEN cc.customer_contract_id IS NOT NULL
           OR cc.case_type IN ('withdrawal', 'missing_authorization')
           OR coalesce(cc.cancellation_status, 'not_required') <> 'not_required'
           OR cc.withdrawal_requested_at IS NOT NULL OR cc.agreement_created_at IS NOT NULL
         THEN 'contract_evidence' END,
    CASE WHEN cc.case_type IN ('dual_invoice_concern', 'sales_misunderstanding', 'binding_period_too_long', 'metering_values_error')
         THEN 'correction_or_dispute_case' END,
    CASE WHEN cc.id IS NOT NULL AND (cc.status NOT IN ('resolved', 'cancelled', 'closed') OR cc.closed_at IS NULL)
         THEN 'case_not_closed' END,
    CASE WHEN pol.retention_months IS NOT NULL
           AND greatest(a.created_at, coalesce(cc.closed_at, 'infinity'::timestamptz)) + make_interval(months => pol.retention_months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.customer_case_attachments a
  LEFT JOIN public.customer_cases cc ON cc.id = a.customer_case_id AND cc.company_id = a.company_id
  LEFT JOIN cust cu ON cu.id = a.customer_id
  LEFT JOIN pol ON pol.category = 'customer_case_attachments'
  WHERE a.company_id = p_company_id AND 'customer_case_attachments' = ANY (p_categories)
)
SELECT category, id, customer_id, reasons FROM mm
UNION ALL SELECT category, id, customer_id, reasons FROM nmv
UNION ALL SELECT category, id, customer_id, reasons FROM att
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_candidates_v1(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_set_customer_data_purge_policy_v1(
  p_company_id uuid, p_actor_user_id uuid, p_category text, p_retention_months integer, p_decision_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE previous integer;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  SELECT retention_months INTO previous FROM public.customer_data_purge_policies
  WHERE company_id = p_company_id AND category = p_category FOR UPDATE;
  INSERT INTO public.customer_data_purge_policies (company_id, category, retention_months, decision_reference, decided_by)
  VALUES (p_company_id, p_category, p_retention_months, p_decision_reference, p_actor_user_id)
  ON CONFLICT (company_id, category) DO UPDATE SET retention_months = excluded.retention_months,
    decision_reference = excluded.decision_reference, decided_by = excluded.decided_by, decided_at = now();
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_policy', p_company_id::text, 'customer_data.purge_policy_set',
    jsonb_build_object('category', p_category, 'retention_months', p_retention_months,
      'previous_retention_months', previous, 'decision_reference', p_decision_reference));
  RETURN jsonb_build_object('category', p_category, 'retention_months', p_retention_months);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_set_customer_data_purge_policy_v1(uuid, uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_customer_data_purge_policy_v1(uuid, uuid, text, integer, text) TO service_role;

CREATE FUNCTION public.gridex_purge_customer_derived_data_v1(
  p_company_id uuid, p_actor_user_id uuid, p_categories text[], p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  run_id uuid := gen_random_uuid();
  cat text;
  ids uuid[];
  purged integer;
  summary jsonb := '[]'::jsonb;
  records jsonb;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR p_categories IS NULL OR cardinality(p_categories) = 0
     OR NOT p_categories <@ ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'] THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'customer_data_purge_company_not_found' USING ERRCODE = '42501';
  END IF;

  IF p_dry_run THEN
    -- Ren läsning: inga raderingar, ingen kö, ingen audit-rad.
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', c.category, 'decision', c.decision,
             'reason_code', c.reason_code, 'records', c.n) ORDER BY c.category, c.decision, c.reason_code), '[]'::jsonb)
    INTO summary FROM (
      SELECT x.category, CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END AS decision,
             coalesce(x.reason_codes[1], 'eligible') AS reason_code, count(*) AS n
      FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x GROUP BY 1, 2, 3) c;
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'record_id', x.record_id,
             'decision', CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END,
             'reason_codes', to_jsonb(x.reason_codes)) ORDER BY x.category, x.record_id), '[]'::jsonb)
    INTO records FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x;
    RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'summary', summary, 'records', records);
  END IF;

  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  -- En gallring per bolag åt gången; bedömningen görs om under låset.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer_data_purge:' || p_company_id::text, 0));

  FOREACH cat IN ARRAY ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'] LOOP
    CONTINUE WHEN NOT cat = ANY (p_categories);
    SELECT coalesce(array_agg(x.record_id ORDER BY x.record_id), '{}') INTO ids
    FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, ARRAY[cat]) x WHERE cardinality(x.reason_codes) = 0;
    purged := 0;
    IF cardinality(ids) > 0 THEN
      IF cat = 'customer_monthly_metrics' THEN
        DELETE FROM public.customer_monthly_metrics WHERE company_id = p_company_id AND id = ANY (ids);
      ELSIF cat = 'normalized_metering_values' THEN
        DELETE FROM public.normalized_metering_values WHERE company_id = p_company_id AND id = ANY (ids);
      ELSE
        INSERT INTO public.customer_data_purge_storage_queue (company_id, customer_id, run_id, source_table, source_id, bucket, storage_path, path_sha256)
        SELECT a.company_id, a.customer_id, run_id, 'customer_case_attachments', a.id, 'support-case-attachments', a.storage_path,
               encode(sha256(convert_to(a.storage_path, 'UTF8')), 'hex')
        FROM public.customer_case_attachments a WHERE a.company_id = p_company_id AND a.id = ANY (ids)
        ON CONFLICT (company_id, source_table, source_id) DO NOTHING;
        DELETE FROM public.customer_case_attachments WHERE company_id = p_company_id AND id = ANY (ids);
      END IF;
      GET DIAGNOSTICS purged = ROW_COUNT;
      INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
      VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_run', run_id::text, 'customer_data.purged',
        jsonb_build_object('category', cat, 'purged_count', purged,
          'record_ids_sha256', encode(sha256(convert_to(array_to_string(ids, ','), 'UTF8')), 'hex'),
          'retention_months', (SELECT retention_months FROM public.customer_data_purge_policies WHERE company_id = p_company_id AND category = cat),
          'decision_reference', (SELECT decision_reference FROM public.customer_data_purge_policies WHERE company_id = p_company_id AND category = cat)));
    END IF;
    summary := summary || jsonb_build_object('category', cat, 'purged', purged);
  END LOOP;
  RETURN jsonb_build_object('mode', 'execute', 'company_id', p_company_id, 'run_id', run_id, 'summary', summary);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean) TO service_role;

COMMIT;
