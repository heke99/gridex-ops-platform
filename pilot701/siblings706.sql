-- Endast lokalt försök efter strict.sql på 699dced02.
-- Samma källrad, tre skilda användningar. En olöst bindning utesluter alla.
DO $siblings$
DECLARE
  periods CONSTANT jsonb := gridex_ediel_rules.current_edition()
    #> '{regler,PRODAT-MOTT-311-KOD,perioder}';
  supplier_ref CONSTANT text := periods #>> '{0,params,tillatna,0}';
  service_ref CONSTANT text := periods #>> '{0,params,tillatna,1}';
  body text := pg_get_functiondef('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)'::regprocedure);
  writer text := pg_get_functiondef('public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb)'::regprocedure);
  anchor text;
  suffix text;
BEGIN
  IF jsonb_array_length(periods) IS DISTINCT FROM 2
     OR (periods #> '{0,params,tillatna}') IS DISTINCT FROM (periods #> '{1,params,tillatna}')
     OR encode(sha256(convert_to(supplier_ref || '|' || service_ref, 'UTF8')), 'hex')
        IS DISTINCT FROM 'dc922d332e11b124ad8e9aaadea2be70170cf46c6d286fa0cf2ee80018bb1cb9'
  THEN RAISE EXCEPTION 'prodat_role_references_changed'; END IF;
  LOCK TABLE public.ediel_route_profiles IN ACCESS EXCLUSIVE MODE;
  ALTER TABLE public.ediel_route_profiles DROP CONSTRAINT ediel_route_profiles_platform_actor_role_excl;
  EXECUTE replace(replace($ddl$
ALTER TABLE public.ediel_route_profiles ADD CONSTRAINT ediel_route_profiles_platform_actor_role_excl
 EXCLUDE USING gist (
   company_id WITH =, (metadata->>'platform_actor_route_id') WITH =,
   environment WITH =, (coalesce(message_family,'')) WITH =,
   (CASE WHEN environment='production' AND message_family='PRODAT'
       AND actor_setting_id::text=metadata->>'sender_settings_id'
       AND metadata->>'platform_market_actor_id' IS NOT NULL AND metadata->>'sourceSha256' ~ '^[0-9a-f]{64}$'
     THEN CASE
       WHEN application_reference=@supplier_ref@ AND message_code='Z01' THEN int4range(0,1)
       WHEN application_reference=@supplier_ref@ AND message_code='Z03' THEN int4range(1,2)
       WHEN application_reference=@service_ref@ AND (message_code IS NULL OR message_code IN ('Z13','Z18')) THEN int4range(2,3)
       ELSE int4range(0,3) END
     ELSE int4range(0,3) END) WITH &&
 ) WHERE (metadata ? 'platform_actor_route_id');
$ddl$, '@supplier_ref@', quote_literal(supplier_ref)), '@service_ref@', quote_literal(service_ref));

  -- Samla samtliga verifierade syskon i en rad. Dubbla bevis för en
  -- profil, kanal eller koppling stoppar hela källraden.
  anchor:='SELECT p.id AS profile_id,cr.id AS channel_id,m.id AS mapping_id';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 peer columns'; END IF;
  body:=replace(body,anchor,$ids$
     SELECT array_agg(p.id) AS profile_id,array_agg(cr.id) AS channel_id,array_agg(m.id) AS mapping_id,
       count(*)<=2 AND count(*)=count(DISTINCT p.id) AND count(*)=count(DISTINCT cr.id)
       AND count(*)=count(DISTINCT m.id) AS unique_links,
       bool_or(st.id=setting.id) AS same_setting
$ids$);

  -- Den enda nya kombinationen inom en roll gäller efter driftstart.
  -- Kontroll av förberedda profiler och val av första väg är oförändrade.
  -- Den befintliga kontrollen av bevis, mottagare, certifikat och källa
  -- nedanför denna JOIN gäller varje syskon, också ett på samma kort.
  anchor:='AND st.id<>setting.id AND st.environment=''production'' AND st.is_active';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 actor join'; END IF;
  body:=replace(body,anchor,$same$
      AND st.environment='production' AND st.is_active
      AND (st.id<>setting.id OR (
        live AND p_check_profile IS NULL AND st.id=setting.id AND role_key='supplier' AND family='PRODAT'
        AND cap->'ready'='true' AND cap->'missing'='[]' AND cap->'codes' ?& ARRAY['Z01','Z03']
        AND cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))
        AND applications->'Z01' ? st.application_reference AND applications->'Z03' ? st.application_reference
        AND p.message_code='Z01' AND p.production_mode='live' AND p.is_production_ready
        AND p.sender_subaddress IS NOT DISTINCT FROM sender_sub AND p.sender_sub_address IS NOT DISTINCT FROM sender_sub
        AND coalesce(lower(btrim(p.mailbox)),v_mailbox)=v_mailbox
        AND (p.mailbox_id IS NULL OR EXISTS (SELECT FROM public.ediel_mailboxes box
          WHERE box.id=p.mailbox_id AND box.environment='production' AND box.is_active
            AND lower(btrim(box.email_address))=v_mailbox AND (box.company_id=company.id
             OR (box.company_id IS NULL AND box.is_shared_platform_mailbox))))
        AND EXISTS(SELECT FROM public.audit_logs opened WHERE opened.company_id=company.id
          AND opened.entity_type='ediel_route_profile' AND opened.entity_id=p.id::text
          AND opened.action='verified_grid_owner_route_opened'
          AND opened.metadata->>'platformActorRouteId'=r.id::text
          AND opened.metadata->>'communicationRouteId'=p.communication_route_id::text
          AND opened.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text)))
