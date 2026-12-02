-- Exact auth user lookup by e-mail for the server-side invitation and password
-- reset flows (lib/auth/authUserLookup.ts). They paged auth.admin.listUsers at
-- most 20 x 1000 users and answered "no such user" beyond 20 000 users, so an
-- existing user got a new invitation path and password reset silently did
-- nothing. This function returns only the user id; the caller reads the user
-- through the Auth admin API. Executable by service_role only. No table, RLS
-- or data change.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_find_auth_user_id_by_email_v1(p_email text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
BEGIN
  IF v_email = '' OR length(v_email) > 320 THEN
    RETURN NULL;
  END IF;
  -- Auth stores e-mail addresses in lower case; the non-SSO address is unique.
  SELECT u.id INTO v_id
    FROM auth.users u
   WHERE u.email = v_email
     AND u.is_sso_user = false
   LIMIT 1;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  -- Same match rule as the previous listUsers scan (case-insensitive), for SSO
  -- identities and legacy mixed-case rows. Deterministic when several match.
  SELECT u.id INTO v_id
    FROM auth.users u
   WHERE lower(u.email) = v_email
   ORDER BY u.is_sso_user ASC, u.created_at ASC NULLS LAST, u.id ASC
   LIMIT 1;
  RETURN v_id;
END
$fn$;

REVOKE ALL ON FUNCTION public.gridex_find_auth_user_id_by_email_v1(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_find_auth_user_id_by_email_v1(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_find_auth_user_id_by_email_v1(text) TO service_role;

COMMENT ON FUNCTION public.gridex_find_auth_user_id_by_email_v1(text) IS
  'Service-role only: id of the auth user with this e-mail (case-insensitive), or null. Used by invitation and password reset lookups instead of a bounded listUsers scan.';

COMMIT;
