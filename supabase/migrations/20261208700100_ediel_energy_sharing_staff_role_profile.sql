-- V2-ED-DDQ: ediel.energy_sharing.manage i personalprofilen för handläggare och administratörer
-- (super_admin, company_admin, admin, operations_manager, operations_agent).
-- Additivt tillägg i den applicerade personalprofilen (identisk med lib/admin/accessModel.ts),
-- samma mönster som 20261203100000.
DO $staff_profile$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('public.gridex_staff_role_profile_v1(text)'::pg_catalog.regprocedure);
  profiles jsonb;
  role_key text;
BEGIN
  profiles := pg_catalog.substring(definition, $re$\('(\{.*\})'::jsonb\)$re$)::jsonb;
  IF profiles IS NULL OR pg_catalog.jsonb_typeof(profiles) <> 'object' THEN
    RAISE EXCEPTION 'staff_role_profile_definition_unrecognized';
  END IF;
  FOREACH role_key IN ARRAY ARRAY['super_admin', 'company_admin', 'admin', 'operations_manager', 'operations_agent'] LOOP
    IF pg_catalog.jsonb_typeof(profiles -> role_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'staff_role_profile_role_missing: %', role_key;
    END IF;
    profiles := pg_catalog.jsonb_set(profiles, ARRAY[role_key], (
      SELECT pg_catalog.jsonb_agg(DISTINCT permission ORDER BY permission)
      FROM pg_catalog.jsonb_array_elements_text((profiles -> role_key) || '["ediel.energy_sharing.manage"]'::jsonb) AS permission
    ));
  END LOOP;
  EXECUTE pg_catalog.format($create$
CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $profile$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce((%L::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$profile$$create$, profiles::text);
END
$staff_profile$;
REVOKE ALL ON FUNCTION public.gridex_staff_role_profile_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_role_profile_v1(text) TO service_role;
