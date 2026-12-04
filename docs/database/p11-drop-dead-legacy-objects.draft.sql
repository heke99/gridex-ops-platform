-- UTKAST, INTE EN MIGRATION. Ligger avsiktligt under docs/ och är inte registrerad i manifestet.
-- P11 (ägarbeslut 2026-12-03): ta bort oanvända produktionsobjekt först när
--   1) en återställning från backup är verifierad (checklistan i docs/database/p11-legacy-objects.md),
--   2) beroenden, jobb och externa anrop är kontrollerade på nytt samma dag,
--   3) varje tabell är tom vid körningen.
-- Bevis per objekt (insamlat read-only 2026-12-04): docs/database/p11-legacy-objects.md, avsnitt 3.
-- Objekt med data eller beroenden finns INTE med här.
-- Flyttas till supabase/migrations/ med ny version först efter ägarens godkännande; då registreras
-- checksumman av GEN-ägaren.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $p11_drop_preflight$
DECLARE
  v_name text;
  v_rows bigint;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['access_logs', 'billing_disputes', 'customer_external_auth_links', 'customer_notes', 'data_quality_findings', 'document_parse_jobs', 'ediel_ai_list_jobs', 'ediel_file_exchange_runs', 'platform_session_revocations']::text[] LOOP
    IF to_regclass('public.' || v_name) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_name) INTO v_rows;
      IF v_rows <> 0 THEN
        RAISE EXCEPTION 'p11_drop_table_not_empty: % (% rader)', v_name, v_rows;
      END IF;
    END IF;
  END LOOP;
END
$p11_drop_preflight$;

-- Vyer (gridex_db3_final_readiness_v före de två gap-vyer den läser).
DROP VIEW IF EXISTS public.gridex_db3_final_readiness_v RESTRICT;
DROP VIEW IF EXISTS public.billing_readiness_flags RESTRICT;
DROP VIEW IF EXISTS public.company_billing_volume_overview RESTRICT;
DROP VIEW IF EXISTS public.customer_timeline_events RESTRICT;
DROP VIEW IF EXISTS public.ediel_instruction_runtime_scope_v RESTRICT;
DROP VIEW IF EXISTS public.ediel_retry_candidates_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_batch7a_foundation_readiness_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_batch_2b_rls_status_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_db3_rbac_snapshot_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_db3_tenant_data_gaps_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_db3_tenant_policy_gaps_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_db4b_customer_registry_visibility_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_debug_batch2_tenant_policy_gaps_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_debug_step1_2_schema_alignment_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_rbac_tenant_audit_summary RESTRICT;
DROP VIEW IF EXISTS public.gridex_runtime_capabilities_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_sensitive_action_audit_coverage_v RESTRICT;
DROP VIEW IF EXISTS public.gridex_tenant_runtime_readiness RESTRICT;
DROP VIEW IF EXISTS public.gridex_user_auth_integrity_v RESTRICT;
DROP VIEW IF EXISTS public.metering_billing_audit_overview RESTRICT;
DROP VIEW IF EXISTS public.platform_grid_owner_readiness_v RESTRICT;
DROP VIEW IF EXISTS public.platform_tenant_governance_overview RESTRICT;

-- Tabeller (egna index, constraints, policyer och triggrar följer med; allt annat stoppar RESTRICT).
DROP TABLE IF EXISTS public.access_logs RESTRICT;
DROP TABLE IF EXISTS public.billing_disputes RESTRICT;
DROP TABLE IF EXISTS public.customer_external_auth_links RESTRICT;
DROP TABLE IF EXISTS public.customer_notes RESTRICT;
DROP TABLE IF EXISTS public.data_quality_findings RESTRICT;
DROP TABLE IF EXISTS public.document_parse_jobs RESTRICT;
DROP TABLE IF EXISTS public.ediel_ai_list_jobs RESTRICT;
DROP TABLE IF EXISTS public.ediel_file_exchange_runs RESTRICT;
DROP TABLE IF EXISTS public.platform_session_revocations RESTRICT;

-- Klassificeringsrader för borttagna tabeller.
DELETE FROM public.platform_table_classification WHERE table_name IN ('access_logs', 'billing_disputes', 'customer_external_auth_links', 'customer_notes', 'data_quality_findings', 'document_parse_jobs', 'ediel_ai_list_jobs', 'ediel_file_exchange_runs', 'platform_session_revocations');
