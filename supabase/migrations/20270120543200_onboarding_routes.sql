-- r4456: 14.4, NY.53, NY.68
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

-- Förbered bara den nya identiteten från guiden. Andra bolagsprofiler
-- eller avstängda, tidigare använda inställningar får inte återaktiveras.
CREATE FUNCTION public.gridex_prepare_onboarding_routes_v1(
  p_company_id uuid, p_actor_user_id uuid, p_routes uuid[]
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  c public.companies;
  guide public.tenant_ediel_profiles;
  transport uuid;
  legal_actor uuid;
  roles text[];
  setting uuid;
  v_family text;
  added integer;
BEGIN
  IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'supplier_routes_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO c FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF NOT FOUND OR c.status IS DISTINCT FROM 'onboarding' OR c.is_paused IS DISTINCT FROM false
     OR c.lifecycle_status IN ('suspended','closing','closed')
     OR c.suspended_at IS NOT NULL OR c.archived_at IS NOT NULL OR c.closed_at IS NOT NULL
     OR c.live_ediel_enabled OR c.ediel_production_enabled OR c.ediel_production_status='live'
     OR EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=c.id AND
       (s.state NOT IN ('disabled','configuring','blocked') OR s.first_live_send_approved_at IS NOT NULL))
     OR EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c.id,'ediel.production.send') d WHERE d.allowed)
  THEN RAISE EXCEPTION 'supplier_routes_not_onboarding'; END IF;

  SELECT * INTO STRICT guide FROM public.tenant_ediel_profiles p WHERE p.company_id=c.id
    AND p.environment='production' AND p.market='electricity' AND p.valid_from<=now() AND p.valid_to IS NULL
    AND p.metadata->>'onboarding'='gridex_admin_prepare_supplier_v2' AND NOT p.is_enabled FOR UPDATE;
  SELECT i.actor_id INTO STRICT legal_actor FROM public.tenant_actor_identifiers i
    WHERE i.company_id=c.id AND i.environment='production' AND i.identifier_type='EdielId'
      AND i.valid_from=guide.valid_from AND i.valid_to IS NULL AND i.identifier_value=c.production_ediel_id
      AND EXISTS(SELECT FROM public.platform_actor_identifiers a WHERE a.actor_id=i.actor_id AND a.is_verified
        AND a.identifier_type='EdielId' AND a.identifier_value=i.identifier_value
        AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date))
    FOR SHARE;
  SELECT array_agg(DISTINCT gridex_ediel_readiness.new_business_role_v1(r.role_code)) INTO roles
    FROM public.tenant_actor_roles r WHERE r.company_id=c.id AND r.environment='production'
      AND r.actor_id=legal_actor AND r.valid_from=guide.valid_from AND r.valid_to IS NULL
      AND EXISTS(SELECT FROM public.platform_actor_roles pr WHERE pr.actor_id=r.actor_id
        AND lower(pr.actor_role)=lower(r.role_code) AND pr.is_active);
  IF roles IS NULL OR array_position(roles,NULL) IS NOT NULL THEN RAISE EXCEPTION 'supplier_routes_roles'; END IF;
  SELECT actor_id INTO STRICT transport FROM public.gridex_platform_agent_v1('production',(now() AT TIME ZONE 'Europe/Stockholm')::date);
  IF transport IS DISTINCT FROM legal_actor AND NOT EXISTS (
    SELECT FROM public.tenant_counterparty_relations t WHERE t.company_id=c.id AND t.environment='production'
      AND t.relation_type='ediel_transport_agent' AND t.counterparty_actor_id=transport AND t.is_enabled
      AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())
      AND roles <@ ARRAY(SELECT gridex_ediel_readiness.new_business_role_v1(m) FROM unnest(t.mandate_roles) m)
  ) THEN RAISE EXCEPTION 'supplier_routes_mandate'; END IF;

  IF p_routes IS NULL AND NOT EXISTS (
    SELECT FROM public.ediel_actor_settings a WHERE a.company_id=c.id AND a.environment='production'
  ) THEN
    PERFORM public.canonical_save_ediel_actor_profile(jsonb_build_object(
      'company_id',c.id,'company_name',c.name,'production_ediel_id',c.production_ediel_id,
      'actor_role',CASE WHEN 'supplier'=ANY(roles) THEN 'supplier' ELSE 'energy_service_company' END,
      'production_is_active',true,'actor_user_id',p_actor_user_id,'idempotency_key','onboarding-route:'||guide.id));
  END IF;
  SELECT a.id INTO STRICT setting FROM public.ediel_actor_settings a WHERE a.company_id=c.id
    AND a.environment='production' AND a.is_active AND a.ediel_id=c.production_ediel_id
    AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=ANY(roles) FOR SHARE;
  IF p_routes IS NULL THEN RETURN true; END IF;

  IF cardinality(p_routes)<>2 THEN RAISE EXCEPTION 'supplier_routes_pair_required'; END IF;
  FOREACH v_family IN ARRAY ARRAY['PRODAT','UTILTS'] LOOP
    PERFORM FROM public.ediel_route_profiles r WHERE r.company_id=c.id AND r.id=ANY(p_routes)
      AND r.environment='production' AND r.actor_setting_id=setting AND r.sender_ediel_id=c.production_ediel_id
      AND r.production_mode='shadow' AND r.metadata->>'source'='platform_go_live_route_wizard'
      AND r.message_family=v_family AND r.is_active AND r.is_enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_routes_incomplete'; END IF;
  END LOOP;

  -- Bara exakta kodvarianter som den valda rollen får sända och som
  -- fortfarande har en giltig profil. Öppna aldrig guidens jokertecken.
  WITH edition AS (
    SELECT e.catalog FROM gridex_ediel_readiness.source_editions e ORDER BY e.recorded_at DESC,e.source_version LIMIT 1
  ), permitted AS (
    SELECT DISTINCT rp.family AS family_name, mp.message_code, mp.transaction_subtype
    FROM edition CROSS JOIN LATERAL jsonb_array_elements(edition.catalog) entry
    JOIN public.ediel_message_profiles mp ON mp.message_code=entry->>'code'
      AND mp.transaction_subtype=coalesce(entry->>'subtype','') AND mp.is_enabled AND mp.direction IN ('outbound','both')
    JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id AND rp.family=entry->>'family'
      AND rp.market='electricity' AND rp.status='active' AND rp.valid_from<=current_date
      AND (rp.valid_to IS NULL OR rp.valid_to>=current_date)
    WHERE rp.family IN ('PRODAT','UTILTS') AND mp.message_code<>'ERR' AND entry->>'direction' IN ('outbound','both')
      AND EXISTS(SELECT FROM jsonb_array_elements_text(entry->'senderRoles') sr
        WHERE gridex_ediel_readiness.new_business_role_v1(sr)=ANY(roles))
  ), inserted AS (
    INSERT INTO public.tenant_message_capabilities(company_id,environment,message_family,message_code,
      transaction_subtype,direction,is_enabled,valid_from,metadata)
    SELECT c.id,'production',family_name,message_code,transaction_subtype,'outbound',true,guide.valid_from,
      jsonb_build_object('onboardingProfile',guide.id) FROM permitted
    RETURNING message_family
  ) SELECT count(DISTINCT message_family) INTO added FROM inserted;
  IF added<>2 THEN RAISE EXCEPTION 'supplier_routes_no_registered_codes'; END IF;
  UPDATE public.tenant_ediel_profiles SET is_enabled=true WHERE company_id=c.id AND id=guide.id;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values)
    VALUES(c.id,p_actor_user_id,'company',c.id::text,'onboarding_routes_prepared',
      jsonb_build_object('profileId',guide.id,'routeIds',p_routes,'roles',roles));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_prepare_onboarding_routes_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_prepare_onboarding_routes_v1(uuid,uuid,uuid[]) TO service_role;
COMMIT;
