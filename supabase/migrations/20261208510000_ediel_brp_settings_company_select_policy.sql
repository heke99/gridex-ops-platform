-- C2-BRP-RLS: company-scoped read policy on public.ediel_brp_settings.
--
-- 20260826093000 replaced the authenticated SELECT policies on this table with
-- the permissive gridex_perf_authenticated_select_v1 USING (true). Reads are
-- then bounded only by the restrictive tenant_lifecycle_select_guard. If that
-- guard is missing (as production drift showed for user_permission_overrides,
-- 20261207960000), every authenticated session reads every company's balance
-- responsible party settings.
--
-- The TRUE branch is replaced by a permissive SELECT policy with the same
-- company predicate as the restrictive guard: session allowed AND (platform
-- admin OR company member). It is equivalent to
-- gridex_can_read_company(company_id), written with statement-level initplans
-- as in 20260826093000. While the guard exists the effective access is
-- unchanged. The restrictive guards, the write policies and the grants are not
-- changed.
--
-- Idempotent. A same-named policy with another definition, or any remaining
-- permissive SELECT/ALL policy USING (true) for authenticated, anon or PUBLIC,
-- aborts the migration. Other open predicate forms are caught by
-- scripts/check-company-rls-using-true.cjs on the captured schema.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $brp_company_select$
DECLARE
  v_search_path text := current_setting('search_path');
  v_company_predicate constant text := '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))';
BEGIN
  IF to_regclass('public.ediel_brp_settings') IS NULL
     OR to_regprocedure('public.gridex_is_current_session_allowed()') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('public.gridex_user_company_ids()') IS NULL THEN
    RAISE EXCEPTION 'ediel_brp_settings_company_select_prerequisites_missing';
  END IF;

  -- Deparse fully qualified, as pg_dump does for supabase/schema.sql.
  PERFORM set_config('search_path', 'pg_catalog', true);

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_brp_settings'::regclass
      AND p.polname = 'ediel_brp_settings_company_select_v1'
  ) THEN
    CREATE POLICY ediel_brp_settings_company_select_v1 ON public.ediel_brp_settings
      AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        (SELECT public.gridex_is_current_session_allowed())
        AND (
          (SELECT public.gridex_user_is_platform_admin())
          OR company_id IN (SELECT public.gridex_user_company_ids())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_brp_settings'::regclass
      AND p.polname = 'ediel_brp_settings_company_select_v1'
      AND p.polpermissive
      AND p.polcmd = 'r'
      AND p.polroles = ARRAY['authenticated'::regrole]::oid[]
      AND p.polwithcheck IS NULL
      AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = v_company_predicate
  ) THEN
    RAISE EXCEPTION 'ediel_brp_settings_company_select_mismatch';
  END IF;

  DROP POLICY IF EXISTS gridex_perf_authenticated_select_v1 ON public.ediel_brp_settings;

  -- No permissive SELECT/ALL policy USING (true) for authenticated, anon or PUBLIC may remain.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.ediel_brp_settings'::regclass
      AND p.polpermissive
      AND p.polcmd IN ('r', '*')
      AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = 'true'
      AND (
        p.polroles && ARRAY['authenticated'::regrole, 'anon'::regrole]::oid[]
        OR 0::oid = ANY (p.polroles)
      )
  ) THEN
    RAISE EXCEPTION 'ediel_brp_settings_open_select_remains';
  END IF;

  PERFORM set_config('search_path', v_search_path, true);
END
$brp_company_select$;
