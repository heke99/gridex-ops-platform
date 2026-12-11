-- F-14 (scripts/sql/tenant-isolation-invariants.sql): a policy must not target roles
-- without privileges on its table. 20261213100100 revoked every privilege on
-- public.customer_protected_identities from authenticated (G2-SKYDDAD-ID,
-- GA7-02-SVAR: only the server role reads protected identities) but also created a
-- RESTRICTIVE guard for authenticated. That guard can never apply and failed the
-- tenant-invariant gate. Dropping it changes no access: authenticated still has no
-- grant, RLS stays enabled and forced, and only the service_role policy remains.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP POLICY IF EXISTS customer_protected_identities_company_guard ON public.customer_protected_identities;

DO $verify$
BEGIN
  IF has_table_privilege('authenticated', 'public.customer_protected_identities', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('anon', 'public.customer_protected_identities', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'customer_protected_identities_client_privilege_unexpected' USING ERRCODE = '55000';
  END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'public.customer_protected_identities'::regclass) THEN
    RAISE EXCEPTION 'customer_protected_identities_rls_required' USING ERRCODE = '55000';
  END IF;
END
$verify$;
