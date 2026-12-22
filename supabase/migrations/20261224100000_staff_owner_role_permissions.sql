-- Ägarbeslut 2026-12-22: bolagets ägare (owner) har samma personalbehörighet som bolagets
-- administratör (company_admin). Personal-API:t saknade en profil för owner, så ett byte från
-- company_admin till owner tog bort all åtkomst till supportsidan.
-- Samma regel finns i staffPermissions (lib/staff-api/context.ts). Funktionen används bara av
-- personal-API:t. Rollerna i company_memberships ändras inte, och owner kan fortfarande inte
-- tilldelas via personal-API:t (gridex_assert_staff_command_v1).
CREATE OR REPLACE FUNCTION public.gridex_staff_normalize_role_v1(p_role_key text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $normalize$
WITH normalized AS (SELECT nullif(trim(both '_' from regexp_replace(translate(lower(btrim(p_role_key)),'åäö','aao'),'[^a-z0-9]+','_','g')),'') AS role_key)
SELECT coalesce(('{"superadmin":"super_admin","super_admin":"super_admin","platform_superadmin":"super_admin","platformsuperadmin":"super_admin","platformadmin":"platform_admin","platform_admin":"platform_admin","companyadmin":"company_admin","company_admin":"company_admin","company_owner":"company_admin","tenant_admin":"company_admin","bolagsansvarig":"company_admin","owner":"company_admin","compliance_officer":"compliance_manager","kundservice":"customer_service_agent","customer_service":"customer_service_agent","support":"customer_service_agent","ekonomi":"finance_readonly","finance":"finance_readonly","finance_readonly":"finance_readonly"}'::jsonb)->>role_key,role_key) FROM normalized;
$normalize$;
REVOKE ALL ON FUNCTION public.gridex_staff_normalize_role_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_normalize_role_v1(text) TO service_role;
