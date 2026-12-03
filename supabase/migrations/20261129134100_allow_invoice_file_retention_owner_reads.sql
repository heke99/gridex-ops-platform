-- The SECURITY DEFINER finance owners read the private catalogue and tombstones.
-- FORCE RLS applies to their NOLOGIN owner as well as to API roles.
DO $migration$
DECLARE
  migration_role name := current_user;
  owner_role constant name := 'gridex_ediel_retention_owner';
  temporary_membership boolean;
  original_memberships jsonb;
  finance_table text;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_roles WHERE rolname=owner_role AND NOT rolcanlogin
      AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole
  ) OR EXISTS (
    SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator')
      AND pg_has_role(oid,owner_role,'MEMBER')
  ) THEN
    RAISE EXCEPTION 'invoice_file_retention_owner_role_changed';
  END IF;

  temporary_membership := NOT pg_has_role(migration_role,owner_role,'SET');
  IF temporary_membership THEN
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) INTO original_memberships
    FROM pg_auth_members m WHERE m.roleid=owner_role::regrole;
    EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT FALSE, SET TRUE',owner_role,migration_role);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I',owner_role);

  FOREACH finance_table IN ARRAY ARRAY[
    'invoice_file_catalog','invoice_file_sources','invoice_file_tombstones'
  ] LOOP
    IF NOT EXISTS (
      SELECT FROM pg_class c
      WHERE c.oid=to_regclass(format('gridex_ediel_retention.%I',finance_table))
        AND c.relowner=owner_role::regrole AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'invoice_file_retention_table_security_changed: %',finance_table;
    END IF;
    EXECUTE format('CREATE POLICY invoice_file_owner_read ON gridex_ediel_retention.%I FOR SELECT TO %I USING (true)',finance_table,owner_role);
  END LOOP;

  EXECUTE format('SET LOCAL ROLE %I',migration_role);
  IF temporary_membership THEN
    EXECUTE format('REVOKE %I FROM %I GRANTED BY %I',owner_role,migration_role,migration_role);
    IF (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid)
        FROM pg_auth_members m WHERE m.roleid=owner_role::regrole) IS DISTINCT FROM original_memberships THEN
      RAISE EXCEPTION 'invoice_file_retention_owner_membership_changed';
    END IF;
  END IF;
END
$migration$;
