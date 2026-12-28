-- E73: rätten till en viss mätserie prövas oavsett transportsätt.
-- Bevara provmiljöns certifikatkontroll och lås för tidigare provprofiler.
DO $migration$
DECLARE
  target constant regprocedure := 'gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)'::regprocedure;
  guard_target constant regprocedure := 'gridex_utilts_binding.dgi_e73_guard_v1()'::regprocedure;
  definition text := pg_get_functiondef(target);
  guard_definition text := pg_get_functiondef(guard_target);
  route_check text;
  start_at integer := strpos(definition, '  -- Route certificate selection is checked again by the S/MIME resolver before I/O.');
  end_at integer := strpos(definition, '    FOR SHARE OF cr,rp,cert,cap;');
  guard_anchor constant text := '    IF NEW.expected_receiver_certificate_id IS DISTINCT FROM OLD.expected_receiver_certificate_id THEN';
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM '7a723bc1a5c74dc544467032143d9ea30cc2647dc78bc8e8945eb0d270e5eec7'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=guard_target)
      IS DISTINCT FROM '364bf4f63fb00e23ad0a18f9572d0d24b866f9451ded462b3a60b1a3b442c946'
    OR start_at=0 OR end_at<start_at OR cardinality(string_to_array(guard_definition,guard_anchor))<>2
  THEN RAISE EXCEPTION 'ediel_e73_tls_prerequisite_changed' USING ERRCODE='55000'; END IF;

  -- Båda grenarna behöver samma bolag, nätägare, profil, tidsfönster, adress,
  -- meddelandekod och rättighet att begära E73. Endast provgrenen slår upp certifikat.
  route_check := substr(definition, start_at, end_at-start_at+length('    FOR SHARE OF cr,rp,cert,cap;'));
  EXECUTE replace(definition,route_check,$tls$  IF m.environment='production' THEN
    PERFORM 1 FROM public.communication_routes cr
      JOIN public.ediel_route_profiles rp ON rp.company_id=cr.company_id AND rp.communication_route_id=cr.id
      JOIN public.tenant_message_capabilities cap ON cap.company_id=rp.company_id AND cap.environment=rp.environment
      -- Profilens avsändare är avtalsparten. Den som faktiskt står i UNB
      -- prövas nedan mot ett enda aktuellt ombud eller egen sändning.
      JOIN public.tenant_actor_identifiers legal ON legal.company_id=rp.company_id AND legal.environment=rp.environment
        AND legal.actor_id::text=proof->>'providerActorId' AND legal.identifier_type='EdielId'
        AND legal.identifier_value=rp.sender_ediel_id AND legal.valid_from<=checked_at
        AND (legal.valid_to IS NULL OR legal.valid_to>checked_at)
      JOIN public.tenant_actor_roles held ON held.company_id=legal.company_id AND held.environment=legal.environment
        AND held.actor_id=legal.actor_id AND held.role_code='energy_service_company'
        AND held.valid_from<=checked_at AND (held.valid_to IS NULL OR held.valid_to>checked_at)
      WHERE cr.company_id=m.company_id AND cr.id=m.communication_route_id AND cr.grid_owner_id=m.grid_owner_id
        AND cr.is_active AND rp.id=m.route_profile_id AND rp.environment=m.environment AND rp.is_enabled AND rp.is_active
        AND cr.environment_type='production'
        AND (rp.environment_type IS NULL OR rp.environment_type=cr.environment_type)
        AND (cr.counterparty_ediel_id IS NULL OR cr.counterparty_ediel_id=m.receiver_ediel_id)
        AND (cr.target_email IS NULL OR cr.target_email=m.receiver_email)
        AND rp.sender_ediel_id=b->>'sender' AND rp.receiver_ediel_id=m.receiver_ediel_id
        AND m.sender_ediel_id<>m.receiver_ediel_id
        AND 1=(SELECT count(*) FROM public.tenant_actor_identifiers i
          WHERE i.company_id=m.company_id AND i.environment=m.environment AND i.identifier_type='EdielId'
            AND i.valid_from<=checked_at AND (i.valid_to IS NULL OR i.valid_to>checked_at))
        AND rp.receiver_email=m.receiver_email AND nullif(btrim(m.receiver_email),'') IS NOT NULL
        AND (rp.smtp_to IS NULL OR rp.smtp_to=m.receiver_email)
        AND (rp.direction IS NULL OR rp.direction='outbound') AND (rp.message_family IS NULL OR rp.message_family='UTILTS')
        AND (rp.message_code IS NULL OR rp.message_code='E73') AND (rp.business_code IS NULL OR rp.business_code='E73')
        AND (rp.application_reference IS NULL OR rp.application_reference=m.application_reference)
        AND (rp.valid_from IS NULL OR rp.valid_from<=checked_at) AND (rp.valid_to IS NULL OR rp.valid_to>checked_at)
        AND m.test_flag=0 AND nullif(btrim(m.sender_sub_address),'') IS NULL AND nullif(btrim(m.receiver_sub_address),'') IS NULL
        AND m.expected_receiver_certificate_id IS NULL AND m.was_smime_encrypted IS NOT TRUE
        AND m.cms_expected_receiver_present IS NOT TRUE
        AND gridex_ediel_readiness.grid_owner_utilts_tls_v1(rp,cr) IS TRUE
        AND cap.id::text=m.parsed_payload->>'bilateralCapabilityId' AND cap.bilateral AND cap.is_enabled
        AND upper(cap.message_family)='UTILTS' AND upper(cap.message_code)='E73' AND cap.direction='outbound'
        AND cap.valid_from<=checked_at AND (cap.valid_to IS NULL OR cap.valid_to>checked_at)
      FOR SHARE OF cr,rp,cap,legal,held;
  ELSE
$tls$ || route_check || E'\n  END IF;');

  -- Ett redan levererat, krypterat meddelande får fortfarande repareras.
  -- Försökets ursprungliga MIME-läge avgör, även om profilen ändrats efteråt.
  EXECUTE replace(guard_definition,guard_anchor,$history$    IF OLD.environment='production'
      AND (NEW.was_smime_encrypted,NEW.cms_expected_receiver_present,NEW.expected_receiver_certificate_id)
        IS DISTINCT FROM (OLD.was_smime_encrypted,OLD.cms_expected_receiver_present,OLD.expected_receiver_certificate_id)
      AND (NEW.was_smime_encrypted IS TRUE OR NEW.cms_expected_receiver_present IS TRUE OR NEW.expected_receiver_certificate_id IS NOT NULL
        OR OLD.was_smime_encrypted IS TRUE OR OLD.cms_expected_receiver_present IS TRUE OR OLD.expected_receiver_certificate_id IS NOT NULL) THEN
      receipt:=gridex_ediel_transport.accepted_source_basis_v1(OLD);
      IF NEW.was_smime_encrypted IS NOT TRUE OR NEW.cms_expected_receiver_present IS NOT TRUE OR NEW.expected_receiver_certificate_id IS NULL
        OR receipt->>'status' IS DISTINCT FROM 'accepted_projection' OR receipt->>'lane' IS DISTINCT FROM 'generic_journal'
        OR NOT EXISTS(SELECT FROM gridex_ediel_transport.attempts a
          WHERE a.company_id=OLD.company_id AND a.environment=OLD.environment AND a.message_id=OLD.id
            AND a.id::text=receipt->>'attemptId' AND a.classification='accepted' AND a.binding->>'mimeMode'='ediel-smime-enveloped')
      THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
    END IF;
$history$ || guard_anchor);
END $migration$;
