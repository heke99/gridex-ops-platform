-- Att be om signering av ett sparat avtal får inte medföra rätt att skapa avtal.
-- Personal får bara begära underskrift för sitt eget bolag.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.permissions (key, name, category, description, is_active)
VALUES ('contracts.request_signature','Begära signering av sparat avtal','contracts',
  'Du får begära signering av ett färdigt avtal på kundens sparade e-postadress.',true);

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles r CROSS JOIN public.permissions p
WHERE r.key IN ('super_admin','owner','company_admin','customer_service_agent','customer_service_manager')
  AND p.key='contracts.request_signature' AND p.is_active
  AND NOT EXISTS (SELECT FROM public.role_permissions rp WHERE (rp.role_id=r.id OR rp.role_key=r.key)
    AND (rp.permission_id=p.id OR rp.permission_key=p.key));

-- Behåll befintlig kontroll för avtalsförfattare. Den avgränsade vägen är
-- enbart för handläggaren i rätt bolag, aldrig extern beställning, annan
-- mottagare eller ny publicering. Samma kontroll i kö, omtag och förberedelse.
DO $change$
DECLARE
  target record;
  body text;
  definition text;
  gate constant text := $gate$IF public.gridex_contract_actor_has_permission(p_actor_user_id,'contracts.create') IS TRUE
     AND (public.canonical_actor_is_platform_admin(p_actor_user_id) IS TRUE
          OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.create') IS TRUE) THEN
    PERFORM public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');
  ELSE
    IF current_setting('role',true) IS DISTINCT FROM 'service_role'
       OR p_channel IS DISTINCT FROM 'internal'
       OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.request_signature') IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='contract_permission_denied:contracts.request_signature';
    END IF;
    -- The company check honours account state, membership and explicit user denials.
    -- Require the approved company role too. A direct grant alone is insufficient.
    PERFORM ur.id FROM public.user_roles ur
      JOIN public.roles sign_role ON sign_role.id=ur.role_id
      JOIN public.role_permissions rp ON rp.role_id=sign_role.id
      JOIN public.permissions p ON p.id=rp.permission_id
      JOIN public.company_memberships cm ON cm.company_id=ur.company_id AND cm.user_id=ur.user_id
      WHERE ur.user_id=p_actor_user_id AND ur.company_id=p_company_id
        AND cm.is_active AND cm.status='active' AND cm.accepted_at IS NOT NULL
        AND ur.is_active AND ur.status='active' AND sign_role.is_active AND rp.effect='allow'
        AND sign_role.key IN ('owner','company_admin','customer_service_agent','customer_service_manager')
        AND p.is_active AND p.key='contracts.request_signature'
      FOR SHARE OF ur,sign_role,rp,p,cm;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='contract_permission_denied:contracts.request_signature';
    END IF;
    PERFORM id FROM public.companies WHERE id=p_company_id FOR SHARE;
    PERFORM id FROM public.customer_contracts
      WHERE id=p_contract_id AND company_id=p_company_id AND customer_id=p_customer_id
        AND contract_publication_version_id IS NOT NULL AND contract_product_version_id IS NOT NULL
        AND price_plan_version_id IS NOT NULL AND legal_bundle_version_id IS NOT NULL
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='signature_saved_binding_required';
    END IF;
    PERFORM id FROM public.customers WHERE id=p_customer_id AND company_id=p_company_id
      AND lower(btrim(email))=lower(btrim(p_recipient_email)) FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='signature_saved_recipient_required';
    END IF;
  END IF;$gate$;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.gridex_queue_customer_contract_signature_command_v1(uuid,uuid,uuid,uuid,text,text,double precision,uuid,uuid,jsonb)'::regprocedure,
     '2178e9f44cf3f3caa64a63e7490ecd35ed558c37c3999160652ef39def816d66',
     $old$PERFORM public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');$old$),
    ('public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'::regprocedure,
     '77c148a601586ea1e72a0ea05107555db0eefccb2f0343b0f875b95df3f47452',
     $old$perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');$old$)
  ) AS expected(fn, digest, original)
  LOOP
    SELECT prosrc, pg_get_functiondef(oid) INTO STRICT body, definition FROM pg_proc WHERE oid=target.fn;
    IF encode(sha256(convert_to(body,'UTF8')),'hex') <> target.digest
      OR array_length(string_to_array(body,target.original),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'signature_permission_source_changed: %', target.fn;
    END IF;
    EXECUTE replace(definition,target.original,gate);
  END LOOP;
END
$change$;

-- Rollen owner normaliseras till company_admin vid kontroll av personal.
CREATE OR REPLACE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce(('{"admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "pricing.read", "pricing.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write", "users.read"], "super_admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.request_signature", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "permissions.manage", "poa.read", "poa.write", "pricing.publish", "pricing.read", "pricing.write", "reports.read", "roles.manage", "sites.read", "sites.write", "switching.read", "switching.write", "tenants.invite", "tenants.read", "tenants.write", "users.read", "users.write", "whitelabel.read", "whitelabel.write"], "company_admin": ["audit.read", "billing.settings.manage", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "cases.read", "cases.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.request_signature", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "integrations.read", "integrations.write", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "pricing.read", "pricing.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write", "tenants.invite", "users.read", "users.write"], "sales_manager": ["cases.read", "cases.write", "communication.read", "communication.send", "contracts.read", "customers.read", "customers.write", "documents.read", "documents.write", "poa.read", "reports.read", "users.read"], "partner_manager": ["audit.read", "billing_underlay.read", "communication.read", "customers.read", "documents.read", "integrations.read", "integrations.write", "masterdata.read", "metering.read", "partner_exports.read", "partner_exports.write", "reports.read", "sites.read", "switching.read"], "pricing_manager": ["audit.read", "contracts.read", "contracts.write", "customers.read", "pricing.read", "pricing.write", "reports.read"], "finance_readonly": ["audit.read", "billing_underlay.read", "contracts.read", "customers.read", "partner_exports.read", "pricing.read", "reports.read"], "operations_agent": ["billing_underlay.export", "billing_underlay.read", "communication.read", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "masterdata.read", "masterdata.write", "metering_points.read", "metering_points.write", "metering.read", "metering.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write"], "partner_api_user": ["partner_exports.read"], "pricing_approver": ["audit.read", "contracts.read", "pricing.publish", "pricing.read", "reports.read"], "compliance_manager": ["audit.read", "billing_underlay.read", "cases.read", "communication.read", "contracts.read", "customers.read", "documents.read", "masterdata.read", "metering.read", "metering_points.read", "partner_exports.read", "poa.read", "pricing.read", "reports.read", "sites.read", "switching.read", "users.read"], "executive_readonly": ["audit.read", "billing_underlay.read", "communication.read", "contracts.read", "customers.read", "metering.read", "partner_exports.read", "pricing.read", "reports.read", "switching.read", "users.read"], "operations_manager": ["audit.read", "billing_underlay.export", "billing_underlay.read", "billing_underlay.write", "communication.read", "communication.send", "communication.write", "contracts.read", "contracts.write", "customers.erasure.execute", "customers.move_out.register", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "ediel.energy_sharing.manage", "ediel.source.review", "masterdata.read", "masterdata.write", "metering.read", "metering.write", "metering_points.read", "metering_points.write", "partner_exports.read", "partner_exports.write", "poa.read", "poa.write", "reports.read", "sites.read", "sites.write", "switching.read", "switching.write"], "customer_service_agent": ["billing_underlay.read", "cases.read", "cases.write", "communication.read", "contracts.read", "contracts.request_signature", "customers.read", "documents.read", "documents.write", "masterdata.read", "metering.read", "metering_points.read", "poa.read", "reports.read", "sites.read", "switching.read"], "customer_service_manager": ["audit.read", "billing_underlay.read", "cases.read", "cases.write", "communication.read", "communication.send", "contracts.read", "contracts.request_signature", "customers.read", "customers.restriction.execute", "customers.write", "documents.read", "documents.write", "masterdata.read", "metering.read", "metering_points.read", "partner_exports.read", "poa.read", "reports.read", "sites.read", "switching.read", "users.read"], "white_label_platform_admin": ["audit.read", "communication.read", "communication.send", "reports.read", "tenants.invite", "tenants.read", "users.read", "users.write", "whitelabel.read", "whitelabel.write"]}'::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$$;

COMMIT;
