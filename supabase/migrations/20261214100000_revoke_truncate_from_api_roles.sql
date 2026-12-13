-- Hardening: the API roles anon and authenticated never need TRUNCATE.
-- TRUNCATE bypasses row level security. It is not reachable through PostgREST,
-- but the latent privilege is removed from every table in application schemas,
-- and tables created later by postgres in public no longer grant it.
-- service_role and owner roles are untouched. Idempotent.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT table_schema, table_name, grantee
    FROM information_schema.role_table_grants
    WHERE privilege_type = 'TRUNCATE'
      AND grantee IN ('anon', 'authenticated')
      AND table_schema NOT IN ('pg_catalog', 'information_schema')
  LOOP
    EXECUTE format('REVOKE TRUNCATE ON TABLE %I.%I FROM %I', r.table_schema, r.table_name, r.grantee);
  END LOOP;
END $$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE TRUNCATE ON TABLES FROM anon, authenticated;
