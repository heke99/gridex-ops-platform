-- Ägarbeslut 2026-12-22: bolagets ägare (owner) har samma behörighet på supportsidan som
-- bolagets administratör (company_admin). Personal-API:t saknade en profil för owner, så ett
-- byte från company_admin till owner tog bort all åtkomst till supportsidan.
-- Samma regel finns i staffPermissions (lib/staff-api/context.ts).
-- Gäller bara personal-API:t och bara det egna bolaget. OPS egen användarhantering använder
-- samma behörighetsfunktion med p_allow_platform=true och behåller sin regel för owner.
-- Rollerna i company_memberships ändras inte, och owner kan fortfarande inte tilldelas via
-- personal-API:t (gridex_assert_staff_command_v1).
CREATE OR REPLACE FUNCTION public.gridex_staff_normalize_role_v1(p_role_key text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $normalize$
WITH normalized AS (SELECT nullif(trim(both '_' from regexp_replace(translate(lower(btrim(p_role_key)),'åäö','aao'),'[^a-z0-9]+','_','g')),'') AS role_key)
SELECT coalesce(('{"superadmin":"super_admin","super_admin":"super_admin","platform_superadmin":"super_admin","platformsuperadmin":"super_admin","platformadmin":"platform_admin","platform_admin":"platform_admin","companyadmin":"company_admin","company_admin":"company_admin","company_owner":"company_admin","tenant_admin":"company_admin","bolagsansvarig":"company_admin","owner":"company_admin","compliance_officer":"compliance_manager","kundservice":"customer_service_agent","customer_service":"customer_service_agent","support":"customer_service_agent","ekonomi":"finance_readonly","finance":"finance_readonly","finance_readonly":"finance_readonly"}'::jsonb)->>role_key,role_key) FROM normalized;
$normalize$;
REVOKE ALL ON FUNCTION public.gridex_staff_normalize_role_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_normalize_role_v1(text) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_staff_actor_permissions_v1(
  p_company_id uuid, p_actor_user_id uuid, p_allow_platform boolean DEFAULT false
)
RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_role_key text;
  v_permissions text[];
BEGIN
  IF p_allow_platform AND public.canonical_actor_is_platform_admin(p_actor_user_id) THEN
    v_permissions := public.gridex_staff_role_profile_v1('super_admin');
  ELSE
    SELECT public.gridex_staff_normalize_role_v1(cm.role_key) INTO v_role_key
    FROM public.company_memberships cm
    JOIN public.user_profiles profile ON profile.id=cm.user_id AND profile.user_status='active'
    JOIN auth.users auth_user ON auth_user.id=cm.user_id
    WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id
      -- OPS egen användarhantering (channel 'ops') är oförändrad för owner.
      AND NOT (p_allow_platform AND lower(btrim(cm.role_key))='owner')
      AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL
      AND auth_user.deleted_at IS NULL
      AND (auth_user.banned_until IS NULL OR auth_user.banned_until<=now());
    IF v_role_key IS NULL OR v_role_key IN ('super_admin','platform_admin','white_label_platform_admin','customer') THEN
      RETURN ARRAY[]::text[];
    END IF;
    v_permissions := public.gridex_staff_role_profile_v1(v_role_key);
    IF cardinality(v_permissions)=0 THEN RETURN ARRAY[]::text[]; END IF;
  END IF;

  SELECT coalesce(array_agg(DISTINCT granted.permission ORDER BY granted.permission),ARRAY[]::text[])
  INTO v_permissions
  FROM (
    SELECT unnest(v_permissions) AS permission
    UNION
    SELECT coalesce(nullif(up.permission_key,''),catalog.key,catalog.name)
    FROM public.user_permissions up
    LEFT JOIN public.permissions catalog ON catalog.id=up.permission_id AND catalog.is_active
    WHERE up.company_id=p_company_id AND up.user_id=p_actor_user_id
      AND up.status='active' AND up.is_active AND up.effect='allow'
  ) granted
  WHERE EXISTS (
    SELECT FROM public.permissions active_catalog
    WHERE active_catalog.key=granted.permission AND active_catalog.is_active
  )
    AND NOT EXISTS (
      SELECT FROM public.user_permissions denied
      LEFT JOIN public.permissions catalog ON catalog.id=denied.permission_id
      WHERE denied.user_id=p_actor_user_id
        AND (denied.company_id IS NULL OR denied.company_id=p_company_id)
        AND denied.status='active' AND denied.is_active AND denied.effect='deny'
        AND coalesce(nullif(denied.permission_key,''),catalog.key,catalog.name)=granted.permission
    )
    AND NOT EXISTS (
      SELECT FROM public.user_permission_overrides denied
      WHERE denied.user_id=p_actor_user_id
        AND (denied.company_id IS NULL OR denied.company_id=p_company_id)
        AND denied.is_active AND denied.effect='deny'
        AND denied.permission_key=granted.permission
        AND (denied.valid_from IS NULL OR denied.valid_from<=clock_timestamp())
        AND (denied.valid_to IS NULL OR clock_timestamp()<denied.valid_to)
    );
  RETURN v_permissions;
END;
$function$;
REVOKE ALL ON FUNCTION public.gridex_staff_actor_permissions_v1(uuid,uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_actor_permissions_v1(uuid,uuid,boolean) TO service_role;
