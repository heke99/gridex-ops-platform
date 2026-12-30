BEGIN;
-- Samma kontroller som för en verifierad nätägarväg för leverantörsbyte.
-- Mottagare och avsändare kommer alltid från det verifierade uppdraget.
CREATE FUNCTION gridex_service_permission.verified_route_v1(b jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
 p_company_id uuid := (b->>'companyId')::uuid;
 expected_code text := b->>'code';
 p_grid_owner_id uuid;
 v_company record; v_route record; v_setting uuid; v_cap jsonb; v_build text; v_options jsonb;
 v_identity jsonb; v_unb text; v_mailbox text; v_source jsonb; v_refs jsonb;
BEGIN
 IF (b->>'status'='authorized' AND b->>'environment'='production' AND expected_code IN ('Z13','Z18')
   AND p_company_id IS NOT NULL AND b->>'legalReceiverId' ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT g.id INTO STRICT p_grid_owner_id FROM public.grid_owners g
  WHERE g.environment='production' AND (g.company_id=p_company_id OR g.company_id IS NULL)
   AND g.platform_market_actor_id=(b->>'dsoActorId')::uuid AND g.ediel_id=b->>'legalReceiverId'
   AND (g.company_id IS NOT NULL OR NOT EXISTS(SELECT FROM public.grid_owners local_owner
    WHERE local_owner.company_id=p_company_id AND local_owner.environment='production'
     AND (local_owner.platform_market_actor_id=g.platform_market_actor_id OR local_owner.ediel_id=g.ediel_id)));
 SELECT c.production_ediel_id,c.production_mailbox,coalesce(s.first_live_send_approved_by,s.approved_by) AS approver INTO STRICT v_company
 FROM public.companies c JOIN public.ediel_production_state s ON s.company_id=c.id AND s.state='live'
 WHERE c.id=p_company_id AND c.is_active AND c.status='active' AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
  AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL AND s.first_live_send_approved_at IS NOT NULL
  AND EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND NOT l.locked AND l.status<>'active')
  AND NOT EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND l.locked)
  AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c.id,'ediel.production.send') d WHERE d.allowed);
 IF public.canonical_actor_is_platform_admin(v_company.approver) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT r.capability_fingerprint INTO STRICT v_build FROM public.platform_release_receipts r WHERE r.environment='production'
  AND r.status='verified' AND r.verified_at IS NOT NULL AND nullif(r.ci_run_id,'') IS NOT NULL
  AND nullif(r.deployment_id,'') IS NOT NULL AND r.capability_fingerprint IS NOT NULL
  ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1;
 v_options:=public.ediel_production_activation_options_v1(v_company.approver,p_company_id,v_build);
 IF v_options->'ownChanges' IS DISTINCT FROM '[]'::jsonb THEN RETURN NULL; END IF;
 SELECT k INTO STRICT v_cap FROM jsonb_array_elements(v_options->'capabilities') k WHERE k->>'actorRole'='esco'
  AND k->>'messageFamily'='PRODAT' AND k->'codes' ? expected_code AND k->'ready'='true' AND k->'actorTestApproved'='true';
 SELECT s.profile_id INTO STRICT v_setting FROM gridex_ediel_readiness.sender_profiles_v1(p_company_id,jsonb_build_array(v_cap)) s
  WHERE NOT s.locked AND s.ediel_id=v_company.production_ediel_id AND EXISTS(
    SELECT FROM public.canonical_ediel_profile_identities i WHERE i.company_id=p_company_id AND i.environment='production'
     AND i.profile_id=s.profile_id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)='esco');
 v_identity:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,'esco','PRODAT');
 v_unb:=v_identity#>>'{unbEdielIds,0}'; v_mailbox:=v_identity#>>'{edielAddresses,0}';
 IF jsonb_array_length(v_identity->'unbEdielIds') IS DISTINCT FROM 1 OR jsonb_array_length(v_identity->'edielAddresses') IS DISTINCT FROM 1
  OR v_company.production_ediel_id IS DISTINCT FROM b->>'legalSenderId'
  OR gridex_ediel_readiness.verified_grid_owner_sender_v1(p_company_id,'esco',v_company.production_ediel_id,
     split_part(v_unb,':',1))->>'legal' IS DISTINCT FROM b->>'providerActorId'
 THEN RETURN NULL; END IF;
 v_refs:=gridex_ediel_readiness.verified_grid_owner_applications_v1('esco','PRODAT')->expected_code;

 SELECT p.id AS profile,p.route_version,cr.id AS channel,m.id AS mapping,r.id AS registry,g.name,a.id AS actor,g.ediel_id,p.application_reference,
  p.ack_mode,src.source_sha256 AS source
 INTO STRICT v_route
 FROM gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(p_company_id,p_grid_owner_id) t
 JOIN public.grid_owners g ON g.id=t.grid_owner_id AND (g.company_id IS NULL OR g.company_id=p_company_id)
 JOIN public.platform_market_actors a ON a.id=t.platform_actor_id AND a.id=(b->>'dsoActorId')::uuid AND g.ediel_id=b->>'legalReceiverId'
 JOIN public.platform_actor_routes r ON r.id=t.registry_route_id AND r.auto_send_allowed
 JOIN gridex_registry_import.route_market_current src ON src.route_id=r.id
 JOIN public.company_market_party_routes m ON m.company_id=p_company_id AND m.market_party_id=a.id AND m.active
  AND m.platform_actor_route_id=r.id AND m.message_family='PRODAT' AND m.environment='production'
 JOIN public.communication_routes cr ON cr.company_id=m.company_id AND cr.id=m.communication_route_id AND cr.grid_owner_id=g.id
  AND cr.is_active AND cr.route_type='ediel_partner' AND cr.route_scope='metering_access' AND cr.environment_type='production'
  AND cr.target_system='production_ediel' AND cr.target_email=r.communication_address AND cr.endpoint=cr.target_email
  AND cr.counterparty_ediel_id=g.ediel_id AND cr.market_party_role='grid_owner' AND cr.route_group='grid_owner'
  AND cr.supported_payload_version='PRODAT' AND cr.supported_message_families='["PRODAT"]'
  AND cr.supported_message_codes IN ('[]'::jsonb,jsonb_build_array(expected_code))
 JOIN public.ediel_route_profiles p ON p.company_id=m.company_id AND p.id=m.route_profile_id AND p.communication_route_id=cr.id
  AND p.is_active AND p.is_enabled AND p.is_production_ready AND p.production_mode='live' AND p.is_production_route IS NOT FALSE
  AND p.environment='production' AND p.environment_type='production' AND NOT p.is_test_route AND p.default_test_flag=0
  AND p.message_standard='edifact' AND p.payload_format='edifact' AND p.message_family='PRODAT'
  AND (p.direction IS NULL OR p.direction IN ('outbound','both')) AND p.actor_setting_id=v_setting
  AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
  AND p.sender_ediel_id=v_company.production_ediel_id AND p.own_ediel_id=p.sender_ediel_id AND p.mailbox=v_mailbox
  AND p.sender_subaddress IS NOT DISTINCT FROM nullif(split_part(v_unb,':',2),'')
  AND p.sender_sub_address IS NOT DISTINCT FROM p.sender_subaddress AND p.own_subaddress IS NOT DISTINCT FROM p.sender_subaddress
  AND p.receiver_ediel_id=g.ediel_id AND p.counterparty_ediel_id=g.ediel_id AND p.receiver_source='fixed_counterparty'
  AND p.receiver_email=r.communication_address AND p.smtp_to=p.receiver_email AND lower(p.smtp_to)<>v_mailbox
  AND p.receiver_subaddress IS NOT DISTINCT FROM nullif(r.subaddress,'') AND p.receiver_sub_address IS NOT DISTINCT FROM p.receiver_subaddress
  AND p.counterparty_subaddress IS NOT DISTINCT FROM p.receiver_subaddress
  AND (p.receiver_message_subaddress IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)
  AND (NOT p.subaddress_required OR p.receiver_subaddress IS NOT NULL)
  AND v_refs ? p.application_reference AND (r.application_reference IS NULL OR r.application_reference=p.application_reference)
  AND p.ack_mode='contrl_and_aperak' AND p.ack_policy=p.ack_mode AND p.transport_type='smtp'
  AND p.tls_required AND p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted'
  AND p.certificate_required AND NOT p.allow_unencrypted_production AND p.security_policy_status='approved'
 JOIN public.ediel_actor_settings sender ON sender.company_id=p.company_id AND sender.id=v_setting
  AND sender.environment='production' AND sender.is_active AND sender.actor_ediel_id=p.sender_ediel_id
  AND (sender.ediel_id IS NULL OR sender.ediel_id=p.sender_ediel_id)
  AND gridex_ediel_readiness.new_business_role_v1(sender.actor_role)='esco'
  AND gridex_ediel_readiness.new_business_role_v1(coalesce(sender.role,sender.actor_role))='esco'
  AND sender.application_reference=p.application_reference AND sender.default_application_reference=p.application_reference
  AND (sender.valid_from IS NULL OR sender.valid_from<=current_date) AND (sender.valid_to IS NULL OR sender.valid_to>=current_date)
  AND NOT EXISTS(SELECT FROM public.ediel_actor_settings other WHERE other.company_id=p.company_id
    AND other.environment='production' AND other.is_active AND other.id<>sender.id
    AND gridex_ediel_readiness.new_business_role_v1(other.actor_role)='esco'
    AND (other.valid_from IS NULL OR other.valid_from<=current_date) AND (other.valid_to IS NULL OR other.valid_to>=current_date))
 JOIN public.ediel_mailboxes mb ON mb.is_active AND mb.environment='production' AND lower(btrim(mb.email_address))=v_mailbox
  AND (mb.company_id=p.company_id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))
  AND (p.mailbox_id IS NULL OR mb.id=p.mailbox_id)
 JOIN public.ediel_certificates cert ON cert.id=p.receiver_certificate_id
  AND cert.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p.company_id,'production',g.ediel_id))
  AND gridex_ediel_readiness.certificate_is_fetched_v1(cert)
  AND gridex_certificate_trust.certificate_fingerprint_v1(cert) ~ '^[0-9a-f]{64}$'
 WHERE v_cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))
  AND p.metadata->>'platform_actor_route_id'=r.id::text AND cr.auth_config->>'platform_actor_route_id'=r.id::text
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[p.metadata,cr.auth_config,m.metadata]) d
   WHERE d->>'platform_market_actor_id' IS DISTINCT FROM a.id::text OR d->>'sender_settings_id' IS DISTINCT FROM v_setting::text
    OR coalesce(d->>'actor_setting_id',v_setting::text)<>v_setting::text
    OR d->>'sourceSha256' IS DISTINCT FROM src.source_sha256
    OR coalesce(d->>'application_reference',p.application_reference)<>p.application_reference
    OR coalesce(d->>'applicationReference',p.application_reference)<>p.application_reference
    OR d->>'platform_actor_route_id' IS DISTINCT FROM r.id::text
    OR NOT EXISTS(SELECT FROM gridex_registry_import.route_market_sources h WHERE h.route_id=r.id AND h.actor_id=a.id AND h.market='EL'
      AND h.source_sha256=d->>'sourceSha256' AND h.wire_tuple=gridex_registry_import.route_tuple_v1(r)))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[p.business_code,p.message_code,m.message_code,p.metadata->>'message_code',m.metadata->>'message_code',
    cr.auth_config->>'message_code',r.metadata->>'message_code']) code WHERE nullif(code,'') IS NOT NULL AND code<>expected_code)
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.owner_subaddress,cert.metadata->>'owner_subaddress',cert.metadata->>'ownerSubaddress']) sub
    WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(p.receiver_subaddress))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_family,cert.metadata->>'messageFamily',cert.metadata->>'message_family']) fam
    WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_type,cert.metadata->>'messageType',cert.metadata->>'message_type']) typ
    WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT',expected_code))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.metadata->>'businessCode',cert.metadata->>'business_code']) restrict_code
    WHERE nullif(btrim(restrict_code),'') IS NOT NULL AND upper(btrim(restrict_code)) NOT IN ('*',expected_code));
 v_source:=gridex_registry_import.dispatch_source_v1(p_company_id,v_route.channel,v_route.profile,'production','PRODAT',v_route.application_reference);
 IF (v_source->>'routeId'=v_route.registry::text AND v_source->>'sourceSha256'=v_route.source AND v_source->>'market'='EL'
  AND v_source->>'actorId'=v_route.actor::text AND v_source->>'legalEdielId'=v_route.ediel_id AND v_source->'roles' ? 'grid_owner'
  -- En ny deklaration kan ha hunnit in före registerlåset i dispatch_source_v1.
  AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company_id,v_route.registry,p_grid_owner_id))
 IS NOT TRUE THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'gridOwnerId',p_grid_owner_id,'registryRouteId',v_route.registry,
  'routeProfileId',v_route.profile,'communicationRouteId',v_route.channel,'sourceSha256',v_route.source,
  'capabilityFingerprint',v_build,'applicationReference',v_route.application_reference,'ackMode',v_route.ack_mode,
  'senderSettingId',v_setting,'routeVersion',v_route.route_version,'messageCode',expected_code,
  'assignmentId',b->>'assignmentId','permissionId',b->>'permissionId','dsoActorId',v_route.actor,'receiver',v_route.ediel_id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $_$;
