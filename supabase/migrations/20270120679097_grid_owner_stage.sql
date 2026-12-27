-- Svenska kraftnät 24.A rev 7, §3.1 and A.2. No bilateral S/MIME profile.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Match the party on the profile to the actor represented in this interchange.
-- Dates and roles follow the same E73 rules as the application and DGI guard.
CREATE FUNCTION gridex_ediel_readiness.grid_owner_e73_sender_v1(
 c uuid, legal_id text, transport_id text, app text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 checked_at timestamptz:=clock_timestamp();
 today date:=(checked_at AT TIME ZONE 'Europe/Stockholm')::date;
 market_role text:=CASE split_part(app,'-',2) WHEN 'DDQ' THEN 'electricity_supplier' WHEN 'DGI' THEN 'energy_service_company' END;
 own public.tenant_actor_identifiers%rowtype;
 agent public.tenant_counterparty_relations%rowtype;
 transport public.platform_actor_identifiers%rowtype;
BEGIN
 IF market_role IS NULL OR (transport_id ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN false; END IF;
 SELECT * INTO STRICT own FROM public.tenant_actor_identifiers i
  WHERE i.company_id=c AND i.environment='production' AND lower(i.identifier_type) IN ('edielid','ediel_id')
   AND i.valid_from<=checked_at AND (i.valid_to IS NULL OR checked_at<i.valid_to) FOR SHARE;
 IF own.identifier_type<>'EdielId' OR own.identifier_value IS DISTINCT FROM legal_id THEN RETURN false; END IF;
 PERFORM 1 FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment='production'
  AND r.actor_id=own.actor_id AND r.role_code=market_role
  AND r.valid_from<=checked_at AND (r.valid_to IS NULL OR checked_at<r.valid_to) FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 BEGIN
  SELECT * INTO STRICT agent FROM public.tenant_counterparty_relations t
   WHERE t.company_id=c AND t.environment='production' AND t.relation_type='ediel_transport_agent'
    AND t.is_enabled AND t.valid_from<=checked_at AND (t.valid_to IS NULL OR checked_at<t.valid_to) FOR SHARE;
 EXCEPTION WHEN no_data_found THEN RETURN transport_id=legal_id;
 END;
 IF (agent.counterparty_actor_id<>own.actor_id AND transport_id<>legal_id
   AND nullif(btrim(agent.edi_agreement_reference),'') IS NOT NULL
   AND agent.edi_agreement_signed_on<=today AND agent.svk_approved_on<=today
   AND EXISTS(SELECT FROM unnest(agent.mandate_roles) role_code WHERE lower(role_code)=market_role)) IS NOT TRUE
 THEN RETURN false; END IF;
 SELECT * INTO STRICT transport FROM public.platform_actor_identifiers i
  WHERE i.actor_id=agent.counterparty_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id')
   AND (i.valid_from IS NULL OR i.valid_from<=today) AND (i.valid_to IS NULL OR today<i.valid_to) FOR SHARE;
 RETURN (transport.is_verified AND transport.identifier_type='EdielId' AND transport.identifier_value=transport_id) IS TRUE;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_e73_sender_v1(uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Use the same current register, unique route pair and qualified EL source
-- as opening. This narrows transport only. It never grants business rights.
CREATE FUNCTION gridex_ediel_readiness.grid_owner_e73_delivery_v1(m public.ediel_messages,actual_from text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 source jsonb;
 registry_id uuid;
 actor_id uuid;
 legal_id text;
 selected_setting uuid;
BEGIN
 IF (m.direction='outbound' AND m.environment='production' AND m.message_family='UTILTS'
   AND m.message_code='E73' AND m.message_standard='edifact' AND m.test_flag=0
   AND m.grid_owner_id IS NOT NULL AND m.grid_owner_data_request_id IS NOT NULL
   AND m.sender_ediel_id<>m.receiver_ediel_id AND m.expected_receiver_certificate_id IS NULL
   AND m.was_smime_encrypted IS NOT TRUE AND m.cms_expected_receiver_present IS NOT TRUE
   AND (m.unb_sender_id IS NULL OR m.unb_sender_id=m.sender_ediel_id)
   AND (m.unb_receiver_id IS NULL OR m.unb_receiver_id=m.receiver_ediel_id)
   AND nullif(btrim(m.unb_sender_subaddress),'') IS NULL AND nullif(btrim(m.unb_receiver_subaddress),'') IS NULL
   AND nullif(btrim(m.sender_sub_address),'') IS NULL AND nullif(btrim(m.receiver_sub_address),'') IS NULL
   AND gridex_registry_import.utilts_request_application_v1(m.application_reference)
   AND (split_part(m.application_reference,'-',2)='DDQ' OR m.application_reference='23-DGI-E66-T')) IS NOT TRUE
 THEN RETURN false; END IF;
 source:=gridex_registry_import.dispatch_source_v1(m.company_id,m.communication_route_id,m.route_profile_id,
   'production','UTILTS',m.application_reference);
 registry_id:=(source->>'routeId')::uuid;
 actor_id:=(source->>'actorId')::uuid;
 IF registry_id IS NULL OR actor_id IS NULL THEN RETURN false; END IF;
 selected_setting:=gridex_ediel_readiness.legacy_utilts_setting_v1(m.company_id,m.application_reference);
 IF selected_setting IS NULL THEN RETURN false; END IF;
 SELECT p.sender_ediel_id INTO STRICT legal_id FROM public.ediel_route_profiles p
 JOIN public.communication_routes r ON r.company_id=p.company_id AND r.id=p.communication_route_id
 JOIN public.company_market_party_routes link ON link.company_id=r.company_id AND link.communication_route_id=r.id
  AND link.route_profile_id=p.id AND link.platform_actor_route_id=registry_id AND link.market_party_id=actor_id
 WHERE p.company_id=m.company_id AND p.id=m.route_profile_id AND r.id=m.communication_route_id
  AND r.grid_owner_id=m.grid_owner_id AND r.route_group='grid_owner' AND r.endpoint=r.target_email
  AND r.target_email=m.receiver_email AND p.receiver_ediel_id=m.receiver_ediel_id
  AND p.is_production_ready AND p.production_mode='live' AND p.is_production_route IS NOT FALSE
  AND (p.actor_setting_id=selected_setting OR (p.actor_setting_id IS NULL AND p.metadata->>'sender_settings_id'=selected_setting::text))
  AND coalesce(p.metadata->>'sender_settings_id',selected_setting::text)=selected_setting::text
  AND coalesce(p.metadata->>'actor_setting_id',selected_setting::text)=selected_setting::text
  AND EXISTS(SELECT FROM gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(m.company_id,selected_setting) box
    WHERE box.mailbox=p.mailbox AND box.mailbox<>lower(r.target_email)
      AND box.mailbox=lower(actual_from)
      AND (p.mailbox_id IS NULL OR p.mailbox_id=box.mailbox_id)
      AND (nullif(btrim(m.sender_email),'') IS NULL OR lower(btrim(m.sender_email))=box.mailbox))
  AND (p.application_reference IS NULL OR p.application_reference=m.application_reference)
  AND (p.valid_from IS NULL OR p.valid_from<=clock_timestamp()) AND (p.valid_to IS NULL OR p.valid_to>clock_timestamp())
  AND gridex_ediel_readiness.grid_owner_utilts_tls_v1(p,r)
 FOR SHARE OF p,r,link;
 RETURN (gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(m.company_id,m.grid_owner_id,registry_id,
    m.receiver_ediel_id,m.receiver_email,source)
  AND gridex_ediel_readiness.legacy_utilts_pair_v1(m.company_id,m.grid_owner_id,registry_id,actor_id,
    m.receiver_ediel_id,m.communication_route_id,m.route_profile_id,true)
  AND gridex_ediel_readiness.grid_owner_e73_sender_v1(m.company_id,legal_id,m.sender_ediel_id,m.application_reference)) IS TRUE;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_e73_delivery_v1(public.ediel_messages,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Reuse the production preparation fence. Accepted attempts, PRODAT and
-- exceptions outside the grid-owner flows retain their original semantics.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 anchor constant text:='  SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=mid AND company_id=c FOR SHARE;';
 additional constant text:=$checks$
  IF m.direction='outbound' AND m.environment='production' THEN
   IF (m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR (m.message_family='UTILTS' AND m.message_code='ERR'))
    AND (m.grid_owner_id IS NOT NULL OR EXISTS(
     SELECT FROM public.communication_routes cr WHERE cr.id=m.communication_route_id AND cr.company_id=c
      AND (cr.grid_owner_id IS NOT NULL OR cr.market_party_role='grid_owner' OR cr.route_group='grid_owner'))
     OR EXISTS(SELECT FROM public.ediel_route_profiles ep WHERE ep.company_id=c
      AND (ep.id=m.route_profile_id OR ep.communication_route_id=m.communication_route_id)
      AND (ep.message_family='EDIEL_ACK' OR ep.metadata->>'materialized_from'='ediel_reply_routes'))) THEN
    IF (b IS NOT NULL AND b<>'null'::jsonb) OR coalesce(i#>>'{binding,mimeMode}','') NOT IN
      ('ediel-singlepart-base64','ediel-singlepart-lines','ediel-singlepart-compact','ediel-multipart-validation-base64','nodemailer-attachment')
     THEN RAISE EXCEPTION 'ediel_ack_plaintext_verified_tls_route_required'; END IF;
    PERFORM 1 FROM public.ediel_route_profiles ep JOIN public.communication_routes cr
     ON cr.id=ep.communication_route_id AND cr.company_id=ep.company_id
     WHERE ep.company_id=c AND ep.id=m.route_profile_id AND cr.id=m.communication_route_id
      AND ep.environment='production' AND cr.environment_type='production' AND ep.is_enabled AND ep.is_active AND cr.is_active
      AND (cr.grid_owner_id IS NULL OR cr.grid_owner_id=m.grid_owner_id)
      AND ep.is_production_ready AND ep.production_mode='live'
      AND (ep.direction IS NULL OR ep.direction='outbound') AND ep.tls_required AND ep.encryption_mode='none'
      AND coalesce(ep.transport_security_mode,'unencrypted')='unencrypted' AND coalesce(ep.signing_mode,'none')='none'
      AND ep.certificate_required IS NOT TRUE AND ep.certificate_id IS NULL AND ep.receiver_certificate_id IS NULL
      AND ep.receiver_ediel_id=m.receiver_ediel_id AND cr.target_email=m.receiver_email
      AND (nullif(ep.smtp_to,'') IS NULL OR ep.smtp_to=m.receiver_email)
      AND (nullif(ep.receiver_email,'') IS NULL OR ep.receiver_email=m.receiver_email)
      AND (ep.valid_from IS NULL OR ep.valid_from<=clock_timestamp()) AND (ep.valid_to IS NULL OR ep.valid_to>clock_timestamp())
     FOR SHARE OF ep,cr;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_ack_plaintext_verified_tls_route_required'; END IF;
    -- Apply the existing channel-wide TLS check to both persisted forms
    -- of an ERR receipt. Only the local copy changes, never the message.
    IF m.message_family='UTILTS' AND m.message_code='ERR' THEN m.message_family:='UTILTS_ERR'; END IF;
   ELSIF m.message_family='UTILTS' AND m.message_code IS DISTINCT FROM 'ERR'
    AND (m.grid_owner_id IS NOT NULL OR EXISTS(
      SELECT FROM public.communication_routes cr WHERE cr.id=m.communication_route_id AND cr.company_id=c
       AND (cr.grid_owner_id IS NOT NULL OR cr.market_party_role='grid_owner' OR cr.route_group='grid_owner'))) THEN
    IF (b IS NOT NULL AND b<>'null'::jsonb)
     OR i#>>'{binding,mimeMode}' IS DISTINCT FROM 'ediel-singlepart-base64'
     OR gridex_ediel_readiness.grid_owner_e73_delivery_v1(m,i#>>'{binding,from}') IS NOT TRUE
     THEN RAISE EXCEPTION 'grid_owner_utilts_tls_required'; END IF;
    RETURN;
   END IF;
  END IF;$checks$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24' OR cardinality(string_to_array(definition,anchor))<>2
 THEN RAISE EXCEPTION 'ediel_transport_stage_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE replace(definition,anchor,anchor||additional);
END $migration$;

COMMIT;
