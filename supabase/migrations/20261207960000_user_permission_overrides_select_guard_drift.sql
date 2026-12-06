-- Drift repair: restrictive tenant SELECT guard on public.user_permission_overrides.
--
-- The repo chain (supabase/schema.sql) and staging carry the restrictive policy
-- tenant_lifecycle_select_guard on user_permission_overrides; production lacks
-- it (read-only catalog comparison 2026-12-06, pg_policy per table). It is the
-- only table whose tenant_lifecycle_select_guard exists in the chain but not in
-- production. Without it an authenticated session reads overrides by the
-- permissive policies alone, i.e. outside its current companies and without the
-- tenant lifecycle/session check, and F-6 reports the table once it is
-- classified 'mixed' (20261207300000).
--
-- The policy is created with the exact definition from supabase/schema.sql and
-- only when no policy of that name exists, so a clean replay and staging are a
-- no-op and the exported schema is unchanged. A same-named policy with another
-- definition aborts instead of being overwritten. No other policy, grant or
-- table is changed.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $upo_select_guard$
DECLARE
  v_search_path text := current_setting('search_path');
BEGIN
  IF to_regclass('public.user_permission_overrides') IS NULL
     OR to_regprocedure('public.gridex_is_current_session_allowed()') IS NULL
     OR to_regprocedure('public.gridex_user_is_platform_admin()') IS NULL
     OR to_regprocedure('public.gridex_user_company_ids()') IS NULL THEN
    RAISE EXCEPTION 'user_permission_overrides_select_guard_prerequisites_missing';
  END IF;

  -- Deparse fully qualified, as pg_dump does for supabase/schema.sql.
  PERFORM set_config('search_path', 'pg_catalog', true);

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.user_permission_overrides'::regclass
      AND p.polname = 'tenant_lifecycle_select_guard'
  ) THEN
    CREATE POLICY tenant_lifecycle_select_guard ON public.user_permission_overrides AS RESTRICTIVE FOR SELECT TO authenticated USING ((( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids)))));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.user_permission_overrides'::regclass
      AND p.polname = 'tenant_lifecycle_select_guard'
      AND NOT p.polpermissive
      AND p.polcmd = 'r'
      AND p.polroles = ARRAY['authenticated'::regrole]::oid[]
      AND p.polwithcheck IS NULL
      AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = '(( SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND (( SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN ( SELECT public.gridex_user_company_ids() AS gridex_user_company_ids))))'
  ) THEN
    RAISE EXCEPTION 'user_permission_overrides_select_guard_mismatch';
  END IF;

  PERFORM set_config('search_path', v_search_path, true);
END
$upo_select_guard$;
