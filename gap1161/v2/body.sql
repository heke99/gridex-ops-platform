CREATE OR REPLACE FUNCTION public.ediel_production_activation_options_v1(p_actor_user_id uuid, p_company_id uuid, p_capability_fingerprint text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
 general text[]:=ARRAY[]::text[]; legal_actor uuid; legal_id text; legal_count integer; release_fingerprint text; agents integer;
 held uuid[]; relation public.tenant_counterparty_relations%rowtype; item record; missing text[]; decision jsonb; codes text[]; routes jsonb; unb_id text; result jsonb:='[]'::jsonb;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_production_activation_forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id) THEN RAISE EXCEPTION 'tenant_not_found' USING ERRCODE='22023'; END IF;

 -- Samma grund som kontrollen av varje meddelande kräver.
 SELECT r.capability_fingerprint INTO release_fingerprint FROM public.platform_release_receipts r WHERE r.environment='production' AND r.status='verified'
  AND r.verified_at IS NOT NULL AND nullif(r.ci_run_id,'') IS NOT NULL AND nullif(r.deployment_id,'') IS NOT NULL AND r.capability_fingerprint IS NOT NULL
  ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1;
 IF release_fingerprint IS NULL OR release_fingerprint IS DISTINCT FROM p_capability_fingerprint THEN general:=general||'release_not_verified'::text; END IF;
 IF NOT coalesce((SELECT x.is_ready FROM public.platform_runtime_readiness x WHERE x.id),false) THEN general:=general||'platform_not_ready'::text; END IF;
 IF NOT EXISTS(SELECT FROM public.tenant_ediel_profiles x WHERE x.company_id=p_company_id AND x.environment='production' AND x.market='electricity' AND x.is_enabled
   AND x.valid_from<=now() AND (x.valid_to IS NULL OR x.valid_to>now())) THEN general:=general||'production_profile_missing'::text; END IF;
 SELECT count(DISTINCT (i.actor_id,btrim(i.identifier_value))),(array_agg(i.actor_id ORDER BY i.id))[1],min(btrim(i.identifier_value)) INTO legal_count,legal_actor,legal_id
  FROM public.tenant_actor_identifiers i WHERE i.company_id=p_company_id AND i.environment='production' AND i.identifier_type='EdielId'
   AND i.valid_from<=now() AND (i.valid_to IS NULL OR i.valid_to>now());
 IF legal_count<>1 OR legal_actor IS NULL OR nullif(legal_id,'') IS NULL THEN general:=general||'legal_identity_ambiguous'::text;legal_actor:=NULL; END IF;
 SELECT count(*) INTO agents FROM public.tenant_counterparty_relations t WHERE t.company_id=p_company_id AND t.environment='production'
  AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now());
 IF agents=1 THEN
  SELECT t.* INTO relation FROM public.tenant_counterparty_relations t WHERE t.company_id=p_company_id AND t.environment='production'
   AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now());
 END IF;

 FOR item IN
  SELECT x.role,fam.family FROM (
   SELECT gridex_ediel_readiness.new_business_role_v1(t.role_code) AS role FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production'
    AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())
   UNION SELECT gridex_ediel_readiness.new_business_role_v1(a.actor_role) FROM public.ediel_agt_readiness a WHERE a.company_id=p_company_id AND a.portal_status IS NOT NULL) x
  CROSS JOIN unnest(ARRAY['PRODAT','UTILTS']) fam(family) WHERE x.role IS NOT NULL ORDER BY x.role DESC,fam.family
 LOOP
  missing:=general;
  decision:=gridex_ediel_readiness.new_business_status_v1(p_company_id,item.role,item.family);
  IF decision->>'status' IS DISTINCT FROM 'approved' THEN missing:=missing||CASE WHEN decision->>'basis'='attested' THEN ARRAY(SELECT 'attested_'||k FROM jsonb_array_elements_text(decision->'unresolved') k) ELSE ARRAY['actor_test_not_approved'] END; END IF;
  IF NOT EXISTS(SELECT FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production' AND t.actor_id=legal_actor
    AND gridex_ediel_readiness.new_business_role_v1(t.role_code)=item.role AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())) THEN missing:=missing||'production_role_missing'::text; END IF;
  -- Med ombud krävs avtal, Svenska kraftnäts godkännande och fullmakt för just den här rollen.
  IF agents>1 OR (agents=1 AND (nullif(btrim(relation.edi_agreement_reference),'') IS NULL
    OR (relation.edi_agreement_signed_on<=(now() AT TIME ZONE 'Europe/Stockholm')::date) IS NOT TRUE OR (relation.svk_approved_on<=(now() AT TIME ZONE 'Europe/Stockholm')::date) IS NOT TRUE
    OR NOT isfinite(relation.edi_agreement_signed_on) OR NOT isfinite(relation.svk_approved_on)
    OR NOT EXISTS(SELECT FROM unnest(relation.mandate_roles) m(role) WHERE gridex_ediel_readiness.new_business_role_v1(m.role)=item.role))) THEN
   missing:=missing||'transport_agent_agreement_missing'::text;
  END IF;

  -- Bolaget är i drift men godkändes bara för energitjänst. Elhandlaren väntar på ett nytt godkännande.
  IF item.role='supplier' AND EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live')
    AND NOT gridex_ediel_readiness.supplier_requirements_approved_v1(p_company_id) THEN missing:=missing||'supplier_requirements_not_approved'::text; END IF;

  -- Koder som bolaget får sända, som rollen får sända enligt regelutgåvan och som har en gällande profil.
  SELECT array_agg(DISTINCT c.message_code ORDER BY c.message_code) INTO codes FROM public.tenant_message_capabilities c
  WHERE c.company_id=p_company_id AND c.environment='production' AND c.message_family=item.family AND c.message_code<>'ERR' AND c.direction IN ('outbound','both') AND c.is_enabled
   AND c.valid_from<=now() AND (c.valid_to IS NULL OR c.valid_to>now())
   AND EXISTS(SELECT FROM (SELECT e.catalog FROM gridex_ediel_readiness.source_editions e ORDER BY e.recorded_at DESC,e.source_version LIMIT 1) edition CROSS JOIN LATERAL jsonb_array_elements(edition.catalog) p
    WHERE p->>'family'=item.family AND p->>'code'=c.message_code AND p->>'direction' IN ('outbound','both') AND p->'senderRoles' ?| CASE item.role WHEN 'supplier' THEN ARRAY['supplier'] ELSE ARRAY['esco','energy_service_company'] END
     AND (c.transaction_subtype='*' OR c.transaction_subtype=coalesce(p->>'subtype',''))
     AND EXISTS(SELECT FROM public.ediel_message_profiles mp JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id WHERE mp.message_code=c.message_code AND mp.is_enabled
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
   -- Vid gemensamt första PRODAT-intyg krävs ett faktiskt kvitto per roll.
   -- När ett sådant saknas tar verified_grid_owner_targets_v1 hand om förberedelsen.
   -- Ställ kravet oberoende av läsarens behörighet; endast intygaren får räkna kvittot.
   AND CASE WHEN item.family='PRODAT' AND item.role IN ('supplier','esco')
     AND NOT EXISTS(SELECT FROM public.ediel_production_state st
       WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))
     AND (SELECT count(DISTINCT joint.actor_role)=2 FROM gridex_ediel_readiness.production_attestations joint
       WHERE joint.company_id=p_company_id AND joint.message_family='PRODAT' AND joint.actor_role IN ('supplier','esco')
        AND joint.identity @> '{"approvalFormVersion":2}' AND joint.ended_at IS NULL AND joint.settled_at IS NULL)
    THEN approval_route.prepared IS TRUE AND decision->>'basis'='attested'
     AND r.is_production_route AND r.receiver_source='fixed_counterparty'
     AND r.application_reference=CASE item.role WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
     AND r.receiver_certificate_id IS NOT NULL AND r.tls_required AND r.certificate_required
     AND r.encryption_mode='smime' AND r.transport_security_mode='required_encrypted' AND NOT r.allow_unencrypted_production
     AND r.security_policy_status='approved'
     AND cr.environment_type='production' AND cr.grid_owner_id IS NOT NULL
     AND (registry.valid_from IS NULL OR registry.valid_from<=current_date)
     AND (registry.valid_to IS NULL OR registry.valid_to>=current_date)
     AND registry.registry_market='EL' AND r.receiver_ediel_id=registry.party_id AND registry.interchange_party_id=registry.party_id
     AND r.receiver_email=registry.communication_address AND r.smtp_to=r.receiver_email AND cr.target_email=r.receiver_email
     AND r.receiver_subaddress IS NOT DISTINCT FROM nullif(registry.subaddress,'')
     AND EXISTS(SELECT FROM gridex_registry_import.route_market_current bound
       JOIN gridex_registry_import.route_market_sources current_source
        ON current_source.route_id=bound.route_id AND current_source.source_sha256=bound.source_sha256
       JOIN gridex_registry_import.route_market_sources prior
        ON prior.route_id=current_source.route_id AND prior.actor_id=current_source.actor_id AND prior.market=current_source.market
         AND prior.wire_tuple=current_source.wire_tuple
       WHERE bound.route_id=registry.id AND current_source.actor_id=registry.actor_id AND current_source.market='EL'
        AND current_source.wire_tuple=gridex_registry_import.route_tuple_v1(registry)
        AND prior.source_sha256=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'sourceSha256'
        AND registry.id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'platform_actor_route_id'
        AND r.actor_setting_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'sender_settings_id'
        AND registry.actor_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'platform_market_actor_id'
        AND cr.grid_owner_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'owner'
        AND cr.route_scope::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'scope'
        AND r.message_code IS NOT DISTINCT FROM (coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'message_code'))
    ELSE true END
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

  result:=result||jsonb_build_array(CASE WHEN decision ? 'basis' THEN jsonb_build_object('basis',decision->'basis') ELSE '{}' END||jsonb_build_object('actorRole',item.role,'messageFamily',item.family,'actorTestApproved',decision->>'status' IS NOT DISTINCT FROM 'approved',
   'actorTestMessage',decision->>'message','evidenceReference',decision->>'evidenceReference','approvedAt',decision->>'approvedAt',
   'codes',to_jsonb(coalesce(codes,ARRAY[]::text[])),'routes',coalesce(routes,'[]'::jsonb),'missing',to_jsonb(missing),'ready',cardinality(missing)=0));
 END LOOP;
 -- Antalet visas och måste bekräftas. Fingeravtrycket är NULL när inget är stoppat.
 SELECT array_agg(o.id) INTO held FROM public.ediel_outbox o WHERE o.company_id=p_company_id AND coalesce(o.environment,'production')='production'
  AND o.status IN ('blocked','blocked_tenant_state') AND gridex_ediel_readiness.resume_disposition_v1(o)='queue' AND o.sent_at IS NULL;
 RETURN jsonb_build_object('companyId',p_company_id,'capabilities',result,'completionRequired',EXISTS(
      SELECT FROM public.ediel_production_state s
      WHERE s.company_id=p_company_id AND s.state='live' AND s.first_live_send_approved_at IS NOT NULL
        AND EXISTS(SELECT FROM gridex_ediel_readiness.sender_profiles_v1(p_company_id,result) p WHERE p.locked)
    ),'heldMessages',coalesce(cardinality(held),0),'heldDigest',gridex_ediel_readiness.held_digest_v1(held),
  'ownChanges',to_jsonb(gridex_ediel_readiness.pending_own_changes_v1(p_company_id)),'mayActivate',coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),false));
END $$;
