-- Samma EL-källa och nätägarkontroller som för nya vägar.
-- Endast funktionsdefinitioner. Inga befintliga vägar ändras vid installationen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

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
    AND nullif(x.subaddress,'') IS NULL AND (x.valid_from IS NULL OR x.valid_from<=current_date)
    AND (x.valid_to IS NULL OR x.valid_to>=current_date)
    AND (x.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(x.application_reference))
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
 network boolean:=false; intended public.ediel_route_profiles%rowtype;$new$),
   ($old$ wire:=source->'wire';$old$,
    $new$ wire:=source->'wire';
 IF source->'roles' ? 'grid_owner' THEN
  LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.platform_actor_import_issues IN SHARE MODE;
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
    OR EXISTS(SELECT FROM public.company_market_party_routes m WHERE m.company_id=p_company_id
      AND (m.route_profile_id=p.id OR m.communication_route_id=r.id OR m.platform_actor_route_id=registry_id)
      AND (m.active IS NOT TRUE OR m.route_profile_id IS DISTINCT FROM p.id OR m.communication_route_id IS DISTINCT FROM r.id
        OR m.platform_actor_route_id IS DISTINCT FROM registry_id OR m.market_party_id::text IS DISTINCT FROM source->>'actorId'
        OR m.environment IS DISTINCT FROM 'production' OR m.message_family IS DISTINCT FROM 'UTILTS'))
   THEN blockers:=blockers||'registry_route_not_verified'::text; END IF;
  -- Kontrollera precis det par som ska godkännas. Inga intyg eller certifikatsvillkor skrivs över.
  intended:=p;
  intended.is_enabled:=true;
  intended.transport_security_mode:='unencrypted';
  intended.security_policy_status:='approved';
  intended.application_reference:=nullif(wire->>'applicationReference','');
  IF gridex_registry_import.utilts_request_application_v1(p.application_reference) THEN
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
 ELSIF NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p_certificate_id AND (c.company_id=p_company_id OR (c.company_id IS NULL AND c.scope='platform_shared'))$new$),
   ($old$  application_reference=NULL,message_code=CASE WHEN btrim(message_code) IN ('E66','S02') THEN NULL ELSE message_code END,
  business_code=CASE WHEN btrim(business_code) IN ('E66','S02') THEN NULL ELSE business_code END,encryption_mode='smime',certificate_required=true,allow_unencrypted_production=false,
  transport_security_mode=CASE WHEN lower(btrim(transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE transport_security_mode END,$old$,
    $new$  application_reference=CASE WHEN network THEN intended.application_reference END,message_code=CASE WHEN btrim(message_code) IN ('E66','S02') THEN NULL ELSE message_code END,
  business_code=CASE WHEN btrim(business_code) IN ('E66','S02') THEN NULL ELSE business_code END,
  encryption_mode=CASE WHEN network THEN 'none' ELSE 'smime' END,certificate_required=NOT network,allow_unencrypted_production=false,
  smtp_to=CASE WHEN network THEN intended.smtp_to ELSE smtp_to END,
  transport_security_mode=CASE WHEN network THEN 'unencrypted' WHEN lower(btrim(transport_security_mode)) IN ('unencrypted','none','plain') THEN 'required_encrypted' ELSE transport_security_mode END,$new$),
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
  v_verified_utilts boolean;$new$),
   ($old$    if p_dry_run then$old$,
    $new$    if v_registry_utilts then
      v_utilts_source := gridex_registry_import.route_source_v1(r.platform_actor_route_id);
      if not p_dry_run then
        lock table public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
          public.platform_actor_import_issues in share mode;
        perform 1 from public.ediel_production_state st where st.company_id=r.company_id for update;
      end if;
      v_verified_utilts := v_sender_ediel_id ~ '^[0-9]{5}$' and v_sender_ediel_id <> v_receiver_ediel_id
        and v_receiver_ediel_id=r.grid_owner_ediel_id and coalesce(v_message_code,'E73')='E73'
        and v_utilts_source->>'actorId'=v_platform.actor_id::text
        and v_application_reference is not distinct from nullif(v_utilts_source#>>'{wire,applicationReference}','')
        and gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(
          r.company_id,r.grid_owner_id,r.platform_actor_route_id,v_receiver_ediel_id,v_platform.communication_address,v_utilts_source);
      -- En äldre väg omprövas för sig, aldrig genom att skriva över den eller skapa en ny bredvid.
      if v_verified_utilts is not true or exists (
        select from public.communication_routes cr where cr.company_id=r.company_id
        and (cr.auth_config->>'platform_actor_route_id'=r.platform_actor_route_id::text
          or (cr.environment_type='production' and cr.route_scope='meter_values'
            and (cr.grid_owner_id=r.grid_owner_id or cr.counterparty_ediel_id=v_receiver_ediel_id)))
      ) or exists (
        select from public.ediel_route_profiles ep where ep.company_id=r.company_id and ep.environment='production'
        and (ep.metadata->>'platform_actor_route_id'=r.platform_actor_route_id::text
          or (ep.message_family='UTILTS' and ep.receiver_ediel_id=v_receiver_ediel_id))
      ) or exists (
        select from public.company_market_party_routes mp where mp.company_id=r.company_id
        and (mp.platform_actor_route_id=r.platform_actor_route_id or mp.metadata->>'platform_actor_route_id'=r.platform_actor_route_id::text
          or (mp.market_party_id=v_platform.actor_id and mp.message_family='UTILTS' and coalesce(mp.environment,mp.metadata->>'environment')='production'))
      ) then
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
   ($old$      ) returning id into v_comm_route_id;
    else
      update public.communication_routes$old$,
    $new$      ) returning id into v_comm_route_id;
    elsif v_registry_utilts then
      raise exception 'UTILTS-vägen ändrades under kontrollen' using errcode='40001';
    else
      update public.communication_routes$new$),
   ($old$        default_message_version, mailbox, encryption_mode, transport_type,$old$,
    $new$        default_message_version, mailbox, encryption_mode, transport_type,
        transport_security_mode, receiver_email, smtp_to,$new$),
   ($old$        case when upper(coalesce(r.message_family, '')) = 'PRODAT' or (upper(coalesce(r.message_family, '')) = 'UTILTS' and v_env = 'production' and upper(coalesce(v_message_code, '')) <> 'ERR') then 'smime' else 'none' end,
        'smtp',$old$,
    $new$        case when upper(coalesce(r.message_family, '')) = 'PRODAT' then 'smime' else 'none' end,
        'smtp',
        case when v_registry_utilts then 'unencrypted' end,
        case when v_registry_utilts then v_platform.communication_address end,
        case when v_registry_utilts then v_platform.communication_address end,$new$),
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
