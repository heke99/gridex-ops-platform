-- 1.16f. UTILTS-rutter i produktion stängdes 2026-08-27 (20260827193000), eftersom de bar PRODAT:s applikationsreferens.
-- Här finns vägen ut. Migreringen öppnar, stänger och ändrar ingen rutt.
--
-- * TR.07, TR.09, T-13: UTILTS har en adress per aktör och ingen subadress. Referensen beror på vilket svar som begärs och
--   dess upplösning (U-02, VU-02). Rutten får därför ingen egen referens. Den väljs för varje meddelande vid sändning.
-- * V55-BESLUT-UTILTS-SMIME: UTILTS-affärsmeddelanden krypteras. Utan prövat mottagarcertifikat förblir rutten stängd.
-- * En rutt öppnas bara när adress, mottagare och miljö är exakt registrets och bolaget har ett godkänt aktörstest för
--   UTILTS. Bolagets egna uppgifter hämtas alltid ur det egna bolaget, även när flera bolag har samma ombud.
-- * Avsändaren rättas bara före drift. I ett bolag i drift är det en egen ändring som kräver nytt godkännande.
SET lock_timeout='5s';

-- Referenserna som en elhandlare eller ett energitjänsteföretag kan sända i E73. Samma som i
-- lib/ediel/rulebook/operationalGuideProjection.ts; provet jämför listorna.
CREATE OR REPLACE FUNCTION gridex_registry_import.utilts_request_application_v1(p_application text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(p_application=ANY(ARRAY['23-DDQ-E66-S','23-DDQ-E66-T','23-DGI-E66-S','23-DGI-E66-T','23-DDQ-S02-S']),false)
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.utilts_request_application_v1(text) FROM PUBLIC, anon, authenticated, service_role;

-- En UTILTS-rutt utan egen referens godtas för de referenserna. Anger rutten eller registret en referens gäller den som förut.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_registry_import.dispatch_source_v1(uuid,uuid,uuid,text,text,text)'::regprocedure;
 previous constant text:=$old$  OR nullif(profile_wire->>'application_reference','') IS DISTINCT FROM nullif(application,'')
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM '014e227e5cd6111cad96a866c1ce138539fe275b640b238970efb8f6f7ca915f'
 THEN RAISE EXCEPTION 'ediel_utilts_dispatch_source_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE replace(pg_get_functiondef(target),previous,$new$  OR(nullif(profile_wire->>'application_reference','') IS DISTINCT FROM nullif(application,'')
   AND NOT(family='UTILTS' AND nullif(profile_wire->>'application_reference','') IS NULL AND gridex_registry_import.utilts_request_application_v1(application)))
$new$);
END $migration$;

-- Rutter som skapas ur registret får inte felet igen: ingen PRODAT-referens, ingen påhittad referens och ingen subadress.
-- En stängd rutt öppnas inte av att den skapas på nytt, och avsändaren på en befintlig rutt (kan vara ombudet) skrivs inte om. Kräver 20261228500000. Testmiljön och PRODAT är oförändrade.
DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 previous_declaration constant text:=$old$  v_sender_subaddress text;
$old$;
 previous_check constant text:=$old$    if v_sender_ediel_id is null or v_receiver_ediel_id is null then
