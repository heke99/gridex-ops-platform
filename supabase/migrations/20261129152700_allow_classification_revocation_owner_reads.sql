-- The private classification guard must see revocations even under FORCE RLS.
DO $migration$
DECLARE
  migration_role name := current_user;
  owner_role constant name := 'gridex_ediel_retention_owner';
  temporary_membership boolean;
  original_memberships jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_roles WHERE rolname=owner_role AND NOT rolcanlogin
      AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole
  ) OR EXISTS (
    SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator')
      AND pg_has_role(oid,owner_role,'MEMBER')
  ) THEN
    RAISE EXCEPTION 'classification_revocation_owner_role_changed';
  END IF;

  temporary_membership := NOT pg_has_role(migration_role,owner_role,'SET');
  IF temporary_membership THEN
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) INTO original_memberships
    FROM pg_auth_members m WHERE m.roleid=owner_role::regrole;
    EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT FALSE, SET TRUE',owner_role,migration_role);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I',owner_role);

  IF NOT EXISTS (
    SELECT FROM pg_class c
    WHERE c.oid='gridex_ediel_retention.classification_copy_revocations'::regclass
      AND c.relowner=owner_role::regrole AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT FROM pg_proc p
    WHERE p.oid='gridex_ediel_retention.classification_copy_source_current_v1(uuid,uuid)'::regprocedure
      AND p.proowner=owner_role::regrole AND p.prosecdef
  ) OR EXISTS (
    SELECT FROM pg_roles r
    WHERE r.rolname IN ('anon','authenticated','service_role','authenticator')
      AND has_table_privilege(r.oid,'gridex_ediel_retention.classification_copy_revocations'::regclass,'SELECT')
  ) THEN
    RAISE EXCEPTION 'classification_revocation_read_preconditions_changed';
  END IF;
  IF EXISTS (
    SELECT FROM pg_policy p
    WHERE p.polrelid='gridex_ediel_retention.classification_copy_revocations'::regclass
      AND p.polname='classification_revocations_owner_read'
  ) THEN
    IF NOT EXISTS (
      SELECT FROM pg_policy p
      WHERE p.polrelid='gridex_ediel_retention.classification_copy_revocations'::regclass
        AND p.polname='classification_revocations_owner_read'
        AND p.polcmd='r' AND p.polpermissive
        AND p.polroles=ARRAY[owner_role::regrole::oid]
        AND pg_get_expr(p.polqual,p.polrelid)='true' AND p.polwithcheck IS NULL
    ) THEN
      RAISE EXCEPTION 'classification_revocation_read_policy_changed';
    END IF;
  ELSE
    CREATE POLICY classification_revocations_owner_read
      ON gridex_ediel_retention.classification_copy_revocations
      FOR SELECT TO gridex_ediel_retention_owner USING (true);
  END IF;

  EXECUTE format('SET LOCAL ROLE %I',migration_role);
  IF temporary_membership THEN
    EXECUTE format('REVOKE %I FROM %I GRANTED BY %I',owner_role,migration_role,migration_role);
    IF (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid)
        FROM pg_auth_members m WHERE m.roleid=owner_role::regrole) IS DISTINCT FROM original_memberships THEN
      RAISE EXCEPTION 'classification_revocation_owner_membership_changed';
    END IF;
  END IF;
END
$migration$;
