-- N9 (samlad åtgärdsplan 3.3): no company could get an owner. The staff command guard refused
-- the role for everyone, so "Ägare" was saved as company administrator while template publishing,
-- renewal settings and price decisions require an active owner.
--
-- Only an active platform administrator, in the OPS channel, may now appoint an owner, and only
-- by changing the role of an existing active member (never through an invitation). Company
-- administrators, other owners and the staff API are still refused, also for themselves.
-- Unchanged and still in force: the last active owner cannot be removed or downgraded
-- (canonical_change_tenant_user_access_v1_unchecked, guard_last_functioning_tenant_admin), only
-- an owner or a platform administrator can change an owner, and every change is written to
-- audit_logs, canonical_audit_events (before and after) and canonical_domain_events.
--
-- An owner has the rights of the company administrator plus the owner-only decisions, so the role
-- key is normalised to company_admin wherever a permission profile is looked up (same alias as
-- lib/rbac/roleKeys.ts).

BEGIN;
SET LOCAL lock_timeout='10s';
SET LOCAL statement_timeout='120s';

DO $patch$
DECLARE
  spec record;
  source text;
  definition text;
  patched text;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    (1,'public.gridex_staff_normalize_role_v1(text)',
      '"company_owner":"company_admin"',
      '"company_owner":"company_admin","owner":"company_admin"'),
    -- Promoting the only administrator to owner keeps an administrator.
    (2,'public.gridex_assert_staff_command_v1(jsonb,boolean)',
      $old$v_role_key NOT IN ('company_admin','admin')$old$,
      $new$v_role_key NOT IN ('owner','company_admin','admin')$new$),
    (3,'public.gridex_assert_staff_command_v1(jsonb,boolean)',
      $old$mapping.is_assignable AND mapping.role_key<>'owner'$old$,
      $new$mapping.is_assignable AND (mapping.role_key<>'owner'
        OR (v_operation IN ('change_role','enable') AND v_channel='ops'
          AND public.canonical_actor_is_platform_admin(v_actor_user_id)))$new$),
    -- A role without a permission profile must not pass the ceiling as "no rights".
    (4,'public.gridex_assert_staff_command_v1(jsonb,boolean)',
      $old$public.gridex_staff_role_profile_v1(v_role_key)<@v_permissions$old$,
      $new$public.gridex_staff_role_profile_v1(public.gridex_staff_normalize_role_v1(v_role_key))<@v_permissions$new$)
  ) patch(step,function_name,old_text,new_text) ORDER BY step
  LOOP
    SELECT proc.prosrc,pg_get_functiondef(proc.oid) INTO STRICT source,definition
      FROM pg_proc proc WHERE proc.oid=spec.function_name::regprocedure;
    CONTINUE WHEN position(spec.new_text IN source)>0;
    IF (length(source)-length(replace(source,spec.old_text,'')))<>length(spec.old_text) THEN
      RAISE EXCEPTION 'company_owner_assignment_function_drift:%:%',spec.function_name,spec.step;
    END IF;
    patched:=replace(definition,spec.old_text,spec.new_text);
    EXECUTE patched;
  END LOOP;
END;
$patch$;

-- CREATE OR REPLACE keeps the ACL; repeat it explicitly.
REVOKE ALL ON FUNCTION public.gridex_assert_staff_command_v1(jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_staff_normalize_role_v1(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_normalize_role_v1(text) TO service_role;

-- The access command needs the role definition (seeded 20260810190410); keep an existing row.
INSERT INTO public.roles(key,name,description,scope,is_system_role,is_active)
SELECT 'owner','Bolagsägare','Bolagets ägare. Samma behörigheter som bolagsansvarig samt beslut som kräver ägare.','company',true,true
WHERE NOT EXISTS (SELECT 1 FROM public.roles WHERE key='owner');

-- The owner role got a copy of the company administrator's permissions in August. Permissions
-- added since then were never copied; without them a new owner would lose rights.
INSERT INTO public.role_permissions(role_id,role_key,permission_id,permission_key,effect)
SELECT owner_role.id,'owner',granted.permission_id,granted.permission_key,granted.effect
FROM public.roles owner_role
JOIN public.roles admin_role ON admin_role.key='company_admin'
JOIN public.role_permissions granted ON granted.role_id=admin_role.id
WHERE owner_role.key='owner'
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id=owner_role.id
      AND (existing.permission_id=granted.permission_id OR existing.permission_key=granted.permission_key)
  );

COMMIT;
