CREATE OR REPLACE FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_route_id uuid, p_check_profile uuid DEFAULT NULL::uuid) RETURNS SETOF jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
 company record; cap jsonb; options jsonb; identity_now jsonb; setting public.ediel_actor_settings%rowtype;
 responsible uuid; family text; role_key text; sender_sub text; v_mailbox text; identity_unb text; sender_proof jsonb; applications jsonb;
 live boolean:=p_actor_user_id IS NULL;
BEGIN
 IF NOT live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 FOR company IN
  SELECT c.id,c.production_ediel_id,c.production_mailbox,c.ediel_shared_transport_mode,s.first_live_send_approved_by,s.approved_by,s.state_version
  FROM public.companies c LEFT JOIN public.ediel_production_state s ON s.company_id=c.id
  WHERE (p_company_id IS NULL OR c.id=p_company_id)
   AND c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL
   AND CASE WHEN live THEN s.state='live' AND s.first_live_send_approved_at IS NOT NULL
     AND NOT EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND l.locked)
    ELSE coalesce(s.state,'disabled') IN ('disabled','blocked','configuring','prepared')
     AND EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations a
       WHERE a.company_id=c.id AND a.attested_by=p_actor_user_id AND a.ended_at IS NULL AND a.settled_at IS NULL
        AND a.identity @> '{"approvalFormVersion":2}') END
 LOOP
  responsible:=coalesce(p_actor_user_id,company.first_live_send_approved_by,company.approved_by);
  IF public.canonical_actor_is_platform_admin(responsible) IS NOT TRUE THEN CONTINUE; END IF;
  IF live AND NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(company.id,'ediel.production.send') d WHERE d.allowed) THEN CONTINUE; END IF;
  options:=public.ediel_production_activation_options_v1(responsible,company.id,p_capability_fingerprint);
  IF live AND options->'ownChanges' IS DISTINCT FROM '[]'::jsonb THEN CONTINUE; END IF;
  FOR cap IN SELECT value FROM jsonb_array_elements(options->'capabilities') LOOP
   family:=cap->>'messageFamily'; role_key:=cap->>'actorRole';
   IF cap->'actorTestApproved' IS DISTINCT FROM 'true'::jsonb OR family NOT IN ('PRODAT','UTILTS') THEN CONTINUE; END IF;
   -- En redan godkänd avsändare kan få sin första väg för en ny familj.
   -- Ett nytt giltigt intyg för just familjen är då enda grunden. I ett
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
    OR jsonb_array_length(identity_now->'unbEdielIds') IS DISTINCT FROM 1
    OR jsonb_array_length(identity_now->'edielAddresses') IS DISTINCT FROM 1 THEN CONTINUE; END IF;
   identity_unb:=identity_now#>>'{unbEdielIds,0}';
   sender_proof:=gridex_ediel_readiness.verified_grid_owner_sender_v1(company.id,role_key,company.production_ediel_id,split_part(identity_unb,':',1));
   IF sender_proof IS NULL THEN CONTINUE; END IF;
   v_mailbox:=identity_now#>>'{edielAddresses,0}';
   IF (v_mailbox ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$') IS NOT TRUE
    OR (family='UTILTS' AND (company.ediel_shared_transport_mode IS NULL OR company.ediel_shared_transport_mode NOT IN ('shared_platform_mailbox','company_specific_mailbox')
       OR (company.ediel_shared_transport_mode='company_specific_mailbox' AND NOT EXISTS(
         SELECT FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
           AND m.company_id=company.id AND lower(btrim(m.email_address))=v_mailbox))))
    OR (SELECT count(*) FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
      AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=company.id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox)))<>1
   THEN CONTINUE; END IF;
   BEGIN
    SELECT a.* INTO STRICT setting FROM public.ediel_actor_settings a WHERE a.company_id=company.id AND a.environment='production'
     AND a.is_active AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
     AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key;
   EXCEPTION WHEN no_data_found OR too_many_rows THEN CONTINUE;
   END;
   IF NOT EXISTS(SELECT FROM public.canonical_ediel_profile_identities i WHERE i.company_id=company.id
     AND i.environment='production' AND i.profile_id=setting.id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=role_key)
    OR gridex_ediel_readiness.new_business_role_v1(coalesce(setting.role,setting.actor_role)) IS DISTINCT FROM role_key
    OR setting.actor_ediel_id IS DISTINCT FROM company.production_ediel_id OR coalesce(setting.ediel_id,setting.actor_ediel_id) IS DISTINCT FROM company.production_ediel_id
    OR (live AND setting.production_send_lock_enabled AND setting.first_production_send_approved IS NOT TRUE)
    OR coalesce(lower(nullif(btrim(setting.mailbox),'')),v_mailbox)<>v_mailbox
    OR (role_key='supplier' AND coalesce(lower(nullif(btrim(company.production_mailbox),'')),v_mailbox)<>v_mailbox)
   THEN CONTINUE; END IF;
   sender_sub:=CASE WHEN family='PRODAT' THEN nullif(split_part(identity_unb,':',2),'') END;

   applications:=gridex_ediel_readiness.verified_grid_owner_applications_v1(role_key,family);
   RETURN QUERY
   WITH eligible AS (
    SELECT r.*,gridex_registry_import.route_tuple_v1(r) AS wire,count(*) OVER (PARTITION BY r.actor_id,r.message_family) AS matches
    FROM public.platform_actor_routes r
    WHERE r.environment='production' AND r.message_family=family AND r.registry_market='EL' AND r.is_verified AND r.status='active'
     AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
     AND (r.application_reference IS NULL OR EXISTS(
      SELECT FROM jsonb_array_elements_text(cap->'codes') z(code) WHERE applications->z.code ? r.application_reference))
   )
   SELECT jsonb_build_object('company',company.id,'owner',g.id,'registry',r.id,'actor',r.actor_id,'sender',company.production_ediel_id,
     'senderProof',sender_proof,'attestation',CASE WHEN cap->>'basis'='attested' THEN cap->>'evidenceReference' END,
     'approver',responsible,'live',live,'stateVersion',company.state_version,'mailbox',v_mailbox,'setting',setting.id,'role',role_key,'family',family,
     'unb',identity_unb,'senderSubaddress',sender_sub,'receiver',r.interchange_party_id,'address',r.communication_address,'subaddress',nullif(r.subaddress,''),
     'application',r.application_reference,'code',CASE WHEN peer.z_profile IS NOT NULL THEN 'Z03' ELSE coalesce(nullif(r.metadata->>'message_code',''),own.message_code) END,'codes',cap->'codes',
     -- Kontrollera att villkoren på just det mottagarcertifikat som valdes
     -- är oförändrade efter applikationens certifikatkontroll. Flera samtidiga
     -- certifikat är tillåtna. Inget certifikatmaterial lämnar databasen här.
     'receiverScopes',CASE WHEN family='UTILTS' THEN '{}'::jsonb ELSE (SELECT jsonb_object_agg(c.id::text,encode(sha256(convert_to(jsonb_build_array(
       c.owner_subaddress,c.message_type,c.message_family,c.encryption_status,c.metadata->'owner_subaddress',c.metadata->'ownerSubaddress',
       c.metadata->'messageType',c.metadata->'messageFamily',c.metadata->'businessCode',
       c.metadata->'message_type',c.metadata->'message_family',c.metadata->'business_code')::text,'UTF8')),'hex'))
       FROM public.ediel_certificates c WHERE c.environment='production' AND c.owner_ediel_id=r.party_id
        AND (c.company_id=company.id OR (c.company_id IS NULL AND c.scope='platform_shared'))
        AND c.usage='outbound_recipient' AND gridex_ediel_readiness.certificate_is_fetched_v1(c)) END,
     'materialized',own.id IS NOT NULL AND own.production_mode='disabled',
     'source',src.source_sha256,'prepared',own.id,'version',own.route_version)
     || CASE WHEN peer.z_profile IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
       'siblingZ01',jsonb_build_object('profile',peer.z_profile,'channel',peer.z_channel,'mapping',peer.z_mapping,'version',peer.z_version),
       'siblingDGI',jsonb_build_object('profile',peer.profile_id,'channel',peer.channel_id,'mapping',peer.mapping_id,'version',peer.route_version)) END
    FROM eligible r
    JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active' AND a.match_status='verified'
    JOIN public.actor_readiness_status v ON v.platform_market_actor_id=r.actor_id AND v.ediel_id=r.party_id
      AND translate(v.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
      AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,company.id,family)
    JOIN gridex_registry_import.route_market_current src ON src.route_id=r.id
    JOIN gridex_registry_import.route_market_sources evidence ON evidence.route_id=r.id AND evidence.source_sha256=src.source_sha256
      AND evidence.actor_id=r.actor_id AND evidence.market='EL' AND evidence.wire_tuple=r.wire
    -- En egen rad går före en plattformsrad. En avstängd egen rad är aldrig
    -- anledning att falla tillbaka på en annan. Andras egna rader syns inte.
    CROSS JOIN LATERAL (
     SELECT x.*,count(*) OVER (PARTITION BY x.company_id) AS n FROM public.grid_owners x
      WHERE x.environment='production' AND (x.company_id=company.id OR x.company_id IS NULL)
        AND (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)
      ORDER BY x.company_id NULLS LAST,x.id LIMIT 1
    ) g

    LEFT JOIN LATERAL (
     -- Endast för nytt Z03 efter driftstart. Båda syskon måste först
     -- uppfylla samtliga befintliga bevis för en annan roll.
     WITH qualified AS MATERIALIZED (
     SELECT p.id AS profile_id,cr.id AS channel_id,m.id AS mapping_id,p.route_version,
       st.id=setting.id AS same_setting,
       (live AND p_check_profile IS NULL AND role_key='supplier' AND cap->'ready'='true'::jsonb
        AND cap->'codes' ? 'Z03' AND cap->'codes' ? 'Z01'
        AND applications->'Z03' ? '23-DDQ-PRODAT'
        AND p.production_mode='live' AND p.is_production_ready AND p.route_version>0
        AND p.environment_type='production' AND p.is_production_route IS NOT FALSE
        AND p.message_code IS DISTINCT FROM 'Z18'
        AND p.sender_subaddress IS NOT DISTINCT FROM sender_sub
        AND p.sender_sub_address IS NOT DISTINCT FROM p.sender_subaddress
        AND p.own_subaddress IS NOT DISTINCT FROM p.sender_subaddress
        AND p.counterparty_subaddress IS NOT DISTINCT FROM p.receiver_subaddress
        AND (p.receiver_message_subaddress IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)
        AND (NOT p.subaddress_required OR p.receiver_subaddress IS NOT NULL)
        AND p.mailbox=v_mailbox AND (p.mailbox_id IS NULL OR EXISTS(
         SELECT FROM public.ediel_mailboxes mb WHERE mb.id=p.mailbox_id AND mb.is_active AND mb.environment='production'
          AND lower(btrim(mb.email_address))=v_mailbox AND (mb.company_id=company.id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))))
        AND (st.production_send_lock_enabled IS FALSE OR st.first_production_send_approved IS TRUE)
        AND company.state_version>0 AND NOT p.metadata ? 'verifiedGridOwnerProof'
        AND NOT p.metadata ? 'preparedForApproval'
        AND (NOT EXISTS(SELECT FROM unnest(ARRAY[p.metadata,cr.auth_config,m.metadata]) d
           WHERE d->>'platform_market_actor_id' IS DISTINCT FROM r.actor_id::text
            OR d->>'platform_actor_route_id' IS DISTINCT FROM r.id::text
            OR d->>'sender_settings_id' IS DISTINCT FROM st.id::text
            OR d->>'sourceSha256' IS DISTINCT FROM src.source_sha256)
         -- En tidigare materialiserad Z01 har beviset i historiken efter
         -- övergången till drift. Det måste vara precis föregående version
         -- med både förberedelsekvitto och oförändrad kanal och mappning.
         OR (st.id=setting.id AND p.message_code='Z01'
          AND cr.auth_config->>'platform_actor_route_id'=r.id::text
          AND cr.auth_config->>'platform_market_actor_id'=r.actor_id::text
          AND m.metadata->>'platform_actor_route_id'=r.id::text
          AND m.metadata->>'sender_settings_id'=st.id::text
          AND m.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
          AND EXISTS(SELECT FROM public.ediel_route_history h
           JOIN public.audit_logs al ON al.company_id=h.company_id AND al.entity_type='ediel_route_profile'
            AND al.entity_id=h.route_profile_id::text AND al.action='verified_grid_owner_route_prepared'
            AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
            AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
            AND al.metadata->>'preparedVersion'=h.route_version::text
            AND al.metadata->'preparation'=h.snapshot#>'{metadata,verifiedGridOwnerProof}'
            AND al.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex')
           WHERE h.company_id=p.company_id AND h.route_profile_id=p.id AND h.route_version=p.route_version-1
            AND h.snapshot->>'production_mode'='shadow' AND h.snapshot#>'{metadata,preparedForApproval}'='true'::jsonb
            AND h.snapshot->>'communication_route_id'=cr.id::text AND h.snapshot->>'actor_setting_id'=st.id::text
            AND h.snapshot->>'message_code'='Z01' AND h.snapshot->>'application_reference'='23-DDQ-PRODAT'
            AND h.snapshot->>'receiver_certificate_id'=p.receiver_certificate_id::text
            AND al.metadata->'preparation' @> jsonb_build_object('platform_market_actor_id',r.actor_id,
             'platform_actor_route_id',r.id,'sender_settings_id',st.id,'sourceSha256',src.source_sha256,
             'environment','production','message_code','Z01','owner',g.id,'scope','customer_masterdata')
            AND p.metadata=((h.snapshot->'metadata')-'verifiedGridOwnerProof'-'preparedForApproval')||jsonb_build_object('sourceSha256',src.source_sha256))))
        AND EXISTS(SELECT FROM public.ediel_certificates cert
         WHERE cert.id=p.receiver_certificate_id AND cert.owner_ediel_id=r.party_id
          AND gridex_certificate_trust.certificate_fingerprint_v1(cert) ~ '^[0-9a-f]{64}$'
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.owner_subaddress,cert.metadata->>'owner_subaddress',cert.metadata->>'ownerSubaddress']) sub
           WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(p.receiver_subaddress))
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_family,cert.metadata->>'messageFamily',cert.metadata->>'message_family']) fam
           WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_type,cert.metadata->>'messageType',cert.metadata->>'message_type']) typ
           WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT',coalesce(p.message_code,'Z13')))
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.metadata->>'businessCode',cert.metadata->>'business_code']) restrict_code
           WHERE nullif(btrim(restrict_code),'') IS NOT NULL AND upper(btrim(restrict_code)) NOT IN ('*',coalesce(p.message_code,'Z13'))))
        AND NOT EXISTS(SELECT FROM unnest(ARRAY[cr.auth_config,m.metadata,p.metadata]) d
         WHERE d ? 'quarantineReason' OR coalesce(d->>'target_email',r.communication_address)<>r.communication_address)
        AND EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=p.company_id AND al.entity_type='ediel_route_profile'
         AND al.entity_id=p.id::text AND al.action='verified_grid_owner_route_opened'
         AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
         AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
         AND al.metadata->>'preparedVersion'=p.route_version::text)
        AND CASE WHEN st.id=setting.id THEN cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))
         ELSE EXISTS(SELECT FROM jsonb_array_elements(options->'capabilities') dgi
           WHERE dgi->>'actorRole'='esco' AND dgi->>'messageFamily'='PRODAT'
            AND dgi->'ready'='true'::jsonb AND dgi->'actorTestApproved'='true'::jsonb AND dgi->'codes' ? 'Z13'
            AND dgi->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))) END) AS switch_ok
     FROM public.ediel_route_profiles p
     JOIN public.ediel_actor_settings st ON st.company_id=p.company_id AND st.id=p.actor_setting_id
      AND (st.id<>setting.id OR (live AND p_check_profile IS NULL AND role_key='supplier'
       AND p.message_code='Z01'))
      AND st.environment='production' AND st.is_active
      AND st.actor_ediel_id=company.production_ediel_id AND st.ediel_id=st.actor_ediel_id
      AND (st.valid_from IS NULL OR st.valid_from<=current_date) AND (st.valid_to IS NULL OR st.valid_to>=current_date)
      AND st.application_reference=p.application_reference AND st.default_application_reference=p.application_reference
      AND gridex_ediel_readiness.new_business_role_v1(coalesce(st.role,st.actor_role))=gridex_ediel_readiness.new_business_role_v1(st.actor_role)
     JOIN public.canonical_ediel_profile_identities i ON i.company_id=st.company_id AND i.profile_id=st.id AND i.environment='production'
      AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=gridex_ediel_readiness.new_business_role_v1(st.actor_role)
     JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
      AND cr.environment_type='production' AND cr.is_active AND cr.route_type='ediel_partner' AND cr.grid_owner_id=g.id
      AND cr.counterparty_ediel_id=r.party_id AND cr.target_email=r.communication_address AND cr.endpoint=cr.target_email
      AND cr.target_system='production_ediel' AND cr.market_party_role='grid_owner' AND cr.route_group='grid_owner'
      AND cr.supported_payload_version='PRODAT' AND cr.supported_message_families='["PRODAT"]'::jsonb
      AND cr.supported_message_codes=CASE WHEN p.message_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p.message_code) END
      AND cr.auth_config->>'platform_actor_route_id'=r.id::text AND cr.auth_config->>'platform_market_actor_id'=r.actor_id::text
      AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
     JOIN public.company_market_party_routes m ON m.company_id=p.company_id AND m.route_profile_id=p.id AND m.communication_route_id=cr.id
      AND m.environment='production' AND m.message_family='PRODAT' AND m.active AND m.market_party_id=r.actor_id AND m.platform_actor_route_id=r.id
      AND m.message_code IS NOT DISTINCT FROM p.message_code AND m.metadata->>'sender_settings_id'=st.id::text
     WHERE family='PRODAT' AND r.application_reference IS NULL AND nullif(r.metadata->>'message_code','') IS NULL
      AND p.company_id=company.id AND p.environment='production' AND p.message_family='PRODAT'
      AND p.sender_ediel_id=company.production_ediel_id AND p.own_ediel_id=p.sender_ediel_id
      AND p.receiver_ediel_id=r.party_id AND p.counterparty_ediel_id=r.party_id
      AND p.receiver_subaddress IS NOT DISTINCT FROM nullif(r.subaddress,'') AND p.receiver_sub_address IS NOT DISTINCT FROM p.receiver_subaddress
      AND p.receiver_source='fixed_counterparty' AND p.receiver_email=r.communication_address AND p.smtp_to=p.receiver_email
      AND p.metadata->>'platform_actor_route_id'=r.id::text AND p.metadata->>'platform_market_actor_id'=r.actor_id::text
      AND p.metadata->>'sender_settings_id'=st.id::text AND coalesce(p.metadata->>'actor_setting_id',st.id::text)=st.id::text
      AND p.metadata->>'sourceSha256'=src.source_sha256 AND NOT p.metadata ? 'quarantineReason'
      AND NOT EXISTS(SELECT FROM unnest(ARRAY[cr.auth_config,m.metadata,p.metadata]) d
       WHERE coalesce(d->>'actor_setting_id',st.id::text)<>st.id::text
        OR coalesce(d->>'sender_settings_id',st.id::text)<>st.id::text
        OR coalesce(d->>'platform_actor_route_id',r.id::text)<>r.id::text
        OR coalesce(d->>'platform_market_actor_id',r.actor_id::text)<>r.actor_id::text
        OR coalesce(d->>'sourceSha256',src.source_sha256)<>src.source_sha256
        OR coalesce(d->>'application_reference',p.application_reference)<>p.application_reference
        OR coalesce(d->>'applicationReference',p.application_reference)<>p.application_reference
        OR (nullif(d->>'message_code','') IS NOT NULL AND d->>'message_code' IS DISTINCT FROM p.message_code))
      AND p.is_active AND p.is_enabled AND NOT p.is_test_route AND p.default_test_flag=0
      AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
      AND coalesce(p.business_code,p.message_code) IS NOT DISTINCT FROM p.message_code
      AND p.ack_policy=p.ack_mode AND p.message_standard='edifact' AND p.payload_format='edifact'
      AND (p.direction IS NULL OR p.direction IN ('outbound','both'))
      AND ((p.production_mode='live' AND p.is_production_ready) OR
       (p.production_mode='shadow' AND NOT p.is_production_ready AND p.metadata->'preparedForApproval'='true'))
      AND p.tls_required AND p.transport_type='smtp' AND p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted'
      AND p.certificate_required AND NOT p.allow_unencrypted_production AND p.security_policy_status='approved'
      AND p.receiver_certificate_id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(company.id,'production',r.party_id))
      AND EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p.receiver_certificate_id AND gridex_ediel_readiness.certificate_is_fetched_v1(c))
      AND EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=company.id AND al.entity_type='ediel_route_profile'
       AND al.entity_id=p.id::text AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
       AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
       AND (al.action='verified_grid_owner_route_opened' AND p.production_mode='live' OR
        al.action='verified_grid_owner_route_prepared' AND al.metadata->>'preparedVersion'=p.route_version::text
         AND al.metadata->'preparation'=coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval')
         AND al.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex')))
      AND ((role_key='supplier' AND st.id=setting.id AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'
        AND p.application_reference='23-DDQ-PRODAT' AND p.message_code='Z01' AND cr.route_scope='customer_masterdata' AND p.ack_mode='contrl_only')
       OR (role_key='esco' AND st.id<>setting.id AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'
        AND p.application_reference='23-DDQ-PRODAT' AND (
         (p.message_code='Z03' AND cr.route_scope='supplier_switch' AND p.ack_mode='contrl_and_aperak') OR
         (p.message_code='Z01' AND cr.route_scope='customer_masterdata' AND p.ack_mode='contrl_only')))
       OR (role_key='supplier' AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='esco'
        AND p.application_reference='23-DGI-PRODAT' AND cr.route_scope='metering_access'
        AND (p.message_code IS NULL OR p.message_code IN ('Z13','Z18')) AND p.ack_mode='contrl_and_aperak'))
     )
     SELECT d.profile_id,d.channel_id,d.mapping_id,d.route_version,
       z.profile_id AS z_profile,z.channel_id AS z_channel,z.mapping_id AS z_mapping,z.route_version AS z_version
     FROM qualified d
     LEFT JOIN qualified z ON z.same_setting AND z.switch_ok AND d.switch_ok
      AND (SELECT count(*) FROM qualified)=2
      AND (SELECT count(DISTINCT distinct_id) FROM unnest(ARRAY[
       d.profile_id,d.channel_id,d.mapping_id,z.profile_id,z.channel_id,z.mapping_id]) distinct_id)=6
      AND EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(company.id,g.id) sw
       WHERE sw.registry_route_id=r.id AND sw.platform_actor_id=r.actor_id)
     WHERE NOT d.same_setting
    ) peer ON true
    LEFT JOIN public.ediel_route_profiles own ON own.company_id=company.id AND own.environment='production' AND own.id IS DISTINCT FROM peer.profile_id
     AND own.id IS DISTINCT FROM peer.z_profile
     AND own.message_family=family AND own.metadata->>'platform_actor_route_id'=r.id::text
    WHERE (p_route_id IS NULL OR r.id=p_route_id) AND r.matches=1 AND r.auto_send_allowed
     AND (peer.z_profile IS NULL OR (
      own.id IS NULL AND p_check_profile IS NULL AND live AND role_key='supplier' AND family='PRODAT'
      AND NOT EXISTS(SELECT FROM public.communication_routes other_switch WHERE other_switch.company_id=company.id
       AND other_switch.auth_config->>'platform_actor_route_id'=r.id::text AND other_switch.route_scope='supplier_switch')
      AND NOT EXISTS(SELECT FROM public.company_market_party_routes other_map WHERE other_map.company_id=company.id
       AND other_map.environment='production' AND other_map.message_family='PRODAT'
       AND (other_map.platform_actor_route_id=r.id OR other_map.route_profile_id IN (peer.profile_id,peer.z_profile)
          OR other_map.communication_route_id IN (peer.channel_id,peer.z_channel))
       AND other_map.id NOT IN (peer.mapping_id,peer.z_mapping))))
     AND (family<>'PRODAT' OR (
       coalesce(nullif(setting.application_reference,''),CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END)
        =CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
       AND coalesce(nullif(setting.default_application_reference,''),CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END)
        =CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
       AND (NOT EXISTS(SELECT FROM public.ediel_actor_settings st WHERE st.company_id=company.id AND st.environment='production'
           AND st.id<>setting.id AND st.is_active AND gridex_ediel_readiness.new_business_role_v1(st.actor_role) IN ('supplier','esco')
           AND (st.valid_from IS NULL OR st.valid_from<=current_date) AND (st.valid_to IS NULL OR st.valid_to>=current_date))
         OR (setting.application_reference=CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
           AND setting.default_application_reference=setting.application_reference))
       AND (own.id IS NULL OR (
         (role_key<>'esco' OR own.production_mode='disabled' OR
           coalesce(own.metadata->'verifiedGridOwnerProof',own.metadata)->>'sourceSha256'=src.source_sha256)
         AND own.application_reference=CASE role_key WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
         AND coalesce(own.metadata->>'actor_setting_id',setting.id::text)=setting.id::text
         AND own.metadata->>'sender_settings_id'=setting.id::text))
       AND (role_key<>'esco' OR (
        CASE WHEN coalesce(nullif(r.metadata->>'message_code',''),own.message_code) IS NOT NULL
         THEN coalesce(nullif(r.metadata->>'message_code',''),own.message_code) IN ('Z13','Z18')
         ELSE cap->'codes' <@ '["Z13","Z18"]'::jsonb AND NOT EXISTS(
          SELECT FROM jsonb_array_elements_text(cap->'codes') z(code) WHERE (applications->z.code ? '23-DGI-PRODAT') IS NOT TRUE)
        END))
       AND (peer.profile_id IS NULL OR role_key='esco' OR own.message_code IN ('Z01','Z03')
        OR (own.id IS NULL AND cap->'codes' ? 'Z03'))))

     AND g.n=1 AND gridex_ediel_readiness.verified_grid_owner_binding_v1(company.id,r.id,g.id)
     AND r.interchange_party_id=r.party_id AND r.party_id ~ '^[0-9]{5}$' AND r.party_id NOT IN ('91100','91109',company.production_ediel_id,split_part(identity_unb,':',1))
     AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND lower(r.communication_address)<>v_mailbox
     AND CASE WHEN family='UTILTS' THEN nullif(r.subaddress,'') IS NULL
       AND applications ? 'E73' AND cap->'codes' ? 'E73'
       AND coalesce(nullif(r.metadata->>'message_code',''),'E73')='E73'
       AND (own.id IS NULL OR own.message_code IS NOT DISTINCT FROM nullif(r.metadata->>'message_code',''))
       AND coalesce(r.metadata->>'blank_subaddress_requires_review','false')='false'
       AND setting.actor_role IN ('supplier','electricity_supplier','energy_service_company')
       AND coalesce(setting.role,setting.actor_role) IN ('supplier','electricity_supplier','energy_service_company')
       AND (r.application_reference IS NOT NULL OR NOT EXISTS(
        SELECT FROM public.ediel_actor_settings other WHERE other.company_id=company.id
         AND other.environment='production' AND other.is_active AND other.id<>setting.id
         AND (other.valid_from IS NULL OR other.valid_from<=current_date) AND (other.valid_to IS NULL OR other.valid_to>=current_date)
         AND other.actor_role IN ('supplier','electricity_supplier','energy_service_company')))
       AND (r.application_reference IS NULL OR (gridex_registry_import.utilts_request_application_v1(r.application_reference)
        AND (split_part(r.application_reference,'-',2)='DDQ' OR r.application_reference='23-DGI-E66-T')))
      ELSE nullif(r.subaddress,'') IS NULL OR (r.subaddress=btrim(r.subaddress) AND nullif(btrim(r.subaddress),'') IS NOT NULL) END
     AND cap->'codes' ? coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}')
     AND applications ? coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}')
     AND (r.application_reference IS NULL OR
       applications->coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}') ? r.application_reference)
     AND (p_check_profile IS NULL OR (family='UTILTS' AND own.application_reference IS NULL) OR
       applications->coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}') ? own.application_reference)
     AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=r.actor_id AND i.identifier_type='EdielId'
       AND i.identifier_value=r.party_id AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date))
     AND ((own.id IS NULL AND p_check_profile IS NULL) OR ((live OR own.id=p_check_profile OR own.production_mode='disabled'
      -- Ett nytt intyg kan pröva samma väg igen. Kräv föregående kvitto på
      -- exakt den versionen och ett avslutat intyg för samma bolag och roll.
      OR (p_check_profile IS NULL AND EXISTS(
       SELECT FROM public.audit_logs al JOIN gridex_ediel_readiness.production_attestations prev
        ON prev.company_id=al.company_id AND 'intyg:'||prev.id::text=al.metadata#>>'{preparation,attestation}'
         AND prev.attested_by=al.actor_user_id AND prev.ended_at IS NOT NULL AND prev.settled_at IS NULL
         AND prev.actor_role=role_key AND prev.message_family=family AND prev.identity @> '{"approvalFormVersion":2}'
         AND prev.identity->>'legalEdielId'=company.production_ediel_id
       WHERE al.company_id=company.id AND al.entity_type='ediel_route_profile' AND al.entity_id=own.id::text
        AND al.action='verified_grid_owner_route_prepared' AND al.metadata->>'preparedVersion'=own.route_version::text
        AND al.metadata->'preparation'=coalesce(own.metadata->'verifiedGridOwnerProof',own.metadata-'preparedForApproval'))))
      AND own.is_enabled AND own.is_active AND NOT own.is_production_ready AND
      ((own.metadata->'preparedForApproval'='true' AND own.production_mode='shadow' AND own.actor_setting_id=setting.id)
      OR (own.production_mode='disabled' AND NOT own.metadata ? 'preparedForApproval' AND NOT own.metadata ? 'quarantineReason'
        AND own.metadata->>'sender_settings_id'=setting.id::text AND (own.actor_setting_id IS NULL OR own.actor_setting_id=setting.id)
        AND own.metadata->>'platform_market_actor_id'=r.actor_id::text AND own.receiver_ediel_id=r.interchange_party_id
        AND own.sender_ediel_id=company.production_ediel_id AND NOT own.allow_unencrypted_production
        AND CASE WHEN family='PRODAT' THEN own.encryption_mode='smime'
         ELSE own.encryption_mode='none' AND own.tls_required AND coalesce(own.signing_mode,'none')='none'
          AND own.transport_security_mode='unencrypted' AND own.certificate_required IS FALSE
          AND own.certificate_id IS NULL AND own.receiver_certificate_id IS NULL
          AND own.security_policy_status IN ('not_checked','approved')
          AND coalesce(own.metadata->>'actor_setting_id',setting.id::text)=setting.id::text
          AND gridex_registry_import.grid_owner_utilts_tls_v1(own.metadata) END
        AND (own.message_code IS NULL OR cap->'codes' ? own.message_code)
        AND EXISTS(SELECT FROM public.communication_routes cr JOIN public.company_market_party_routes mr
           ON mr.company_id=cr.company_id AND mr.communication_route_id=cr.id AND mr.active AND mr.route_profile_id=own.id
          WHERE cr.company_id=company.id AND cr.id=own.communication_route_id AND cr.is_active AND cr.target_email=r.communication_address
           AND cr.grid_owner_id=g.id AND cr.auth_config->>'platform_actor_route_id'=r.id::text
           AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.platform_actor_route_id=r.id AND mr.market_party_id=r.actor_id)))))
     AND NOT EXISTS(SELECT FROM public.ediel_route_profiles x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.receiver_ediel_id=r.interchange_party_id AND x.id IS DISTINCT FROM own.id AND x.id IS DISTINCT FROM peer.profile_id AND x.id IS DISTINCT FROM peer.z_profile)
     AND NOT EXISTS(SELECT FROM public.communication_routes x WHERE x.company_id=company.id AND x.environment_type='production' AND x.route_scope<>'ediel_ack'
       AND x.id IS DISTINCT FROM own.communication_route_id AND x.id IS DISTINCT FROM peer.channel_id AND x.id IS DISTINCT FROM peer.z_channel AND (x.auth_config->>'platform_actor_route_id'=r.id::text
       OR (x.grid_owner_id=g.id AND (x.supported_payload_version=family OR x.supported_message_families ? family))))
     AND NOT EXISTS(SELECT FROM public.company_market_party_routes x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.market_party_id=r.actor_id AND (x.route_profile_id IS DISTINCT FROM own.id OR NOT x.active) AND x.id IS DISTINCT FROM peer.mapping_id AND x.id IS DISTINCT FROM peer.z_mapping);
  END LOOP;
 END LOOP;
END $_$;