REVOKE ALL ON FUNCTION gridex_service_permission.verified_route_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Inga id för nätägare, väg eller avsändare får anges av anroparen.
CREATE FUNCTION public.ediel_verified_permission_route_v1(
 p_company_id uuid, p_assignment_id uuid, p_actor_user_id uuid, p_expected_version bigint, p_code text, p_permission_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE b jsonb;
BEGIN
 b:=gridex_service_permission.context_v1(p_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_code,p_permission_id);
 IF (b->>'companyId'=p_company_id::text AND b->>'assignmentId'=p_assignment_id::text AND b->>'code'=p_code
     AND b->>'permissionId'=p_permission_id::text AND b->>'assignmentVersion'=p_expected_version::text) IS NOT TRUE
 THEN RETURN NULL; END IF;
 RETURN gridex_service_permission.verified_route_v1(b);
END $$;
REVOKE ALL ON FUNCTION public.ediel_verified_permission_route_v1(uuid,uuid,uuid,bigint,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_verified_permission_route_v1(uuid,uuid,uuid,bigint,text,uuid) TO service_role;

-- Meddelandets route_version kan saknas. Bind därför väg och version på
-- det befintliga, oföränderliga ursprunget. Inga äldre uppdrag får bevis
-- i efterhand och ingen uppgift läggs till i affärsmeddelandet.
ALTER TABLE gridex_service_permission.origins ADD COLUMN verified_route_hash bytea;
CREATE FUNCTION gridex_service_permission.bind_verified_route_v1() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE proof jsonb;
BEGIN
 NEW.verified_route_hash:=NULL;
 IF NEW.basis->>'environment'='test' THEN RETURN NEW; END IF;
 proof:=gridex_service_permission.verified_route_v1(NEW.basis);
 IF proof IS NULL OR NOT EXISTS(
  SELECT FROM public.ediel_message_intents i WHERE i.id=NEW.intent_id AND i.company_id=NEW.company_id
   AND i.company_id::text=proof->>'companyId' AND i.environment='production' AND i.business_process='metering_permission'
   AND i.message_family='PRODAT' AND i.message_code=proof->>'messageCode' AND i.message_code=NEW.message_code
   AND i.receiver_ediel_id=proof->>'receiver' AND i.application_reference=proof->>'applicationReference'
   AND i.route_profile_id::text=proof->>'routeProfileId' AND i.communication_route_id::text=proof->>'communicationRouteId'
   AND NEW.assignment_id::text=proof->>'assignmentId' AND NEW.permission_id::text=proof->>'permissionId')
 THEN RAISE EXCEPTION 'ediel_permission_route_unverified'; END IF;
 NEW.verified_route_hash:=sha256(convert_to((proof-'capabilityFingerprint')::text,'UTF8'));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_service_permission.bind_verified_route_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER service_permission_origin_verified_route BEFORE INSERT ON gridex_service_permission.origins
 FOR EACH ROW EXECUTE FUNCTION gridex_service_permission.bind_verified_route_v1();

-- Kontrollera den faktiska sändningens väg, även när den gäller en rättning.
CREATE FUNCTION gridex_service_permission.require_route_current_v1(c uuid, attempted uuid, original uuid) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE b jsonb; proof jsonb; bound bytea;
BEGIN
 SELECT o.basis,o.verified_route_hash INTO b,bound FROM gridex_service_permission.origins o WHERE o.company_id=c AND o.message_id=original;
 IF NOT FOUND THEN
  -- Andra flöden (TGT och energidelning S) har egna ursprung. Saknat
  -- tjänsteursprung får däremot aldrig bli en väg runt uppdragskontrollen.
  IF EXISTS(SELECT FROM public.ediel_messages m LEFT JOIN public.ediel_message_intents i
    ON i.id=m.intent_id AND i.company_id=m.company_id
    WHERE m.company_id=c AND m.id=original AND m.environment='production' AND m.direction='outbound'
     AND m.message_family='PRODAT' AND m.message_code IN ('Z13','Z18')
     AND (i.payload ? 'sourcePermissionBasis' OR m.parsed_payload ? 'sourcePermissionBasis'
      OR m.parsed_payload->>'draftType'='service_permission'))
  THEN RAISE EXCEPTION 'ediel_permission_route_stale'; END IF;
  RETURN;
 END IF;
 IF b->>'environment'='test' THEN RETURN; END IF;
 proof:=gridex_service_permission.verified_route_v1(b);
 IF proof IS NULL OR bound IS DISTINCT FROM sha256(convert_to((proof-'capabilityFingerprint')::text,'UTF8'))
    OR NOT EXISTS(
  SELECT FROM public.ediel_messages m WHERE m.company_id=c AND m.id=attempted AND m.environment='production'
    AND m.direction='outbound' AND m.message_family='PRODAT' AND m.message_code=b->>'code'
    AND m.receiver_ediel_id=b->>'legalReceiverId' AND m.application_reference=proof->>'applicationReference'
    AND m.route_profile_id::text=proof->>'routeProfileId' AND m.communication_route_id::text=proof->>'communicationRouteId'
    AND (m.route_version IS NULL OR m.route_version::text=proof->>'routeVersion'))
 THEN RAISE EXCEPTION 'ediel_permission_route_stale'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_service_permission.require_route_current_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ediel_require_service_permission_origin_current_v1(p_company_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE op gridex_received_sources.prodat_recovery_operations%rowtype;origin jsonb;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_service_permission_scope_required';END IF;
 IF EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company_id AND m.id=p_message_id AND m.direction='outbound' AND m.message_family='PRODAT' AND m.message_code IN('Z13','Z18') AND m.status='cancelled') THEN RAISE EXCEPTION 'ediel_service_permission_message_cancelled';END IF;
 PERFORM gridex_service_permission.require_original_source_current_v1(p_company_id,p_message_id);
 SELECT operation.* INTO op FROM gridex_received_sources.prodat_recovery_messages link JOIN gridex_received_sources.prodat_recovery_operations operation ON operation.id=link.operation_id WHERE link.message_id=p_message_id AND operation.company_id=p_company_id;
 IF op.id IS NULL THEN
  PERFORM gridex_service_permission.require_route_current_v1(p_company_id,p_message_id,p_message_id);
  RETURN;
 END IF;
 PERFORM public.ediel_require_prodat_recovery_current_v1(p_company_id,p_message_id);
 -- Same original service authority, without treating its preparer as today's
 -- transport executor. No new intent is rebound to an old service origin.
 origin:=gridex_received_sources.qualified_recovery_origin_v1(p_company_id,op.id);
 PERFORM gridex_service_permission.require_original_source_current_v1(p_company_id,(origin->>'sourceOriginMessageId')::uuid);
 PERFORM gridex_service_permission.require_route_current_v1(p_company_id,p_message_id,(origin->>'sourceOriginMessageId')::uuid);
END$$;
COMMIT;
