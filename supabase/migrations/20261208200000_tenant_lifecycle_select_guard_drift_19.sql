-- Drift repair: restrictive tenant SELECT guard on 19 tables that carry it in
-- production only.
--
-- Production has the restrictive policy tenant_lifecycle_select_guard on 19
-- public tables where the repo chain (supabase/schema.sql) and staging lack it
-- (read-only pg_policy comparison 2026-12-07). On all 19 production holds the
-- same definition, byte-identical to the template the 282 guards in
-- supabase/schema.sql use: AS RESTRICTIVE FOR SELECT TO authenticated, no WITH
-- CHECK, company_id IN gridex_user_company_ids() behind the session check, with
-- a platform-admin bypass. This is the reverse direction of 20261207960000.
--
-- Fourteen of the tables exist in the repo chain and staging, with RLS enabled
-- and a company_id column. Five (auth_provisioning_events,
-- billing_partner_customers, company_go_live_reviews, customer_sync_events,
-- tenant_email_sender_profiles) exist only in production as uncaptured legacy
-- tables (docs/database/p11-legacy-objects.md); where such a table is absent it
-- is skipped, since a missing table has nothing to read.
--
-- For each existing table the policy is created only when no policy of that
-- name exists, so production (all 19 present) is a no-op. Afterwards each
-- existing table must carry exactly the production definition; a same-named
-- policy with another definition, a missing company_id column, disabled RLS or
-- a missing guard helper aborts instead of overwriting or creating an inert
-- guard. No other policy, grant or table is changed. Additive and restrictive
-- only: the guard can narrow what authenticated reads, never widen it.
begin;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $select_guard_drift_19$
DECLARE
  v_search_path text := current_setting('search_path');
  v_expr constant text := '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))';
  v_table text;
  v_rel regclass;
BEGIN
  IF to_regprocedure('public.gridex_is_current_session_allowed()') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('public.gridex_user_company_ids()') IS NULL THEN
    RAISE EXCEPTION 'tenant_lifecycle_select_guard_drift_19_prerequisites_missing';
  END IF;

  -- Deparse fully qualified, as pg_dump does for supabase/schema.sql.
  PERFORM set_config('search_path', 'pg_catalog', true);

  FOREACH v_table IN ARRAY ARRAY[
    'auth_provisioning_events',
    'billing_partner_customers',
    'company_go_live_reviews',
    'customer_case_events',
    'customer_lifecycle_events',
    'customer_sync_events',
    'ediel_agt_readiness',
    'ediel_engine_runs',
    'ediel_test_run_locks',
    'ediel_unlinked_test_messages',
    'grid_owner_access_agreements',
    'inbound_ediel_match_attempts',
    'inbound_ediel_parse_results',
    'inbound_email_attachments',
    'meter_reading_series',
    'meter_reading_values',
    'metering_requirements',
    'tenant_email_domains',
    'tenant_email_sender_profiles'
  ] LOOP
    v_rel := to_regclass(pg_catalog.format('public.%I', v_table));
    CONTINUE WHEN v_rel IS NULL;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid = v_rel AND c.relkind = 'r' AND c.relrowsecurity
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = v_rel AND a.attname = 'company_id'
        AND a.attnum > 0 AND NOT a.attisdropped
    ) THEN
      RAISE EXCEPTION 'tenant_lifecycle_select_guard_drift_19_prerequisites_missing: %', v_table;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel AND p.polname = 'tenant_lifecycle_select_guard'
    ) THEN
      EXECUTE pg_catalog.format(
        'CREATE POLICY tenant_lifecycle_select_guard ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)',
        v_table, v_expr);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = v_rel
        AND p.polname = 'tenant_lifecycle_select_guard'
        AND NOT p.polpermissive
        AND p.polcmd = 'r'
        AND p.polroles = ARRAY['authenticated'::regrole]::oid[]
        AND p.polwithcheck IS NULL
        AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = v_expr
    ) THEN
      RAISE EXCEPTION 'tenant_lifecycle_select_guard_drift_19_mismatch: %', v_table;
    END IF;
  END LOOP;

  PERFORM set_config('search_path', v_search_path, true);
END
$select_guard_drift_19$;

commit;