$old$;
 previous_update constant text:=$old$        is_active = true,
        is_enabled = true,
        ack_mode = 'contrl_and_aperak',
        ack_policy = 'contrl_and_aperak',
        sender_ediel_id = v_sender_ediel_id,
        own_ediel_id = v_sender_ediel_id,
        sender_sub_address = v_sender_subaddress,
        sender_subaddress = v_sender_subaddress,
        own_subaddress = v_sender_subaddress,
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM 'c99a091a0162f22b458feab980fac5b797f0d999ad061fb70ec6a5134e5eb016'
 THEN RAISE EXCEPTION 'ediel_utilts_materialize_prerequisite_changed' USING ERRCODE='55000'; END IF;
 definition:=replace(definition,previous_declaration,previous_declaration||$new$  v_registry_utilts boolean := false;
$new$);
 definition:=replace(definition,previous_check,$new$    v_registry_utilts := upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR';
    if v_registry_utilts then
      v_receiver_ediel_id := coalesce(nullif(v_platform.interchange_party_id, ''), v_receiver_ediel_id);
      v_sender_subaddress := null;
      v_application_reference := case when gridex_registry_import.utilts_request_application_v1(btrim(v_platform.application_reference)) then btrim(v_platform.application_reference) end;
    end if;

$new$||previous_check);
 definition:=replace(definition,previous_update,$new$        is_active = true,
        is_enabled = case when nullif(ediel_route_profiles.metadata->>'quarantineReason', '') is not null then ediel_route_profiles.is_enabled else true end,
        ack_mode = 'contrl_and_aperak',
        ack_policy = 'contrl_and_aperak',
        sender_ediel_id = case when v_registry_utilts then ediel_route_profiles.sender_ediel_id else v_sender_ediel_id end,
        own_ediel_id = case when v_registry_utilts then ediel_route_profiles.own_ediel_id else v_sender_ediel_id end,
        sender_sub_address = case when v_registry_utilts then ediel_route_profiles.sender_sub_address else v_sender_subaddress end,
        sender_subaddress = case when v_registry_utilts then ediel_route_profiles.sender_subaddress else v_sender_subaddress end,
        own_subaddress = case when v_registry_utilts then ediel_route_profiles.own_subaddress else v_sender_subaddress end,
$new$);
 IF (SELECT count(*) FROM regexp_matches(definition,'v_registry_utilts','g'))<>8 THEN RAISE EXCEPTION 'ediel_utilts_materialize_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE definition;
END $migration$;

