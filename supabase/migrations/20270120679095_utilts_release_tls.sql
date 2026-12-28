-- Samma EL-källa och nätägarkontroller som för nya vägar.
-- Endast funktionsdefinitioner. Inga befintliga vägar ändras vid installationen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Vyn ger en rad per aktiv inställning. En angiven referens väljer
-- marknadsrollen. En generell väg kräver ett enda möjligt val.
CREATE FUNCTION gridex_ediel_readiness.legacy_utilts_setting_v1(p_company uuid,p_application text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 setting public.ediel_actor_settings%rowtype;
 role_key text:=gridex_ediel_readiness.new_business_role_v1(split_part(p_application,'-',2));
 identity_now jsonb;
BEGIN
 SELECT a.* INTO STRICT setting FROM public.ediel_actor_settings a
  WHERE a.company_id=p_company AND a.environment='production' AND a.is_active
   AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
   AND a.actor_role IN ('supplier','electricity_supplier','energy_service_company')
   AND (p_application IS NULL OR gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key)
  FOR SHARE;
 role_key:=gridex_ediel_readiness.new_business_role_v1(setting.actor_role);
 IF coalesce(setting.role,setting.actor_role) NOT IN ('supplier','electricity_supplier','energy_service_company')
  OR gridex_ediel_readiness.new_business_role_v1(coalesce(setting.role,setting.actor_role)) IS DISTINCT FROM role_key
  OR (setting.actor_ediel_id ~ '^[0-9]{5}$') IS NOT TRUE OR coalesce(setting.ediel_id,setting.actor_ediel_id)<>setting.actor_ediel_id
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.companies c
  JOIN public.canonical_ediel_profile_identities i ON i.company_id=c.id AND i.environment='production'
   AND i.profile_id=setting.id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=role_key
  WHERE c.id=p_company AND c.production_ediel_id=setting.actor_ediel_id
   AND c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL FOR SHARE OF c,i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 identity_now:=gridex_ediel_readiness.current_portal_identity_v1(p_company,role_key,'UTILTS');
 IF identity_now->>'legalEdielId' IS DISTINCT FROM setting.actor_ediel_id
  OR jsonb_array_length(identity_now->'unbEdielIds') IS DISTINCT FROM 1
  OR gridex_ediel_readiness.verified_grid_owner_sender_v1(p_company,role_key,setting.actor_ediel_id,
     split_part(identity_now#>>'{unbEdielIds,0}',':',1)) IS NULL
 THEN RETURN NULL; END IF;
 RETURN setting.id;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.legacy_utilts_setting_v1(uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Samma brevlåda som för godkännandet. Den egna används i första hand.
-- En delad adress ger ingen rätt att välja någon annans bolagsrad.
CREATE FUNCTION gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(p_company uuid,p_setting uuid)
RETURNS TABLE(mailbox_id uuid,mailbox text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 role_key text; sender_id text; sender_mail text; company_mail text; transport text;
 identity_now jsonb; chosen text; selected_id uuid; own_box boolean;
BEGIN
 SELECT gridex_ediel_readiness.new_business_role_v1(a.actor_role),a.actor_ediel_id,
   lower(nullif(btrim(a.mailbox),'')),lower(nullif(btrim(c.production_mailbox),'')),c.ediel_shared_transport_mode
  INTO STRICT role_key,sender_id,sender_mail,company_mail,transport
  FROM public.ediel_actor_settings a JOIN public.companies c ON c.id=a.company_id
  JOIN public.canonical_ediel_profile_identities i ON i.company_id=a.company_id AND i.environment='production'
   AND i.profile_id=a.id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=gridex_ediel_readiness.new_business_role_v1(a.actor_role)
  WHERE a.id=p_setting AND a.company_id=p_company AND a.environment='production' AND a.is_active
   AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
   AND c.production_ediel_id=a.actor_ediel_id AND c.ediel_shared_transport_mode IN ('shared_platform_mailbox','company_specific_mailbox')
  FOR SHARE OF a,c,i;
 identity_now:=gridex_ediel_readiness.current_portal_identity_v1(p_company,role_key,'UTILTS');
 chosen:=identity_now#>>'{edielAddresses,0}';
 IF identity_now->>'legalEdielId' IS DISTINCT FROM sender_id
   OR jsonb_array_length(identity_now->'edielAddresses') IS DISTINCT FROM 1
   OR (chosen ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$') IS NOT TRUE
   OR (sender_mail IS NOT NULL AND sender_mail<>chosen)
   OR (role_key='supplier' AND company_mail IS NOT NULL AND company_mail<>chosen)
 THEN RETURN; END IF;
 -- Två rader för samma adress är också tvetydigt, även om en delas.
 SELECT m.id,m.company_id IS NOT NULL INTO STRICT selected_id,own_box
  FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
   AND lower(btrim(m.email_address))=chosen
   AND (m.company_id=p_company OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))
  FOR SHARE;
 IF transport='company_specific_mailbox' AND NOT own_box THEN RETURN; END IF;
 RETURN QUERY SELECT selected_id,chosen;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(
 p_company uuid, p_owner uuid, p_registry uuid, p_receiving_id text, p_address text, p_source jsonb
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
   SELECT FROM public.platform_actor_routes x
   JOIN public.platform_market_actors a ON a.id=x.actor_id AND a.match_status='verified' AND a.status='active'
   JOIN public.actor_readiness_status v ON v.platform_market_actor_id=x.actor_id AND v.ediel_id=x.party_id
    AND translate(v.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
   WHERE x.id=p_registry AND x.is_verified AND x.status='active' AND x.auto_send_allowed
    AND x.registry_market='EL' AND x.environment='production' AND x.message_family='UTILTS'
    AND x.party_id=p_receiving_id AND x.interchange_party_id=x.party_id AND x.party_id ~ '^[0-9]{5}$'
    AND x.party_id NOT IN ('91100','91109') AND lower(x.communication_type)='smtp' AND x.communication_address=p_address
    AND p_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
    AND coalesce(nullif(x.metadata->>'message_code',''),'E73')='E73'
    AND x.metadata->>'subaddress_status'='not_required_confirmed'
    AND coalesce(x.metadata->>'blank_subaddress_requires_review','false')='false'
    AND nullif(x.subaddress,'') IS NULL AND (x.valid_from IS NULL OR x.valid_from<=current_date)
    AND (x.valid_to IS NULL OR x.valid_to>=current_date)
    AND (x.application_reference IS NULL OR (gridex_registry_import.utilts_request_application_v1(x.application_reference)
      AND (split_part(x.application_reference,'-',2)='DDQ' OR x.application_reference='23-DGI-E66-T')))
    AND p_source->>'status'='source_qualified' AND p_source->>'market'='EL' AND p_source->'roles' ? 'grid_owner'
    AND p_source->>'legalEdielId'=x.party_id AND p_source->>'routeId'=x.id::text AND p_source->>'actorId'=x.actor_id::text
    AND p_source->'wire'=gridex_registry_import.route_tuple_v1(x)
    AND gridex_registry_import.grid_owner_utilts_tls_v1(x.metadata)
    AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company,x.id,p_owner)
    AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,p_company,'UTILTS')
    AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=x.actor_id
     AND i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value=x.party_id
     AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date))
    AND p_owner=(SELECT g.id FROM public.grid_owners g WHERE g.environment='production'
     AND (g.company_id=p_company OR g.company_id IS NULL) AND (g.platform_market_actor_id=x.actor_id OR g.ediel_id=x.party_id)
     ORDER BY g.company_id NULLS LAST,g.id LIMIT 1))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Också avstängda affärsvägar räknas vid konflikt. En separat
-- EDIEL_ACK på samma registeradress är en annan väg.
CREATE FUNCTION gridex_ediel_readiness.legacy_utilts_pair_v1(
 p_company uuid, p_owner uuid, p_registry uuid, p_actor uuid, p_receiver text,
 p_channel uuid, p_profile uuid, p_linked boolean
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(
   SELECT FROM public.communication_routes cr WHERE cr.company_id=p_company AND cr.id IS DISTINCT FROM p_channel
    AND cr.route_scope IS DISTINCT FROM 'ediel_ack'
    AND (cr.auth_config->>'platform_actor_route_id'=p_registry::text
      OR (cr.environment_type='production' AND (cr.grid_owner_id=p_owner OR cr.counterparty_ediel_id=p_receiver)
        AND (cr.route_scope='meter_values' OR cr.supported_payload_version='UTILTS' OR cr.supported_message_families ? 'UTILTS')))
 ) AND NOT EXISTS(
   SELECT FROM public.ediel_route_profiles ep WHERE ep.company_id=p_company AND ep.id IS DISTINCT FROM p_profile
    AND (ep.communication_route_id=p_channel OR (ep.environment='production' AND ep.message_family IS DISTINCT FROM 'EDIEL_ACK'
      AND (ep.metadata->>'platform_actor_route_id'=p_registry::text OR (ep.message_family='UTILTS' AND ep.receiver_ediel_id=p_receiver))))
 ) AND (
   SELECT CASE WHEN p_linked THEN count(*)=1 AND bool_and((
     m.active AND m.communication_route_id=p_channel AND m.route_profile_id=p_profile AND m.platform_actor_route_id=p_registry
     AND m.market_party_id=p_actor AND m.environment='production' AND m.message_family='UTILTS'
     AND (m.message_code IS NULL OR m.message_code='E73') AND registered.actor_id=p_actor
     AND registered.message_family='UTILTS' AND registered.environment='production'
     AND m.message_code IS NOT DISTINCT FROM nullif(registered.metadata->>'message_code','')
     AND coalesce(nullif(m.message_code,''),nullif(m.metadata->>'message_code',''),'')=coalesce(registered.metadata->>'message_code','')) IS TRUE)
    ELSE count(*)=0 END
   FROM public.company_market_party_routes m LEFT JOIN public.platform_actor_routes registered ON registered.id=p_registry
   WHERE m.company_id=p_company
    AND (m.communication_route_id=p_channel OR m.route_profile_id=p_profile OR (m.message_family IS DISTINCT FROM 'EDIEL_ACK' AND (
      coalesce(m.platform_actor_route_id::text,m.metadata->>'platform_actor_route_id')=p_registry::text
      OR (m.market_party_id=p_actor AND m.message_family='UTILTS' AND coalesce(m.environment,m.metadata->>'environment')='production'))))
 )
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.legacy_utilts_pair_v1(uuid,uuid,uuid,uuid,text,uuid,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 target constant regprocedure:='public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 change record;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '0d9bc52a30ff999f670828e1278eee4b1d489755c6ab91816f19d9af1906a1f0'
 THEN RAISE EXCEPTION 'Oväntad tidigare version av %',target USING ERRCODE='55000'; END IF;
 FOR change IN SELECT * FROM (VALUES
   ($old$ blockers text[]:=ARRAY[]::text[]; identity jsonb; senders text[]; legal text; approved boolean:=false; role text;$old$,
    $new$ blockers text[]:=ARRAY[]::text[]; identity jsonb; senders text[]; legal text; approved boolean:=false; role text;
 network boolean:=false; intended public.ediel_route_profiles%rowtype;
 selected_setting uuid; registered_code text;$new$),
   ($old$ wire:=source->'wire';$old$,
    $new$ wire:=source->'wire';
 IF source->'roles' ? 'grid_owner' THEN
  LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.platform_actor_import_issues IN SHARE MODE;
  PERFORM 1 FROM public.ediel_production_state st WHERE st.company_id=p_company_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM 1 FROM public.companies co WHERE co.id=p_company_id FOR NO KEY UPDATE; END IF;
  PERFORM 1 FROM public.company_market_party_routes mr WHERE mr.company_id=p_company_id
   AND (mr.route_profile_id=p_route_profile_id OR mr.platform_actor_route_id=registry_id
     OR (mr.market_party_id::text=source->>'actorId' AND mr.message_family='UTILTS')) ORDER BY mr.id FOR SHARE;
 END IF;$new$),
   ($old$ IF NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p_certificate_id AND (c.company_id=p_company_id OR (c.company_id IS NULL AND c.scope='platform_shared'))$old$,
    $new$ network:=r.grid_owner_id IS NOT NULL OR coalesce(r.market_party_role='grid_owner',false)
   OR coalesce(r.route_group='grid_owner',false) OR coalesce(source->'roles' ? 'grid_owner',false);
 IF network THEN
  IF gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(p_company_id,r.grid_owner_id,registry_id,p.receiver_ediel_id,r.target_email,source) IS NOT TRUE
    OR r.endpoint IS DISTINCT FROM r.target_email OR r.route_group IS DISTINCT FROM 'grid_owner'
    OR r.auth_config->>'platform_actor_route_id' IS DISTINCT FROM registry_text
    OR coalesce(r.auth_config->>'platform_market_actor_id',source->>'actorId') IS DISTINCT FROM source->>'actorId'
    OR coalesce(p.metadata->>'platform_market_actor_id',source->>'actorId') IS DISTINCT FROM source->>'actorId'
   THEN blockers:=blockers||'registry_route_not_verified'::text; END IF;
  -- Kontrollera precis det par som ska godkännas. Inga intyg eller certifikatsvillkor skrivs över.
  intended:=p;
  intended.is_enabled:=true;
  intended.transport_security_mode:='unencrypted';
  intended.security_policy_status:='approved';
  intended.application_reference:=nullif(wire->>'applicationReference','');
  IF gridex_registry_import.utilts_request_application_v1(p.application_reference)
     AND (split_part(p.application_reference,'-',2)='DDQ' OR p.application_reference='23-DGI-E66-T') THEN
   IF intended.application_reference IS NOT NULL AND intended.application_reference<>p.application_reference
    THEN blockers:=blockers||'registry_application_reference_wrong'::text; END IF;
   intended.application_reference:=p.application_reference;
  ELSIF nullif(p.application_reference,'') IS NOT NULL AND p.application_reference NOT LIKE '%-PRODAT'
   THEN blockers:=blockers||'registry_application_reference_wrong'::text; END IF;
  IF btrim(p.message_code) IN ('E66','S02') THEN intended.message_code:=NULL; END IF;
  IF btrim(p.business_code) IN ('E66','S02') THEN intended.business_code:=NULL; END IF;
  intended.receiver_email:=wire->>'address'; intended.smtp_to:=wire->>'address';
  IF p_certificate_id IS NOT NULL OR p_certificate_problem IS NOT NULL
    OR coalesce(p.transport_security_mode,'unencrypted')<>'unencrypted' OR p.transport_profile_id IS NOT NULL
    OR coalesce(p.security_policy_status,'') NOT IN ('not_checked','approved')
    OR p.production_mode IS DISTINCT FROM 'disabled' OR p.is_production_ready IS NOT FALSE
    OR gridex_ediel_readiness.grid_owner_utilts_tls_v1(intended,r) IS NOT TRUE
   THEN blockers:=blockers||'transport_security_unverified'::text; END IF;
  selected_setting:=gridex_ediel_readiness.legacy_utilts_setting_v1(p_company_id,nullif(wire->>'applicationReference',''));
  IF selected_setting IS NULL OR (p.actor_setting_id IS NOT NULL AND p.actor_setting_id<>selected_setting)
    OR coalesce(p.metadata->>'sender_settings_id',selected_setting::text) IS DISTINCT FROM selected_setting::text
    OR coalesce(p.metadata->>'actor_setting_id',selected_setting::text) IS DISTINCT FROM selected_setting::text
    OR NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.id=selected_setting AND a.actor_ediel_id=p.sender_ediel_id
       AND (intended.application_reference IS NULL OR gridex_ediel_readiness.new_business_role_v1(a.actor_role)
         =gridex_ediel_readiness.new_business_role_v1(split_part(intended.application_reference,'-',2))))
   THEN blockers:=blockers||'sender_identity_unresolved'::text;
  ELSIF NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.id=selected_setting
   AND gridex_ediel_readiness.new_business_status_v1(p_company_id,gridex_ediel_readiness.new_business_role_v1(a.actor_role),'UTILTS')->>'status'='approved')
   THEN blockers:=blockers||'actor_test_not_approved'::text;
  END IF;
  SELECT b.mailbox_id,b.mailbox INTO intended.mailbox_id,intended.mailbox
   FROM gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(p_company_id,selected_setting) b;
  IF NOT FOUND OR p.is_production_route IS FALSE
    OR (p.mailbox_id IS NOT NULL AND p.mailbox_id IS DISTINCT FROM intended.mailbox_id)
    OR (p.mailbox IS NOT NULL AND lower(btrim(p.mailbox)) IS DISTINCT FROM intended.mailbox)
    OR lower(btrim(r.target_email))=intended.mailbox
   THEN blockers:=blockers||'route_settings_wrong'::text; END IF;
  -- Ett nytt mailbox_id är en ändring av bolagets eget godkända underlag.
  -- I drift bevaras id och den entydiga adressen kontrolleras även vid sändning.
  IF EXISTS(SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state='live')
   THEN intended.mailbox_id:=p.mailbox_id; END IF;
  -- En tidigare automatisk profil kan sakna själva kopplingsraden.
  -- Skapa bara den saknade raden efter alla ordinarie kontroller.
  IF cardinality(blockers)=0 THEN
   IF p.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
     AND coalesce(r.auth_config->>'materialized_from',p.metadata->>'materialized_from') IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
     AND gridex_ediel_readiness.legacy_utilts_pair_v1(p_company_id,r.grid_owner_id,registry_id,(source->>'actorId')::uuid,
       p.receiver_ediel_id,r.id,p.id,false) THEN
    SELECT nullif(x.metadata->>'message_code','') INTO STRICT registered_code FROM public.platform_actor_routes x WHERE x.id=registry_id FOR SHARE;
    INSERT INTO public.company_market_party_routes(company_id,market_party_id,platform_actor_route_id,communication_route_id,
      route_profile_id,environment,message_family,message_code,active,metadata,created_by)
     VALUES(p_company_id,(source->>'actorId')::uuid,registry_id,r.id,p.id,'production','UTILTS',registered_code,true,
      jsonb_build_object('materialized_from',p.metadata->>'materialized_from','platform_actor_route_id',registry_id,
        'sender_settings_id',selected_setting,'target_email',r.target_email,
        'communication_route_id',r.id,'ediel_route_profile_id',p.id),p_actor_user_id);
    IF gridex_ediel_readiness.legacy_utilts_pair_v1(p_company_id,r.grid_owner_id,registry_id,(source->>'actorId')::uuid,
       p.receiver_ediel_id,r.id,p.id,true) IS NOT TRUE THEN
     RAISE EXCEPTION 'UTILTS-vägen ändrades under kontrollen' USING ERRCODE='40001';
    END IF;
   ELSIF gridex_ediel_readiness.legacy_utilts_pair_v1(p_company_id,r.grid_owner_id,registry_id,(source->>'actorId')::uuid,
      p.receiver_ediel_id,r.id,p.id,true) IS NOT TRUE THEN blockers:=blockers||'registry_route_not_verified'::text; END IF;
  END IF;
 ELSIF NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p_certificate_id AND (c.company_id=p_company_id OR (c.company_id IS NULL AND c.scope='platform_shared'))$new$),
   ($old$  application_reference=NULL,message_code=CASE WHEN btrim(message_code) IN ('E66','S02') THEN NULL ELSE message_code END,
  business_code=CASE WHEN btrim(business_code) IN ('E66','S02') THEN NULL ELSE business_code END,encryption_mode='smime',certificate_required=true,allow_unencrypted_production=false,
  transport_security_mode=CASE WHEN lower(btrim(transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE transport_security_mode END,$old$,
    $new$  application_reference=CASE WHEN network THEN intended.application_reference END,message_code=CASE WHEN btrim(message_code) IN ('E66','S02') THEN NULL ELSE message_code END,
  business_code=CASE WHEN btrim(business_code) IN ('E66','S02') THEN NULL ELSE business_code END,
  actor_setting_id=CASE WHEN network THEN selected_setting ELSE actor_setting_id END,
  mailbox=CASE WHEN network THEN intended.mailbox ELSE mailbox END,
  mailbox_id=CASE WHEN network THEN intended.mailbox_id ELSE mailbox_id END,
  is_production_route=CASE WHEN network THEN true ELSE is_production_route END,
  encryption_mode=CASE WHEN network THEN 'none' ELSE 'smime' END,certificate_required=NOT network,allow_unencrypted_production=false,
  smtp_to=CASE WHEN network THEN intended.smtp_to ELSE smtp_to END,
  transport_security_mode=CASE WHEN network THEN 'unencrypted' WHEN lower(btrim(transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE transport_security_mode END,$new$),
   ($old$   'releasedQuarantineReason',metadata->>'quarantineReason','quarantineReleasedAt',clock_timestamp(),'quarantineReleasedBy',p_actor_user_id),$old$,
    $new$   'releasedQuarantineReason',metadata->>'quarantineReason','quarantineReleasedAt',clock_timestamp(),'quarantineReleasedBy',p_actor_user_id)
   ||CASE WHEN network THEN jsonb_build_object('sender_settings_id',selected_setting) ELSE '{}'::jsonb END,$new$),
   ($old$  VALUES(p_company_id,p_actor_user_id,'ediel_route_profiles',p.id::text,'ediel.utilts_route_released',jsonb_build_object('receiver_ediel_id',p.receiver_ediel_id,'receiver_certificate_id',p_certificate_id));$old$,
    $new$  VALUES(p_company_id,p_actor_user_id,'ediel_route_profiles',p.id::text,'ediel.utilts_route_released',
   jsonb_build_object('receiver_ediel_id',p.receiver_ediel_id,'receiver_certificate_id',p_certificate_id,
    'encryption_mode',CASE WHEN network THEN 'none' ELSE 'smime' END,'tls_required',p.tls_required));$new$)
 ) AS changes(src,dst) LOOP
  IF cardinality(string_to_array(definition,change.src))<>2
   THEN RAISE EXCEPTION 'Oväntad text i %',target USING ERRCODE='55000'; END IF;
  definition:=replace(definition,change.src,change.dst);
 END LOOP;
 EXECUTE definition;
END $migration$;

DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 change record;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM 'a153eda4121efb800f3d31749efd8eb1f27d057d9d5e13df1ce6ba5b79d96270'
 THEN RAISE EXCEPTION 'Oväntad tidigare version av %',target USING ERRCODE='55000'; END IF;
 FOR change IN SELECT * FROM (VALUES
   ($old$  v_registry_utilts boolean := false;$old$,
    $new$  v_registry_utilts boolean := false;
  v_utilts_source jsonb;
  v_utilts_profile public.ediel_route_profiles%rowtype;
  v_utilts_channel public.communication_routes%rowtype;
  v_utilts_mailbox_id uuid;
  v_utilts_mailbox text;
  v_utilts_live boolean;
  v_verified_utilts boolean;$new$),
   ($old$    if p_dry_run then$old$,
    $new$    if v_registry_utilts then
      v_utilts_source := gridex_registry_import.route_source_v1(r.platform_actor_route_id);
      if not p_dry_run then
        lock table public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
          public.platform_actor_import_issues in share mode;
        perform 1 from public.ediel_production_state st where st.company_id=r.company_id for update;
        if not found then perform 1 from public.companies co where co.id=r.company_id for no key update; end if;
        perform 1 from public.company_market_party_routes mr where mr.company_id=r.company_id and (
          mr.platform_actor_route_id=r.platform_actor_route_id or (mr.market_party_id=v_platform.actor_id and mr.message_family='UTILTS'))
          order by mr.id for share;
      end if;
      if p_platform_actor_route_id is not null and p_grid_owner_id is not null and p_environment='production'
        and upper(p_message_family)='UTILTS' and nullif(p_message_code,'') is distinct from v_message_code then continue; end if;
      if r.sender_settings_id is distinct from gridex_ediel_readiness.legacy_utilts_setting_v1(r.company_id,v_application_reference)
        or not exists(select from public.ediel_actor_settings a where a.id=r.sender_settings_id and a.actor_ediel_id=v_sender_ediel_id)
       then continue; end if;
      select b.mailbox_id,b.mailbox into v_utilts_mailbox_id,v_utilts_mailbox
        from gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(r.company_id,r.sender_settings_id) b;
      if not found or lower(btrim(v_platform.communication_address))=v_utilts_mailbox then continue; end if;
      v_utilts_live := exists(select from public.ediel_production_state st where st.company_id=r.company_id and st.state='live');
      v_verified_utilts := v_sender_ediel_id ~ '^[0-9]{5}$' and v_sender_ediel_id <> v_receiver_ediel_id
        and nullif(v_platform.metadata->>'message_code','') is not distinct from v_message_code
        and v_receiver_ediel_id=r.grid_owner_ediel_id and coalesce(v_message_code,'E73')='E73'
        and v_receiver_subaddress is null and v_platform.party_id=v_receiver_ediel_id
        and v_platform.interchange_party_id=v_receiver_ediel_id and v_utilts_source->>'actorId'=v_platform.actor_id::text
        and v_application_reference is not distinct from nullif(v_utilts_source#>>'{wire,applicationReference}','')
        and gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(
          r.company_id,r.grid_owner_id,r.platform_actor_route_id,v_receiver_ediel_id,v_platform.communication_address,v_utilts_source);
      -- På en äldre automatisk profil kompletteras bara luckor med samma verifierade uppgifter.
      -- En stängd eller avvikande profil kräver separat prövning.
      select ep.* into v_utilts_profile from public.ediel_route_profiles ep
      join public.communication_routes cr on cr.id=ep.communication_route_id and cr.company_id=ep.company_id
      where v_verified_utilts and ep.company_id=r.company_id and ep.environment='production' and ep.message_family='UTILTS'
        and ep.metadata->>'platform_actor_route_id'=r.platform_actor_route_id::text
        and ep.metadata->>'materialized_from' in ('gridex_materialize_company_operational_routes','platform_actor_routes')
        and ep.metadata->>'sender_settings_id'=r.sender_settings_id::text and (ep.actor_setting_id is null or ep.actor_setting_id=r.sender_settings_id)
        and coalesce(ep.metadata->>'actor_setting_id',r.sender_settings_id::text)=r.sender_settings_id::text
        and ep.metadata->>'platform_market_actor_id'=v_platform.actor_id::text
        and not ep.metadata ? 'quarantineReason' and not ep.metadata ? 'preparedForApproval'
        and ep.is_active and ep.is_enabled and ep.production_mode='disabled' and not ep.is_production_ready
        and ep.security_policy_status in ('not_checked','approved') and ep.transport_profile_id is null
        and ep.is_production_route is not false
        and (ep.mailbox_id is null or ep.mailbox_id=v_utilts_mailbox_id)
        and (ep.mailbox is null or lower(btrim(ep.mailbox))=v_utilts_mailbox)
        and ep.sender_ediel_id=v_sender_ediel_id and ep.own_ediel_id=v_sender_ediel_id
        and ep.receiver_ediel_id=v_receiver_ediel_id and ep.counterparty_ediel_id=v_receiver_ediel_id
        and coalesce(ep.receiver_email,v_platform.communication_address)=v_platform.communication_address
        and coalesce(ep.smtp_to,v_platform.communication_address)=v_platform.communication_address
        and coalesce(ep.transport_security_mode,'unencrypted')='unencrypted'
        and ep.application_reference is not distinct from v_application_reference
        and (ep.valid_from is null or ep.valid_from<=now()) and (ep.valid_to is null or ep.valid_to>now())
        and cr.grid_owner_id=r.grid_owner_id and cr.route_group='grid_owner' and cr.target_email=v_platform.communication_address
        and cr.endpoint=cr.target_email and cr.auth_config->>'platform_actor_route_id'=r.platform_actor_route_id::text
        and cr.auth_config->>'platform_market_actor_id'=v_platform.actor_id::text
        and cr.auth_config->>'materialized_from' in ('gridex_materialize_company_operational_routes','platform_actor_routes')
      order by ep.id limit 1 for update of ep,cr;
      if v_utilts_profile.id is not null then
        select cr.* into v_utilts_channel from public.communication_routes cr
         where cr.id=v_utilts_profile.communication_route_id and cr.company_id=r.company_id;
        -- Bedöm paret med samma regler som vid godkännande. Profilen förblir stängd för sändning.
        v_utilts_profile.security_policy_status:='approved';
        v_utilts_profile.receiver_email:=v_platform.communication_address;
        v_utilts_profile.smtp_to:=v_platform.communication_address;
        v_utilts_profile.transport_security_mode:='unencrypted';
        v_verified_utilts:=gridex_ediel_readiness.grid_owner_utilts_tls_v1(v_utilts_profile,v_utilts_channel);
      end if;
      if v_verified_utilts is not true or gridex_ediel_readiness.legacy_utilts_pair_v1(
        r.company_id,r.grid_owner_id,r.platform_actor_route_id,v_platform.actor_id,v_receiver_ediel_id,
        v_utilts_profile.communication_route_id,v_utilts_profile.id,false) is not true then
        result_status := 'skipped';
        reason_code := case when v_verified_utilts then 'route_settings_wrong' else 'platform_route_missing_or_not_verified' end;
        company_id := r.company_id; grid_owner_id := r.grid_owner_id; grid_owner_name := r.grid_owner_name;
        grid_owner_ediel_id := r.grid_owner_ediel_id; platform_actor_route_id := r.platform_actor_route_id;
        message_family := r.message_family; message_code := v_message_code; environment := r.environment;
        communication_route_id := null; ediel_route_profile_id := null; company_market_party_route_id := null;
        repaired_outbound_count := 0; repaired_customer_info_count := 0;
        details := jsonb_build_object('next_required_action',case when v_verified_utilts then 'Kontrollera befintlig UTILTS-väg.'
          else 'Kontrollera nätägaren och adressen i EL-registret.' end);
        return next;
        continue;
      end if;
    end if;

    if p_dry_run then$new$),
   ($old$    -- ---- communication_routes ----$old$,
    $new$    if v_registry_utilts and v_utilts_profile.id is not null then
      v_comm_route_id := v_utilts_profile.communication_route_id;
      v_route_profile_id := v_utilts_profile.id;
      -- Bara identiska, låsta automatiska profiler som saknar kopplingsrad når hit.
      -- Behåll bolagets befintliga id i drift, precis som vid öppning ur karantän.
      update public.ediel_route_profiles ep set
        mailbox=v_utilts_mailbox,
        mailbox_id=case when v_utilts_live then ep.mailbox_id else v_utilts_mailbox_id end,
        is_production_route=true, actor_setting_id=r.sender_settings_id,
        smtp_to=v_platform.communication_address, receiver_email=v_platform.communication_address,
        transport_security_mode='unencrypted', updated_at=v_now
       where ep.company_id=r.company_id and ep.id=v_route_profile_id and ep.communication_route_id=v_comm_route_id
         and (ep.mailbox is distinct from v_utilts_mailbox or (not v_utilts_live and ep.mailbox_id is null) or ep.is_production_route is null
           or ep.actor_setting_id is null or ep.smtp_to is null or ep.receiver_email is null or ep.transport_security_mode is null);
    else
    -- ---- communication_routes ----$new$),
   ($old$    -- ---- company_market_party_routes ----$old$,
    $new$    end if;
    -- ---- company_market_party_routes ----$new$),
   ($old$          'materialized_from', 'gridex_materialize_company_operational_routes'
        ),
        v_now,
        v_now
      ) returning id into v_route_profile_id;$old$,
    $new$          'materialized_from', 'gridex_materialize_company_operational_routes'
        ) || case when v_registry_utilts then jsonb_build_object('receiver_subaddress_status','not_required_confirmed') else '{}'::jsonb end,
        v_now,
        v_now
      ) returning id into v_route_profile_id;$new$),
   ($old$    -- ---- Postcheck ----$old$,
    $new$    if v_registry_utilts and gridex_ediel_readiness.legacy_utilts_pair_v1(
      r.company_id,r.grid_owner_id,r.platform_actor_route_id,v_platform.actor_id,v_receiver_ediel_id,
      v_comm_route_id,v_route_profile_id,true) is not true then
      raise exception 'UTILTS-vägen ändrades under kontrollen' using errcode='40001';
    end if;
    -- ---- Postcheck ----$new$),
   ($old$      and coalesce(gr.message_code, '') = coalesce(v_message_code, '')
      and gr.environment = v_env$old$,
    $new$      and coalesce(gr.message_code, '') = coalesce(v_message_code, '')
      and gr.environment = v_env
      and (not v_registry_utilts or gr.sender_settings_id=r.sender_settings_id)$new$),
   ($old$    -- ---- Repair null-route outbound rows ----$old$,
    $new$    -- Reparationen gäller Z01. En ny UTILTS-väg får aldrig ta över de ärendena.
    if not v_registry_utilts then
    -- ---- Repair null-route outbound rows ----$new$),
   ($old$    -- ---- Audit log success ----$old$,
    $new$    end if;
    -- ---- Audit log success ----$new$),
   ($old$      ) returning id into v_comm_route_id;
    else
      update public.communication_routes$old$,
    $new$      ) returning id into v_comm_route_id;
    elsif v_registry_utilts then
      raise exception 'UTILTS-vägen ändrades under kontrollen' using errcode='40001';
    else
      update public.communication_routes$new$),
   ($old$        default_message_version, mailbox, encryption_mode, transport_type,$old$,
    $new$        default_message_version, mailbox, mailbox_id, is_production_route, encryption_mode, transport_type,
        transport_security_mode, receiver_email, smtp_to, actor_setting_id,$new$),
   ($old$        null,
        case when upper(coalesce(r.message_family, '')) = 'PRODAT' or (upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR') then 'smime' else 'none' end,
        'smtp',$old$,
    $new$        case when v_registry_utilts then v_utilts_mailbox end,
        case when v_registry_utilts and not v_utilts_live then v_utilts_mailbox_id end,
        case when v_registry_utilts then true end,
        case when upper(coalesce(r.message_family, '')) = 'PRODAT' then 'smime' else 'none' end,
        'smtp',
        case when v_registry_utilts then 'unencrypted' end,
        case when v_registry_utilts then v_platform.communication_address end,
        case when v_registry_utilts then v_platform.communication_address end,
        case when v_registry_utilts then r.sender_settings_id end,$new$),
   ($old$      ) returning id into v_route_profile_id;
    else
      update public.ediel_route_profiles$old$,
    $new$      ) returning id into v_route_profile_id;
    elsif v_registry_utilts then
      raise exception 'UTILTS-vägen ändrades under kontrollen' using errcode='40001';
    else
      update public.ediel_route_profiles$new$),
   ($old$        transport_type = 'smtp',
        encryption_mode = case when upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR' then 'smime' else ediel_route_profiles.encryption_mode end,
        transport_security_mode = case when upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR' and lower(btrim(ediel_route_profiles.transport_security_mode)) in ('unencrypted', 'none', 'plain') then 'required_encrypted' else ediel_route_profiles.transport_security_mode end,
        allow_unencrypted_production = ediel_route_profiles.allow_unencrypted_production and not (upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR'),
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object($old$,
    $new$        transport_type = 'smtp',
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object($new$),
   ($old$      ) returning id into v_company_party_route_id;
    else
      update public.company_market_party_routes$old$,
    $new$      ) returning id into v_company_party_route_id;
    elsif v_registry_utilts then
      raise exception 'UTILTS-vägen ändrades under kontrollen' using errcode='40001';
    else
      update public.company_market_party_routes$new$)
 ) AS changes(src,dst) LOOP
  IF cardinality(string_to_array(definition,change.src))<>2
   THEN RAISE EXCEPTION 'Oväntad text i %',target USING ERRCODE='55000'; END IF;
  definition:=replace(definition,change.src,change.dst);
 END LOOP;
 EXECUTE definition;
END $migration$;

COMMIT;
