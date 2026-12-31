   -- bolag i drift kan intyget redan vara markerat som behandlat.
   IF NOT live OR cap->'ready' IS DISTINCT FROM 'true'::jsonb THEN
    IF (CASE WHEN p_check_profile IS NULL THEN cap->'missing' IS DISTINCT FROM '["production_route_missing"]'::jsonb
      ELSE cap->'ready' IS DISTINCT FROM 'true'::jsonb OR NOT cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p_check_profile)) END)
     OR NOT EXISTS(
     SELECT FROM gridex_ediel_readiness.production_attestations a WHERE a.company_id=company.id
      AND a.actor_role=role_key AND a.message_family=family AND a.ended_at IS NULL
      AND cap->>'evidenceReference'='intyg:'||a.id::text AND gridex_ediel_readiness.actor_is_super_admin_v1(a.attested_by)
      AND (live OR (a.attested_by=p_actor_user_id AND a.settled_at IS NULL))
      AND a.identity @> '{"approvalFormVersion":2}' AND a.identity->>'legalEdielId'=company.production_ediel_id
      AND a.held_digest IS NOT DISTINCT FROM options->>'heldDigest') THEN CONTINUE;
    END IF;
   END IF;
   identity_now:=gridex_ediel_readiness.current_portal_identity_v1(company.id,role_key,family);
   IF identity_now->>'legalEdielId' IS DISTINCT FROM company.production_ediel_id
      AND mp.direction IN ('outbound','both') AND mp.transaction_subtype=coalesce(p->>'subtype','') AND rp.family=item.family AND rp.market='electricity' AND rp.status='active'
      AND rp.valid_from<=current_date AND (rp.valid_to IS NULL OR rp.valid_to>=current_date)));
  IF codes IS NULL THEN missing:=missing||'message_code_missing'::text; END IF;

  -- Guidens rutt är en mall utan nätägare och har ingen miljö på kommunikationsrutten. Profilen är då uttryckligen produktion.
  unb_id:=split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,item.role,item.family)#>>'{unbEdielIds,0}',':',1);
  SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',coalesce(nullif(btrim(r.route_name),''),r.id::text),'receiverEdielId',nullif(btrim(r.receiver_ediel_id),'')) 
   ||CASE WHEN approval_route.prepared THEN '{"preparedForApproval":true}'::jsonb ELSE '{}'::jsonb END
   ORDER BY approval_route.prepared DESC NULLS LAST,r.route_name,r.id) INTO routes
  FROM public.ediel_route_profiles r JOIN public.communication_routes cr ON cr.id=r.communication_route_id AND cr.company_id=p_company_id
  LEFT JOIN public.platform_actor_routes registry ON registry.id::text=r.metadata->>'platform_actor_route_id'
  LEFT JOIN LATERAL (
   SELECT true AS fresh, EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=p_company_id AND al.actor_user_id=p_actor_user_id AND a.attested_by=p_actor_user_id
     AND al.entity_type='ediel_route_profile' AND al.entity_id=r.id::text AND al.action='verified_grid_owner_route_prepared'
     AND al.metadata->>'preparedVersion'=r.route_version::text AND al.metadata#>>'{preparation,attestation}'=decision->>'evidenceReference'
     AND al.metadata->'preparation'=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata-'preparedForApproval')
     AND r.metadata->'preparedForApproval'='true' AND r.production_mode='shadow' AND NOT r.is_production_ready) AS prepared
   FROM gridex_ediel_readiness.production_attestations a
   WHERE a.company_id=p_company_id AND a.actor_role=item.role AND a.message_family=item.family
    AND a.identity @> '{"approvalFormVersion":2}' AND a.ended_at IS NULL AND a.settled_at IS NULL
    AND decision->>'evidenceReference'='intyg:'||a.id::text AND gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id)
    AND NOT EXISTS(SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))
  ) approval_route ON true
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.is_enabled AND r.is_active IS NOT FALSE AND r.is_test_route IS NOT TRUE
   AND cr.is_active AND coalesce(cr.environment_type::text,'production')='production' AND upper(btrim(r.message_family))=item.family
   AND (approval_route.fresh AND r.production_mode='disabled' AND NOT r.is_production_ready AND r.metadata ? 'platform_actor_route_id'
      AND r.metadata ? 'sender_settings_id' AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')) IS NOT TRUE
   AND (r.metadata->'preparedForApproval'='true' AND approval_route.prepared IS NOT TRUE AND NOT EXISTS(
      SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))) IS NOT TRUE
   AND (r.application_reference LIKE '23-DDQ-%' AND item.role='esco' OR r.application_reference LIKE '23-DGI-%' AND item.role='supplier') IS NOT TRUE
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))
   AND NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
     AND (c.certificate_valid_from>now() OR c.certificate_valid_to<=now()))
   AND (nullif(r.metadata->>'platform_actor_route_id','') IS NULL OR (registry.environment='production' AND registry.is_verified AND registry.status='active' AND registry.auto_send_allowed
     AND upper(registry.message_family)=item.family AND lower(btrim(registry.communication_address))=lower(btrim(cr.target_email))
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id)));
  IF routes IS NULL THEN missing:=missing||'production_route_missing'::text; END IF;

