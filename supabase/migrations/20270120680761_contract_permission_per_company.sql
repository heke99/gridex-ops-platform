-- Rätten att skapa, ändra, publicera och prissätta avtal ska finnas i just det bolag som avtalet gäller.
-- Den tidigare kontrollen räknade rättigheter från alla personens bolag. Den som är bolagsansvarig i ett
-- bolag och kundtjänst i ett annat kunde därför räknas som avtalsansvarig i båda.
-- Plattformens administratörer påverkas inte. Anrop utan person nekas som förut.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- Bara namnet på kontrollen byts i färdiga funktioner. Tabellerna de läser kontrolleras när de körs.
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.gridex_contract_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'auth', 'pg_temp'
    AS $$
  -- Den gamla kontrollen gäller fortfarande. Villkoren nedan kan bara göra den snävare.
  select coalesce(public.gridex_contract_actor_has_permission(p_actor_user_id,p_permission)
    and (
      exists(
        select 1 from public.admin_users au
        where au.user_id=p_actor_user_id and coalesce(au.is_active,true)
          and public.gridex_normalize_platform_role(au.role) in ('super_admin','platform_admin')
      )
      or exists(
        select 1 from public.user_roles ur left join public.roles r on r.id=ur.role_id
        where ur.user_id=p_actor_user_id and coalesce(ur.status,'active')='active' and coalesce(ur.is_active,true)
          and public.gridex_normalize_platform_role(coalesce(ur.role,r.key,r.name)) in ('super_admin','platform_admin')
      )
      or (
        p_company_id is not null
        and exists(
          select 1 from public.company_memberships cm
          where cm.user_id=p_actor_user_id and cm.company_id=p_company_id
            and cm.status='active' and coalesce(cm.is_active,true)
        )
        and p_permission=any(public.gridex_get_user_permissions_in_company(p_actor_user_id,p_company_id))
      )
    ),false)
$$;

CREATE OR REPLACE FUNCTION public.gridex_assert_company_contract_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth', 'pg_temp'
    AS $$
begin
  if public.gridex_contract_actor_has_company_permission(p_actor_user_id,p_company_id,p_permission) is not true then
    raise exception using errcode='42501',message='contract_permission_denied:'||coalesce(p_permission,'unknown');
  end if;
end $$;

REVOKE ALL ON FUNCTION public.gridex_contract_actor_has_company_permission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_assert_company_contract_permission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_contract_actor_has_company_permission(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_assert_company_contract_permission(uuid, uuid, text) TO service_role;

-- Byt kontrollen i varje funktion som vet vilket bolag det gäller. Resten av funktionerna är oförändrad.
DO $change$
DECLARE
  target record;
  changed text;
  remaining text;
BEGIN
  FOR target IN
    SELECT p.oid, p.oid::regprocedure AS fn, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f' AND p.prosrc ~ 'gridex_assert_contract_permission\s*\('
    ORDER BY p.oid
  LOOP
    changed := target.definition;
    IF 'p_company_id' = ANY((SELECT proargnames FROM pg_proc WHERE oid=target.oid)::text[]) THEN
      changed := regexp_replace(changed,
        'gridex_assert_contract_permission\s*\(\s*(p_actor_user_id|p_actor_id)\s*,',
        'gridex_assert_company_contract_permission(\1, p_company_id,', 'g');
    ELSE
      -- Kontrollen vid sparat signerat avtal läser bolaget på dokumentets rad.
      changed := regexp_replace(changed,
        'gridex_assert_contract_permission\s*\(\s*new\.created_by\s*,',
        'gridex_assert_company_contract_permission(new.created_by, new.company_id,', 'g');
    END IF;
    IF changed ~ 'gridex_assert_contract_permission\s*\(' THEN
      RAISE EXCEPTION 'contract_permission_source_changed: %', target.fn;
    END IF;
    EXECUTE changed;
  END LOOP;

  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO remaining
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prosrc ~ 'gridex_assert_contract_permission\s*\(';
  IF remaining IS NOT NULL THEN RAISE EXCEPTION 'contract_permission_source_remaining: %', remaining; END IF;
END
$change$;

-- Bolagsansvarig får som förut inte dela ut rollen prisgodkännare. Den egna rätten att publicera pris ligger
-- kvar på rollens rader. Den som har fått pricing.publish personligen kan dela ut rollen som tidigare.
CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce(('{"admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "pricing.read", "pricing.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write", "users.read"], "super_admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.create", "contracts.create_version", "contracts.edit_draft", "contracts.publish", "contracts.read", "contracts.request_signature", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "permissions.manage", "poa.read", "poa.write", "pricing.publish", "pricing.read", "pricing.write", "reports.read", "roles.manage", "sites.read", "sites.write", "switching.read", "switching.write", "tenants.invite", "tenants.read", "tenants.write", "users.read", "users.write", "whitelabel.read", "whitelabel.write"], "company_admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.create", "contracts.create_version", "contracts.edit_draft", "contracts.publish", "contracts.read", "contracts.request_signature", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "pricing.read", "pricing.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write", "tenants.invite", "users.read", "users.write"], "sales_manager": ["cases.read", "cases.write", "communication.read", "communication.send", "contracts.read", "customers.read", "customers.write", "documents.read", "documents.write", "poa.read", "reports.read", "users.read"], "partner_manager": ["audit.read", "billing_underlay.read", "communication.read", "customers.read", "documents.read", "integrations.read", "integrations.write", "masterdata.read", "metering.read", "partner_exports.read", "partner_exports.write", "reports.read", "sites.read", "switching.read"], "pricing_manager": ["audit.read", "contracts.read", "contracts.write", "customers.read", "pricing.read", "pricing.write", "reports.read"], "finance_readonly": ["audit.read", "billing_underlay.read", "contracts.read", "customers.read", "partner_exports.read", "pricing.read", "reports.read"], "operations_agent": ["billing_underlay.export", "billing_underlay.read", "communication.read", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "masterdata.read", "masterdata.write", "metering_points.read", "metering_points.write", "metering.read", "metering.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write"], "partner_api_user": ["partner_exports.read"], "pricing_approver": ["audit.read", "contracts.read", "pricing.publish", "pricing.read", "reports.read"], "compliance_manager": ["audit.read", "billing_underlay.read", "cases.read", "communication.read", "contracts.read", "customers.read", "documents.read", "masterdata.read", "metering.read", "metering_points.read", "partner_exports.read", "poa.read", "pricing.read", "reports.read", "sites.read", "switching.read", "users.read"], "executive_readonly": ["audit.read", "billing_underlay.read", "communication.read", "contracts.read", "customers.read", "metering.read", "partner_exports.read", "pricing.read", "reports.read", "switching.read", "users.read"], "operations_manager": ["audit.read", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write"], "customer_service_agent": ["billing_underlay.read", "cases.read", "cases.write", "communication.read", "contracts.read", "contracts.request_signature", "customers.read", "documents.read", "documents.write", "masterdata.read", "metering.read", "metering_points.read", "poa.read", "reports.read", "sites.read", "switching.read"], "customer_service_manager": ["audit.read", "billing_underlay.read", "cases.read", "cases.write", "communication.read", "communication.send", "contracts.read", "contracts.request_signature", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "masterdata.read", "metering.read", "metering_points.read", "partner_exports.read", "poa.read", "reports.read", "sites.read", "switching.read", "users.read"], "white_label_platform_admin": ["audit.read", "communication.read", "communication.send", "reports.read", "tenants.invite", "tenants.read", "users.read", "users.write", "whitelabel.read", "whitelabel.write"]}'::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$$;

COMMIT;