$same$);
  anchor:='role_key=''esco'' AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)=''supplier''';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 peer role'; END IF;
  body:=replace(body,anchor,$role$
        ((role_key='esco' AND st.id<>setting.id) OR (role_key='supplier' AND st.id=setting.id AND p.message_code='Z01'))
        AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'$role$);

  FOREACH suffix IN ARRAY ARRAY['profile_id','channel_id','mapping_id'] LOOP
    anchor:='x.id IS DISTINCT FROM peer.'||suffix;
    IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 peer %',suffix; END IF;
    body:=replace(body,anchor,'x.id <> ALL(coalesce(peer.'||suffix||',ARRAY[]::uuid[]))');
  END LOOP;
  anchor:='own.id IS DISTINCT FROM peer.profile_id';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 own'; END IF;
  body:=replace(body,anchor,'own.id <> ALL(coalesce(peer.profile_id,ARRAY[]::uuid[]))');
  anchor:='WHERE (p_route_id IS NULL OR r.id=p_route_id) AND r.matches=1 AND r.auto_send_allowed';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION '706 target'; END IF;
  body:=replace(body,anchor,anchor||$fresh$
     AND peer.unique_links IS TRUE
     AND (peer.same_setting IS NOT TRUE OR own.id IS NULL)
$fresh$);

  -- Lås också den aktiva Z01-profilen på det egna kortet före samma
  -- exakta återuppslag som i 79196. Ta inga övriga lås ur ordning.
  anchor:='AND p.metadata->>''platform_actor_route_id''=v_registry::text AND p.actor_setting_id<>v_setting';
  IF cardinality(string_to_array(writer,anchor))<>2 THEN RAISE EXCEPTION '706 lock'; END IF;
  writer:=replace(writer,anchor,$lock$
    AND p.metadata->>'platform_actor_route_id'=v_registry::text
    AND (p.actor_setting_id<>v_setting OR (v_live AND v_code='Z03'
     AND p.actor_setting_id=v_setting AND p.message_code='Z01'))
$lock$);
  EXECUTE body;
  EXECUTE writer;
END $siblings$;
