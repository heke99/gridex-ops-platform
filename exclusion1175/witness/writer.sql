CREATE OR REPLACE FUNCTION public.ediel_open_verified_grid_owner_route_v1(p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_candidate jsonb, p_certificate_id uuid, p_certificate_fingerprint text, p_projection jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
 v_live boolean:=p_actor_user_id IS NULL;
 v_registry uuid; v_actor uuid; v_owner uuid; v_setting uuid; v_profile uuid; v_channel uuid; v_mailbox_id uuid;
 v_receiver text:=p_candidate->>'receiver'; v_address text:=p_candidate->>'address'; v_sub text:=p_candidate->>'subaddress';
 v_sender text:=p_candidate->>'sender'; v_sender_sub text:=p_candidate->>'senderSubaddress'; v_mailbox text:=p_candidate->>'mailbox';
 v_family text:=p_candidate->>'family'; v_code text:=p_candidate->>'code';
 v_meter boolean:=v_family='UTILTS';
 v_scope text:=p_projection->>'scope'; v_ack text:=p_projection->>'ack'; v_app text:=p_projection->>'application';
 v_meta jsonb; v_source jsonb; v_previous jsonb; v_mapping uuid; v_version integer; v_related text; v_name text; v_owner_name text;
 v_split boolean:=p_candidate ?| ARRAY['siblingZ01','siblingDGI'];
 v_switch jsonb; v_locked integer;
 held constant jsonb:='{"status":"held"}';
BEGIN
 IF NOT v_live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 v_registry:=(p_candidate->>'registry')::uuid; v_actor:=(p_candidate->>'actor')::uuid;
 v_owner:=(p_candidate->>'owner')::uuid; v_setting:=(p_candidate->>'setting')::uuid; v_profile:=(p_candidate->>'prepared')::uuid;
 IF p_company_id IS NULL OR p_company_id::text IS DISTINCT FROM p_candidate->>'company' OR v_registry IS NULL
  OR NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':ediel.production.first_live_send.approve',0)) THEN RETURN held; END IF;
 -- En ny generisk PRODAT-väg får en uttrycklig Z03-profil först
 -- när just den koden ingår i leverantörens godkännande. Källans
 -- kod lämnas orörd. Z01 har en annan kvittens och får inte låna den.
 IF v_profile IS NULL AND v_family='PRODAT' AND p_candidate->>'role'='supplier'
  AND v_code IS NULL AND p_candidate->'codes' ? 'Z03' THEN v_code:='Z03'; END IF;
 IF v_family='PRODAT' AND v_code='Z03' AND (v_scope='supplier_switch' AND v_ack='contrl_and_aperak') IS NOT TRUE
 THEN RETURN held; END IF;

 IF v_family='PRODAT' AND (CASE p_candidate->>'role'
   WHEN 'esco' THEN v_scope='metering_access' AND v_app='23-DGI-PRODAT' AND v_ack='contrl_and_aperak'
     AND (v_code IS NULL OR v_code IN ('Z13','Z18'))
   WHEN 'supplier' THEN v_scope IN ('supplier_switch','customer_masterdata') AND v_app='23-DDQ-PRODAT'
   END) IS NOT TRUE THEN RETURN held; END IF;
 IF v_split AND (v_live AND v_family='PRODAT' AND p_candidate->>'role'='supplier'
   AND v_profile IS NULL AND p_candidate->>'code'='Z03' AND v_code='Z03'
   AND p_candidate->'codes' ?& ARRAY['Z01','Z03']
   AND jsonb_typeof(p_candidate->'siblingZ01')='object' AND jsonb_typeof(p_candidate->'siblingDGI')='object'
   AND p_candidate->'application'='null'::jsonb AND v_app='23-DDQ-PRODAT'
   AND p_candidate->'materialized'='false'::jsonb AND p_candidate->'version'='null'::jsonb) IS NOT TRUE
 THEN RETURN held; END IF;
 v_source:=gridex_registry_import.route_source_v1(v_registry);
 -- Lås även möjligheten att lägga till en ny spärr eller lokal dubblett
 -- mellan sista kontrollen och skrivningen, i registerimportens låsordning.
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
  public.platform_actor_import_issues IN SHARE MODE;
 IF (v_source->>'status'='source_qualified' AND v_source->>'market'='EL' AND v_source->>'sourceSha256'=p_candidate->>'source'
   AND v_source->'roles' ? 'grid_owner' AND v_source->>'legalEdielId'=v_receiver AND v_source->>'actorId'=v_actor::text
   AND (p_candidate->>'application' IS NULL OR v_app=p_candidate->>'application')
   AND v_ack IN ('default','contrl_only','contrl_and_aperak','none') AND CASE v_family
    WHEN 'PRODAT' THEN v_scope IN ('supplier_switch','metering_access','customer_masterdata')
     AND gridex_ediel_readiness.verified_grid_owner_applications_v1(p_candidate->>'role',v_family)
        ->coalesce(v_code,p_candidate#>>'{codes,0}') ? v_app
    WHEN 'UTILTS' THEN v_scope='meter_values' AND v_app IS NOT DISTINCT FROM p_candidate->>'application'
     AND coalesce(v_code,'E73')='E73' AND p_candidate->'codes' ? 'E73' END)
   IS NOT TRUE THEN RETURN held; END IF;

 PERFORM 1 FROM public.ediel_production_state WHERE company_id=p_company_id FOR UPDATE;
 PERFORM 1 FROM public.ediel_actor_settings WHERE company_id=p_company_id AND id=v_setting FOR SHARE;
 PERFORM 1 FROM gridex_ediel_readiness.production_attestations WHERE company_id=p_company_id AND ended_at IS NULL FOR SHARE;
 SELECT g.name INTO v_owner_name FROM public.grid_owners g WHERE g.id=v_owner AND (g.company_id=p_company_id OR g.company_id IS NULL) FOR SHARE;
 IF v_meter THEN
  -- A recipient certificate is a conflicting request for this family.
  IF lower(btrim(p_projection#>>'{smtp,from}')) IS DISTINCT FROM v_mailbox
    OR p_certificate_id IS NOT NULL OR p_certificate_fingerprint IS NOT NULL
    OR p_candidate->'receiverScopes' IS DISTINCT FROM '{}'::jsonb THEN RETURN held; END IF;
 ELSE
  PERFORM 1 FROM public.ediel_certificates c WHERE c.id=p_certificate_id
   AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',v_receiver))
   AND gridex_certificate_trust.certificate_fingerprint_v1(c)=lower(replace(p_certificate_fingerprint,':',''))
   AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
   AND (NOT v_split OR (
    c.owner_ediel_id=v_receiver
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.owner_subaddress,c.metadata->>'owner_subaddress',c.metadata->>'ownerSubaddress']) sub
      WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(v_sub))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.message_family,c.metadata->>'messageFamily',c.metadata->>'message_family']) fam
      WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.message_type,c.metadata->>'messageType',c.metadata->>'message_type']) typ
      WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT','Z03'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.metadata->>'businessCode',c.metadata->>'business_code']) restrict_code
      WHERE nullif(btrim(restrict_code),'') IS NOT NULL AND upper(btrim(restrict_code)) NOT IN ('*','Z03'))
   ))
   FOR SHARE;
  IF NOT FOUND THEN RETURN held; END IF;

  IF p_candidate->'receiverScopes'->>p_certificate_id::text IS NULL THEN RETURN held; END IF;
 END IF;

 IF v_family='PRODAT' THEN
  PERFORM 1 FROM public.ediel_route_profiles p
   JOIN public.ediel_actor_settings st ON st.company_id=p.company_id AND st.id=p.actor_setting_id
   JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
   JOIN public.company_market_party_routes m ON m.company_id=p.company_id AND m.route_profile_id=p.id
   JOIN public.ediel_certificates c ON c.id=p.receiver_certificate_id
   WHERE p.company_id=p_company_id AND p.environment='production' AND p.message_family='PRODAT'
    AND p.metadata->>'platform_actor_route_id'=v_registry::text AND (p.actor_setting_id<>v_setting OR v_split)
    AND (NOT v_split OR (
     m.communication_route_id=cr.id AND m.platform_actor_route_id=v_registry AND m.market_party_id=v_actor AND m.active
     AND jsonb_build_object('profile',p.id,'channel',cr.id,'mapping',m.id,'version',p.route_version)
       =CASE WHEN st.id=v_setting THEN p_candidate->'siblingZ01' ELSE p_candidate->'siblingDGI' END
    ))
   ORDER BY p.id FOR SHARE OF p,st,cr,m,c;
  GET DIAGNOSTICS v_locked=ROW_COUNT;
  IF v_split AND v_locked<>2 THEN RETURN held; END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,v_registry) x
   WHERE x=p_candidate) THEN RETURN held; END IF;

 SELECT m.id INTO STRICT v_mailbox_id FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
   AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))
   FOR SHARE;
 v_name:=coalesce(v_owner_name,v_receiver)||' '||v_family;
 v_meta:=jsonb_build_object('platform_actor_route_id',v_registry,'platform_market_actor_id',v_actor,'sender_settings_id',v_setting,
   'materialized_from','platform_actor_routes','environment','production','message_code',v_code,'sourceSha256',v_source->>'sourceSha256',
   'blank_subaddress_requires_review',false,'receiver_subaddress_status',CASE WHEN v_sub IS NULL THEN 'not_required_confirmed' ELSE 'known' END);
 IF v_split THEN
  v_meta:=v_meta||jsonb_build_object('siblingZ01',p_candidate->'siblingZ01','siblingDGI',p_candidate->'siblingDGI');
 END IF;
 IF NOT v_live OR p_candidate->>'prepared' IS NOT NULL THEN
  v_meta:=v_meta||jsonb_build_object('senderProof',p_candidate->'senderProof','attestation',p_candidate->'attestation',
    'receiverFingerprint',lower(replace(p_certificate_fingerprint,':','')),'owner',v_owner,'scope',v_scope,
    'receiverScope',p_candidate->'receiverScopes'->p_certificate_id::text);
 END IF;
 IF v_profile IS NULL THEN
  INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,grid_owner_id,target_system,endpoint,
    target_email,auth_config,supported_payload_version,environment_type,market_party_role,counterparty_ediel_id,route_group,supported_message_families,supported_message_codes)
   VALUES(p_company_id,v_name,true,v_scope,'ediel_partner',v_owner,'production_ediel',v_address,v_address,v_meta,v_family,
    'production','grid_owner',v_receiver,'grid_owner',jsonb_build_array(v_family),CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END)
   RETURNING id INTO v_channel;

  -- Samma standardvärde som id-kolumnen. Bind även id:t före INSERT.
  v_profile:=gen_random_uuid();
  IF v_split THEN
   INSERT INTO gridex_ediel_readiness.split_profile_write_v1(operation,profile,expected)
    VALUES(pg_current_xact_id(),v_profile,jsonb_build_object(
     'company_id',p_company_id,'actor_setting_id',v_setting,'communication_route_id',v_channel,
     'environment','production','environment_type','production','route_type','email','message_family',v_family,
     'message_code',v_code,'application_reference',v_app,'ack_mode',v_ack,'ack_policy',v_ack,'default_test_flag',0,
     'sender_ediel_id',v_sender,'own_ediel_id',v_sender,'sender_sub_address',v_sender_sub,'sender_subaddress',v_sender_sub,
     'own_subaddress',v_sender_sub,'receiver_ediel_id',v_receiver,'counterparty_ediel_id',v_receiver,
     'receiver_sub_address',v_sub,'receiver_subaddress',v_sub,'counterparty_subaddress',v_sub,'receiver_source','fixed_counterparty',
     'receiver_email',v_address,'smtp_to',v_address,'mailbox_id',NULL,'mailbox',v_mailbox,'encryption_mode','smime',
     'transport_type','smtp','transport_security_mode','required_encrypted','tls_required',true,'certificate_required',true,
     'receiver_certificate_id',p_certificate_id,'security_policy_status','approved','is_active',true,'is_enabled',true,
     'is_test_route',false,'is_production_route',NULL,'production_mode','live','is_production_ready',true,'metadata',v_meta));
  END IF;
  INSERT INTO public.ediel_route_profiles(id,company_id,actor_setting_id,communication_route_id,environment,environment_type,route_name,route_type,
   ack_mode,ack_policy,default_test_flag,sender_ediel_id,own_ediel_id,sender_sub_address,sender_subaddress,own_subaddress,receiver_ediel_id,counterparty_ediel_id,
   receiver_sub_address,receiver_subaddress,counterparty_subaddress,receiver_name,receiver_source,receiver_email,smtp_to,application_reference,message_family,message_code,
   mailbox_id,mailbox,encryption_mode,transport_type,transport_security_mode,tls_required,certificate_required,receiver_certificate_id,security_policy_status,is_active,is_enabled,
   is_test_route,is_production_route,production_mode,is_production_ready,metadata)
  VALUES(v_profile,p_company_id,v_setting,v_channel,'production','production',v_name,'email',v_ack,v_ack,0,v_sender,v_sender,v_sender_sub,v_sender_sub,v_sender_sub,
   v_receiver,v_receiver,v_sub,v_sub,v_sub,v_owner_name,'fixed_counterparty',v_address,v_address,v_app,v_family,v_code,
   CASE WHEN NOT v_live THEN v_mailbox_id END,v_mailbox,CASE WHEN v_meter THEN 'none' ELSE 'smime' END,'smtp',
   CASE WHEN v_meter THEN 'unencrypted' ELSE 'required_encrypted' END,true,NOT v_meter,p_certificate_id,
   'approved',true,true,false,CASE WHEN NOT v_live THEN true END,
   CASE WHEN v_live THEN 'live' ELSE 'shadow' END,v_live,CASE WHEN v_live THEN v_meta ELSE v_meta||'{"preparedForApproval":true}' END)
  RETURNING id,route_version INTO v_profile,v_version;
  IF v_split AND (v_profile IS NULL OR EXISTS(
   SELECT FROM gridex_ediel_readiness.split_profile_write_v1 w WHERE w.operation=pg_current_xact_id()
  )) THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;

  INSERT INTO public.company_market_party_routes(company_id,market_party_id,message_family,message_code,environment,platform_actor_route_id,
   communication_route_id,route_profile_id,active,metadata)
   VALUES(p_company_id,v_actor,v_family,v_code,'production',v_registry,v_channel,v_profile,true,v_meta) RETURNING id INTO v_mapping;
 ELSIF p_candidate->'materialized'='true' THEN
  -- Både TypeScript-koden och den äldre SQL-generatorn skapade aktiva
  -- profiler med production_mode='disabled'. Manuell avstängning använder
  -- is_enabled eller is_active. Bevara alla id:n och kundens egna uppgifter.
  SELECT r.id,m.id INTO v_channel,v_mapping FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.route_type='ediel_partner' AND r.route_scope=v_scope AND r.target_system='production_ediel'
    AND r.target_email=v_address AND r.endpoint=v_address AND r.counterparty_ediel_id=v_receiver
    AND r.auth_config->>'platform_actor_route_id'=v_registry::text AND r.auth_config->>'platform_market_actor_id'=v_actor::text
    AND r.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND m.message_family=v_family AND m.environment='production' AND m.message_code IS NOT DISTINCT FROM v_code
    AND m.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.metadata->>'sender_settings_id'=v_setting::text AND m.metadata->>'target_email'=v_address FOR SHARE;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode=CASE WHEN v_live THEN 'live' ELSE 'shadow' END,is_production_ready=v_live,
    is_test_route=CASE WHEN v_live THEN p.is_test_route ELSE false END,is_production_route=CASE WHEN v_live THEN p.is_production_route ELSE true END,
    receiver_source=CASE WHEN v_live THEN p.receiver_source ELSE 'fixed_counterparty' END,
    mailbox_id=CASE WHEN v_live THEN p.mailbox_id ELSE v_mailbox_id END,
    mailbox=CASE WHEN v_live AND NOT v_meter THEN p.mailbox ELSE v_mailbox END,
    receiver_certificate_id=p_certificate_id,certificate_required=NOT v_meter,security_policy_status='approved',
    smtp_to=v_address,receiver_email=v_address,transport_security_mode=CASE WHEN v_meter THEN 'unencrypted' ELSE 'required_encrypted' END,
    actor_setting_id=v_setting,ack_mode=v_ack,ack_policy=v_ack,metadata=p.metadata||jsonb_build_object('sourceSha256',v_source->>'sourceSha256',
      'production_readiness_blockers','[]'::jsonb)
     ||CASE WHEN v_meter THEN '{}'::jsonb ELSE jsonb_build_object(
       'receiver_certificate_status','approved','receiver_certificate_problem',NULL,'receiver_certificate_id',p_certificate_id,
       'receiver_certificate_fingerprint',p_certificate_fingerprint) END
     ||CASE WHEN v_live THEN '{}'::jsonb ELSE jsonb_build_object('preparedForApproval',true,'verifiedGridOwnerProof',v_meta) END
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version::text=p_candidate->>'version'
    AND p.metadata->>'platform_actor_route_id'=v_registry::text AND p.metadata->>'platform_market_actor_id'=v_actor::text
    AND p.metadata->>'sender_settings_id'=v_setting::text AND (p.actor_setting_id IS NULL OR p.actor_setting_id=v_setting)
    AND p.environment='production' AND coalesce(p.environment_type::text,'production')='production' AND p.is_active AND p.is_enabled
    AND p.is_test_route IS NOT TRUE AND p.is_production_route IS NOT FALSE AND p.production_mode='disabled' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND coalesce(p.business_code,v_code) IS NOT DISTINCT FROM v_code AND p.default_test_flag=0 AND p.message_standard='edifact'
    AND p.sender_ediel_id=v_sender AND p.own_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub
    AND p.sender_sub_address IS NOT DISTINCT FROM v_sender_sub AND (p.mailbox_id IS NULL OR p.mailbox_id=v_mailbox_id)
    AND coalesce(lower(btrim(p.mailbox)),v_mailbox)=v_mailbox AND p.transport_profile_id IS NULL AND p.certificate_id IS NULL
    AND p.receiver_ediel_id=v_receiver AND p.counterparty_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub
    AND p.receiver_sub_address IS NOT DISTINCT FROM v_sub AND (p.receiver_certificate_id IS NULL OR p.receiver_certificate_id=p_certificate_id)
    AND coalesce(p.receiver_email,v_address)=v_address AND coalesce(p.smtp_to,v_address)=v_address
    AND p.ack_mode IN ('contrl_and_aperak',v_ack) AND p.tls_required AND p.transport_type='smtp'
    AND NOT p.allow_unencrypted_production AND coalesce(p.signing_mode,'none')='none'
    AND CASE WHEN v_meter THEN p.encryption_mode='none' AND p.transport_security_mode='unencrypted'
       AND p.certificate_required IS FALSE AND p.receiver_certificate_id IS NULL AND p.security_policy_status IN ('not_checked','approved')
       AND coalesce(p.metadata->>'actor_setting_id',v_setting::text)=v_setting::text
       AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
     ELSE p.encryption_mode='smime' AND coalesce(p.transport_security_mode,'required_encrypted') IN ('encrypted','required_encrypted') END
    AND (v_live OR p.receiver_source IS NULL OR p.receiver_source='fixed_counterparty')
    AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
   RETURNING route_version INTO v_version;
  IF NOT FOUND THEN RETURN held; END IF;
 ELSE
  -- Vår oförändrade förberedelse får öppnas först efter bolagets normala godkännande.
  -- En ny registerfil får förnya beviset om exakt samma väg fortfarande
  -- gäller. Bind den tidigare källan till samma aktör och hela överföringen.
  SELECT r.id,m.id,a.metadata->'preparation',(a.metadata->>'preparedVersion')::integer INTO v_channel,v_mapping,v_previous,v_version
   FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   JOIN public.audit_logs a ON a.company_id=p_company_id AND a.entity_type='ediel_route_profile'
    AND a.entity_id=v_profile::text AND a.action='verified_grid_owner_route_prepared'
    AND a.metadata->>'communicationRouteId'=r.id::text AND a.metadata->>'mappingId'=m.id::text
    AND a.metadata->>'preparedVersion'=p_candidate->>'version'
    AND a.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(r.auth_config,m.metadata)::text,'UTF8')),'hex')
   JOIN gridex_registry_import.route_market_sources prior ON prior.route_id=v_registry AND prior.actor_id=v_actor
    AND prior.market='EL' AND prior.source_sha256=a.metadata#>>'{preparation,sourceSha256}' AND prior.wire_tuple=v_source->'wire'
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.target_email=v_address AND r.endpoint=v_address AND r.route_scope=v_scope
    AND (a.metadata->'preparation')-ARRAY['sourceSha256','attestation']=v_meta-ARRAY['sourceSha256','attestation']
    AND ((v_live AND a.metadata#>>'{preparation,attestation}'=v_meta->>'attestation') OR EXISTS(
     SELECT FROM gridex_ediel_readiness.production_attestations prev
     JOIN gridex_ediel_readiness.production_attestations fresh ON fresh.company_id=prev.company_id
      AND fresh.message_family=prev.message_family AND fresh.actor_role=prev.actor_role AND fresh.ended_at IS NULL
      AND fresh.identity @> '{"approvalFormVersion":2}' AND fresh.identity->>'legalEdielId'=v_sender
      AND 'intyg:'||fresh.id::text=v_meta->>'attestation' AND gridex_ediel_readiness.actor_is_super_admin_v1(fresh.attested_by)
      AND (v_live OR (fresh.attested_by=p_actor_user_id AND fresh.settled_at IS NULL))
     WHERE prev.company_id=p_company_id AND 'intyg:'||prev.id::text=a.metadata#>>'{preparation,attestation}'
      AND prev.attested_by=a.actor_user_id AND prev.ended_at IS NOT NULL AND prev.settled_at IS NULL
      AND prev.actor_role=p_candidate->>'role' AND prev.message_family=v_family
      AND prev.identity @> '{"approvalFormVersion":2}' AND prev.identity->>'legalEdielId'=v_sender))

    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND r.route_type='ediel_partner' AND r.target_system='production_ediel' AND r.counterparty_ediel_id=v_receiver
    AND r.market_party_role='grid_owner' AND r.route_group='grid_owner' AND r.supported_payload_version=v_family
    AND r.supported_message_families=jsonb_build_array(v_family) AND r.supported_message_codes=CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END
    AND m.message_family=v_family AND m.message_code IS NOT DISTINCT FROM v_code AND m.environment='production'
   FOR UPDATE OF r,m;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode=CASE WHEN v_live THEN 'live' ELSE 'shadow' END,is_production_ready=v_live,
    metadata=CASE WHEN p.metadata ? 'verifiedGridOwnerProof' THEN
      CASE WHEN v_live THEN (p.metadata-'verifiedGridOwnerProof'-'preparedForApproval')||jsonb_build_object('sourceSha256',v_meta->'sourceSha256')
       ELSE jsonb_set(p.metadata,'{verifiedGridOwnerProof}',v_meta) END
     WHEN v_live THEN v_meta ELSE v_meta||'{"preparedForApproval":true}' END
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version=v_version
    AND p.actor_setting_id=v_setting AND p.environment='production' AND p.is_active AND p.is_enabled
    AND NOT p.is_test_route AND p.is_production_route AND p.production_mode='shadow' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND p.sender_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub AND p.mailbox=v_mailbox AND p.mailbox_id=v_mailbox_id
    AND p.receiver_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub
    AND p.receiver_certificate_id IS NOT DISTINCT FROM p_certificate_id AND p.certificate_id IS NULL
    AND p.receiver_email=v_address AND p.smtp_to=v_address AND p.ack_mode=v_ack AND p.tls_required AND NOT p.allow_unencrypted_production
    AND coalesce(p.signing_mode,'none')='none' AND p.security_policy_status='approved'
    AND CASE WHEN v_meter THEN p.encryption_mode='none' AND p.transport_security_mode='unencrypted'
      AND p.certificate_required IS FALSE AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
     ELSE p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted' AND p.certificate_required END
    AND p.metadata->'preparedForApproval'='true' AND coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval')=v_previous
   RETURNING route_version INTO v_version;
  IF NOT FOUND THEN RETURN held; END IF;
  IF v_previous<>v_meta THEN
   UPDATE public.communication_routes SET auth_config=CASE WHEN auth_config=v_previous THEN v_meta ELSE auth_config||jsonb_build_object('sourceSha256',v_meta->'sourceSha256') END WHERE id=v_channel AND company_id=p_company_id;
   UPDATE public.company_market_party_routes SET metadata=CASE WHEN metadata=v_previous THEN v_meta ELSE metadata||jsonb_build_object('sourceSha256',v_meta->'sourceSha256') END WHERE id=v_mapping AND company_id=p_company_id;
  END IF;
 END IF;
 IF v_meter THEN
  IF gridex_ediel_readiness.verified_grid_owner_meter_v1(p_company_id,v_profile,v_registry,p_candidate) IS NOT TRUE
  THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;
 END IF;
 IF v_live AND gridex_ediel_readiness.open_verified_grid_owner_reply_v1(p_company_id,(p_candidate->>'approver')::uuid,
  v_registry,v_family,p_projection->'smtp') IS NOT TRUE THEN RAISE EXCEPTION 'verified_reply_route_held' USING ERRCODE='GX084'; END IF;
 IF gridex_registry_import.dispatch_source_v1(p_company_id,v_channel,v_profile,'production',v_family,v_app)->>'routeId' IS DISTINCT FROM v_registry::text
  OR (v_live AND NOT EXISTS(SELECT FROM public.ediel_production_state s
   WHERE s.company_id=p_company_id AND s.state='live' AND s.state_version::text=p_candidate->>'stateVersion' AND s.first_live_send_approved_at IS NOT NULL
    AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(p_company_id,'ediel.production.send') d WHERE d.allowed)))
 THEN RAISE EXCEPTION 'verified_route_state_changed'; END IF;
 IF NOT v_live THEN
  SELECT encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex') INTO STRICT v_related
  FROM public.communication_routes cr JOIN public.company_market_party_routes m ON m.communication_route_id=cr.id AND m.company_id=cr.company_id
  WHERE cr.id=v_channel AND cr.company_id=p_company_id AND m.id=v_mapping AND m.route_profile_id=v_profile FOR SHARE;
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
  VALUES(p_company_id,p_actor_user_id,'ediel_route_profile',v_profile,CASE WHEN v_live THEN 'verified_grid_owner_route_opened' ELSE 'verified_grid_owner_route_prepared' END,
    jsonb_build_object('platformActorRouteId',v_registry,'communicationRouteId',v_channel,'receiverCertificateId',p_certificate_id,'stateVersion',p_candidate->'stateVersion',
      'mappingId',v_mapping,'preparedVersion',v_version,'relatedEvidence',v_related,'preparation',CASE WHEN NOT v_live THEN v_meta END));
 -- A separate switch profile must pass the ordinary operational decision.
 -- A late failure must roll back the channel, mapping, profile and audit row together.
 IF v_split THEN
  v_switch:=public.ediel_verified_grid_owner_switch_v1(p_company_id,v_owner);
  IF (v_switch @> jsonb_build_object('companyId',p_company_id,'gridOwnerId',v_owner,'registryRouteId',v_registry,
      'routeProfileId',v_profile,'communicationRouteId',v_channel,'applicationReference',v_app,'ackMode',v_ack,
      'sourceSha256',v_source->>'sourceSha256','capabilityFingerprint',p_capability_fingerprint,
      'routeReadiness',jsonb_build_object('message_code','Z03','environment','production','send_ready',true,
        'company_market_party_route_id',v_mapping,'sender_settings_id',v_setting,'grid_owner_ediel_id',v_receiver,
        'platform_market_actor_id',v_actor,'ediel_route_profile_id',v_profile,'communication_route_id',v_channel))
   AND v_switch->>'capabilityFingerprint' IS NOT NULL AND v_switch->>'sourceSha256' IS NOT NULL) IS NOT TRUE
   THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;
 END IF;
 RETURN jsonb_build_object('status',CASE WHEN v_live THEN 'opened' ELSE 'prepared' END,'companyId',p_company_id,'routeProfileId',v_profile);
-- Återställ även huvudvägen när den nya kvittensen inte godkänns.
EXCEPTION WHEN SQLSTATE 'GX084' THEN RETURN held;
END $$;