-- Prövar en stängd UTILTS-rutt och öppnar den om allt stämmer. Annars sparas skälen och rutten förblir stängd.
-- p_certificate_id är certifikatet som sändningens egen kontroll har godkänt (kedja, spärrlista, adress). Finns inget är det
-- NULL och p_certificate_problem säger varför, så att handläggaren ser det.
CREATE OR REPLACE FUNCTION public.ediel_release_utilts_route_v1(p_actor_user_id uuid, p_company_id uuid, p_route_profile_id uuid, p_route_version integer, p_certificate_id uuid, p_certificate_problem text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 p public.ediel_route_profiles%rowtype; r public.communication_routes%rowtype; source jsonb; wire jsonb; registry_text text; registry_id uuid;
 blockers text[]:=ARRAY[]::text[]; identity jsonb; senders text[]; legal text; live boolean; approved boolean:=false; role text; sender_wrong boolean; subaddress_wrong boolean;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_release_utilts_route_forbidden' USING ERRCODE='42501'; END IF;
 -- Registrets lås tas före radens, i samma ordning som vid sändning.
 SELECT x.metadata->>'platform_actor_route_id' INTO registry_text FROM public.ediel_route_profiles x WHERE x.id=p_route_profile_id AND x.company_id=p_company_id;
 IF registry_text ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN registry_id:=registry_text::uuid; END IF;
 IF registry_id IS NOT NULL THEN
  BEGIN source:=gridex_registry_import.require_el_route_v1(registry_id);
  EXCEPTION WHEN raise_exception THEN source:=NULL; END;
 END IF;
 wire:=source->'wire';
 SELECT * INTO p FROM public.ediel_route_profiles x WHERE x.id=p_route_profile_id AND x.company_id=p_company_id FOR UPDATE;
 IF p.id IS NULL OR p.environment IS DISTINCT FROM 'production' OR upper(btrim(p.message_family)) IS DISTINCT FROM 'UTILTS' OR p.is_enabled
  OR p.metadata->>'quarantineReason' IS DISTINCT FROM 'legacy_utilts_route_contains_prodat_application_reference' THEN
  RAISE EXCEPTION 'ediel_utilts_route_not_quarantined' USING ERRCODE='22023';
 END IF;
 IF p.route_version IS DISTINCT FROM p_route_version OR p.metadata->>'platform_actor_route_id' IS DISTINCT FROM registry_text THEN RETURN jsonb_build_object('status','changed','blockers','[]'::jsonb); END IF;
 SELECT * INTO r FROM public.communication_routes x WHERE x.id=p.communication_route_id AND x.company_id=p_company_id FOR SHARE;

 -- Bolaget: ett godkänt aktörstest för UTILTS i rollen och en entydig avsändare. Med ombud är det ombudets id.
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id AND c.is_active) THEN blockers:=blockers||'company_not_active'::text; END IF;
 FOREACH role IN ARRAY ARRAY['supplier','esco'] LOOP
  IF gridex_ediel_readiness.new_business_status_v1(p_company_id,role,'UTILTS')->>'status' IS DISTINCT FROM 'approved' THEN CONTINUE; END IF;
  approved:=true;identity:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,role,'UTILTS');
  legal:=identity->>'legalEdielId';
  senders:=array_append(senders,CASE WHEN identity ? 'transportAgentEdielId' THEN coalesce(identity->>'transportAgentEdielId',legal) END);
 END LOOP;
 IF NOT approved THEN blockers:=blockers||'actor_test_not_approved'::text;
 ELSIF legal IS NULL OR (SELECT count(DISTINCT x)<>1 OR count(*)<>count(x) FROM unnest(senders) x) THEN blockers:=blockers||'sender_identity_unresolved'::text;
 ELSE
  live:=EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live');
  sender_wrong:=nullif(btrim(p.sender_ediel_id),'') IS DISTINCT FROM senders[1] OR coalesce(nullif(btrim(p.own_ediel_id),''),senders[1])<>senders[1];
  subaddress_wrong:=coalesce(nullif(btrim(p.sender_sub_address),''),nullif(btrim(p.sender_subaddress),''),nullif(btrim(p.own_subaddress),'')) IS NOT NULL;
  -- Bara bolagets eget id får bytas mot ombudets. Ett främmande id är ett fel som någon måste reda ut.
  IF sender_wrong AND (coalesce(nullif(btrim(p.sender_ediel_id),''),legal) NOT IN (legal,senders[1]) OR coalesce(nullif(btrim(p.own_ediel_id),''),legal) NOT IN (legal,senders[1])) THEN blockers:=blockers||'sender_mismatch'::text;
  ELSIF live AND (sender_wrong OR subaddress_wrong) THEN blockers:=blockers||'sender_change_requires_new_approval'::text; END IF;
 END IF;

 -- Motparten: exakt registrets uppgifter. Inget av detta ändras här.
 IF wire IS NULL THEN blockers:=blockers||'registry_route_not_verified'::text;
 ELSE
  IF NOT EXISTS(SELECT FROM public.platform_actor_routes x WHERE x.id=registry_id AND x.is_verified AND x.status='active') THEN blockers:=blockers||'registry_route_not_verified'::text; END IF;
  IF wire->>'environment' IS DISTINCT FROM 'production' OR wire->>'family' IS DISTINCT FROM 'UTILTS' OR lower(wire->>'transport') IS DISTINCT FROM 'smtp' THEN blockers:=blockers||'registry_route_mismatch'::text; END IF;
  IF nullif(wire->>'applicationReference','') IS NOT NULL AND NOT gridex_registry_import.utilts_request_application_v1(wire->>'applicationReference') THEN blockers:=blockers||'registry_application_reference_wrong'::text; END IF;
  IF nullif(btrim(wire->>'interchangePartyId'),'') IS NULL OR p.receiver_ediel_id IS DISTINCT FROM wire->>'interchangePartyId'
   OR coalesce(nullif(btrim(p.counterparty_ediel_id),''),p.receiver_ediel_id) IS DISTINCT FROM p.receiver_ediel_id
   OR coalesce(nullif(btrim(r.counterparty_ediel_id),''),p.receiver_ediel_id) IS DISTINCT FROM p.receiver_ediel_id THEN blockers:=blockers||'receiver_mismatch'::text; END IF;
  IF nullif(btrim(wire->>'address'),'') IS NULL OR r.target_email IS DISTINCT FROM wire->>'address'
   OR EXISTS(SELECT FROM unnest(ARRAY[p.smtp_to,p.receiver_email]) x(address) WHERE nullif(btrim(x.address),'') IS NOT NULL AND x.address<>wire->>'address') THEN blockers:=blockers||'receiver_address_mismatch'::text; END IF;
  IF EXISTS(SELECT FROM unnest(ARRAY[wire->>'subaddress',p.receiver_sub_address,p.receiver_subaddress,p.counterparty_subaddress,p.receiver_message_subaddress]) x(sub) WHERE nullif(btrim(x.sub),'') IS NOT NULL)
   OR p.subaddress_required THEN blockers:=blockers||'receiver_subaddress_present'::text; END IF;
 END IF;

 -- Rutten: en egen, aktiv affärsrutt med TLS.
 IF r.id IS NULL OR r.is_active IS NOT TRUE OR p.is_active IS NOT TRUE OR p.is_test_route OR r.route_type IS DISTINCT FROM 'ediel_partner' OR r.environment_type::text IS DISTINCT FROM 'production'
  OR p.transport_type IS DISTINCT FROM 'smtp' OR p.message_standard<>'edifact' OR p.payload_format<>'edifact' OR p.default_test_flag<>0
  OR (p.valid_from>now() OR p.valid_to<=now()) THEN blockers:=blockers||'route_settings_wrong'::text; END IF;
 -- E66 och S02 är svaren på en E73. Koden tas bort när rutten öppnas, annars går ingen E73 på den.
 IF coalesce(nullif(btrim(p.message_code),''),'E73') NOT IN ('E73','E66','S02') OR coalesce(nullif(btrim(p.business_code),''),'E73') NOT IN ('E73','E66','S02') THEN blockers:=blockers||'message_code_wrong'::text; END IF;
 IF p.tls_required IS NOT TRUE OR lower(btrim(p.transport_security_mode))='needs_verification' THEN blockers:=blockers||'transport_security_unverified'::text; END IF;
 IF r.route_scope='ediel_ack' OR EXISTS(SELECT FROM public.ediel_route_profiles x WHERE x.communication_route_id=p.communication_route_id AND x.id<>p.id AND x.is_enabled AND x.is_active IS NOT FALSE) THEN blockers:=blockers||'route_shared'::text; END IF;

 IF NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p_certificate_id AND (c.company_id=p_company_id OR (c.company_id IS NULL AND c.scope='platform_shared'))
   AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both') AND c.environment='production' AND c.owner_ediel_id=p.receiver_ediel_id
   AND lower(btrim(c.status)) IN ('valid','active','renewal_available','expiring','expires_soon','critical')
   AND coalesce(c.valid_to,c.certificate_valid_to)>now() AND coalesce(c.valid_from,c.certificate_valid_from,now())<=now()) THEN blockers:=blockers||'receiver_certificate_missing'::text; END IF;

 IF cardinality(blockers)>0 THEN
  SELECT array_agg(DISTINCT x ORDER BY x) INTO blockers FROM unnest(blockers) x;
  UPDATE public.ediel_route_profiles SET metadata=metadata||jsonb_build_object('utiltsRouteBlockers',to_jsonb(blockers),'utiltsRouteCheckedAt',clock_timestamp())
    ||CASE WHEN 'receiver_certificate_missing'=ANY(blockers) THEN jsonb_build_object('receiver_certificate_status','blocked','receiver_certificate_problem',
     CASE WHEN p_certificate_problem IN ('missing','expired','revoked','not_approved','directory_unavailable') THEN p_certificate_problem ELSE 'not_approved' END) ELSE '{}'::jsonb END,
   updated_at=clock_timestamp(),updated_by=p_actor_user_id
   WHERE id=p.id AND company_id=p_company_id;
  RETURN jsonb_build_object('status','held','blockers',to_jsonb(blockers));
 END IF;

 UPDATE public.ediel_route_profiles SET
  application_reference=NULL,message_code=CASE WHEN btrim(message_code) IN ('E66','S02') THEN NULL ELSE message_code END,
  business_code=CASE WHEN btrim(business_code) IN ('E66','S02') THEN NULL ELSE business_code END,encryption_mode='smime',certificate_required=true,allow_unencrypted_production=false,
  transport_security_mode=CASE WHEN lower(btrim(transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE transport_security_mode END,
  sender_ediel_id=senders[1],own_ediel_id=senders[1],sender_sub_address=NULL,sender_subaddress=NULL,own_subaddress=NULL,
  receiver_email=wire->>'address',receiver_certificate_id=p_certificate_id,security_policy_status='approved',is_enabled=true,
  metadata=(metadata-ARRAY['quarantineReason','utiltsRouteBlockers','utiltsRouteCheckedAt'])||jsonb_build_object('receiver_subaddress_status','not_required_confirmed',
   'releasedQuarantineReason',metadata->>'quarantineReason','quarantineReleasedAt',clock_timestamp(),'quarantineReleasedBy',p_actor_user_id),
  updated_at=clock_timestamp(),updated_by=p_actor_user_id
 WHERE id=p.id AND company_id=p_company_id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
  VALUES(p_company_id,p_actor_user_id,'ediel_route_profiles',p.id::text,'ediel.utilts_route_released',jsonb_build_object('receiver_ediel_id',p.receiver_ediel_id,'receiver_certificate_id',p_certificate_id,'previous_sender_ediel_id',p.sender_ediel_id));
 RETURN jsonb_build_object('status','opened','blockers','[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text) TO service_role;
RESET lock_timeout;
