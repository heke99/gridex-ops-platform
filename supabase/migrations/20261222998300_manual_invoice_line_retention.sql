-- Gallring av manuella fakturarader (20261222965000): benämning, skäl, stöd, beslut och personalens namn är fritext om kunden.
--
-- Samma regel som sparade fakturakopior och godkända uppskattningar (20261222892100, docs/gdpr/erasure-flow.md, raden
-- accounting_records): en rad som har använts på en faktura är underlag till verifikationen och bevaras lika länge som
-- fakturan. En rad som aldrig fakturerades (väntande, attesterad, avslagen eller ångrad) är ingen räkenskapsinformation:
-- den gallras 36 månader efter den senaste händelsen. Rättslig spärr och begränsad behandling stoppar gallringen, och när
-- kunden anonymiseras tas det bort som har passerat sin tid.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_invoice_groups.manual_line_kept_until_v1(p_line gridex_invoice_groups.manual_invoice_lines) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_line.status = 'applied'
    THEN greatest(public.gridex_bookkeeping_retention_end_v1((p_line.applied_at AT TIME ZONE 'Europe/Stockholm')::date, NULL),
      (SELECT max(gridex_invoice_copies.kept_until_v1(i.company_id, i.id)) FROM public.pricing_runs r
       JOIN public.customer_invoices i ON i.company_id = r.company_id AND (i.billing_underlay_id = r.billing_underlay_id
         OR EXISTS (SELECT FROM gridex_invoice_groups.sources s
                    WHERE (s.company_id, s.billing_underlay_id, s.invoice_id) = (r.company_id, r.billing_underlay_id, i.id)))
       WHERE (r.company_id, r.id) = (p_line.company_id, p_line.applied_pricing_run_id) AND i.customer_id = p_line.customer_id))
    ELSE ((greatest(p_line.created_at, p_line.decided_at, p_line.withdrawn_at) + interval '36 months') AT TIME ZONE 'Europe/Stockholm')::date END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_kept_until_v1(gridex_invoice_groups.manual_invoice_lines) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_invoice_copies.purge_v1(p_company uuid, p_customer uuid, p_dry_run boolean, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_copies integer;
  v_estimates integer;
  v_lines integer;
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
  WITH due AS (
    SELECT m.id FROM gridex_invoice_groups.manual_invoice_lines m
    WHERE m.company_id = p_company AND (p_customer IS NULL OR m.customer_id = p_customer)
      AND m.created_at < now() - interval '36 months' AND gridex_invoice_groups.manual_line_kept_until_v1(m) < current_date
      AND NOT gridex_invoice_copies.customer_is_held_v1(m.company_id, m.customer_id)
    ORDER BY m.id LIMIT p_limit
  ), gone AS (
    DELETE FROM gridex_invoice_groups.manual_invoice_lines m USING due d WHERE NOT p_dry_run AND m.id = d.id RETURNING 1
  ) SELECT CASE WHEN p_dry_run THEN (SELECT count(*) FROM due) ELSE (SELECT count(*) FROM gone) END INTO v_lines;
  RETURN jsonb_build_object('invoiceCopies', v_copies, 'consumptionEstimates', v_estimates, 'manualInvoiceLines', v_lines);
END
$$;

-- Det dagliga gallringsjobbet (app/api/cron/gdpr/portal-retention). Högst 5 000 av varje per körning; resten tas nästa dag.
CREATE OR REPLACE FUNCTION public.gridex_purge_invoice_evidence_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean) RETURNS jsonb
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
  IF NOT p_dry_run AND ((v_result->>'invoiceCopies')::int > 0 OR (v_result->>'consumptionEstimates')::int > 0 OR (v_result->>'manualInvoiceLines')::int > 0) THEN
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_evidence', p_company_id, 'invoice_evidence.purged', v_result);
  END IF;
  RETURN v_result || jsonb_build_object('mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END);
END
$$;

COMMIT;
