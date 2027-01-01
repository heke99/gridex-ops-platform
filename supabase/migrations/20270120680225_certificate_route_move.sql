-- Ett certifikat kan peka på nätägarens gamla väg fast den nya vägen i det
-- publicerade registret är densamma: samma aktör, Ediel-id, adress och
-- underadress. En superadministratör får då flytta kopplingen till den nya
-- vägen efter granskning. Den gamla kopplingen sparas i ett oföränderligt
-- kvitto och i granskningsloggen. Certifikatet, vägarna och sändrätten ändras
-- inte. Alla andra avvikelser visas bara, med vad som behöver göras.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.certificate_route_moves (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 actor_id uuid NOT NULL, to_route_id uuid NOT NULL,
 evidence_sha256 text NOT NULL UNIQUE CHECK(evidence_sha256 ~ '^[0-9a-f]{64}$'),
 certificates jsonb NOT NULL CHECK(jsonb_typeof(certificates)='array' AND jsonb_array_length(certificates) BETWEEN 1 AND 16),
 moved_by uuid NOT NULL, moved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_certificate_trust.certificate_route_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.certificate_route_moves FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.certificate_route_moves FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_move BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.certificate_route_moves
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

-- Underlaget för en flytt, eller NULL när något villkor inte är uppfyllt.
CREATE FUNCTION gridex_certificate_trust.certificate_route_move_state_v1(p_company uuid,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE hit record; plan uuid; own record;
BEGIN
 SELECT x.* INTO hit FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company) x WHERE x.family='PRODAT';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT s.plan_id INTO plan FROM gridex_registry_import.electricity_sources s ORDER BY s.file_time DESC LIMIT 1;
 IF gridex_registry_import.published_route_hold_v1(p_company,hit.route_id,hit.owner_id,plan) IS NOT NULL THEN RETURN NULL; END IF;
 -- Varje gällande certifikat ska höra till samma aktör och sakna spärr.
 PERFORM gridex_certificate_trust.require_existing_inventory_v1(hit.actor_id,p_receiver);
 SELECT jsonb_agg(jsonb_build_object('id',c.id,'fingerprintSha256',lower(replace(c.fingerprint_sha256,':','')),
    'fromRouteId',o.id,'metadata',c.metadata) ORDER BY c.id) FILTER (WHERE k.old<>hit.route_id::text) moves,
  coalesce(bool_and(c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp()
   AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
   AND k.kinds='string' AND k.variants=1 AND o.id IS NOT NULL) FILTER (WHERE k.old IS DISTINCT FROM hit.route_id::text),false) clear
 INTO own FROM public.platform_actor_certificates c
 CROSS JOIN LATERAL (SELECT min(c.metadata->>n) old,count(DISTINCT c.metadata->n) variants,string_agg(DISTINCT jsonb_typeof(c.metadata->n),',') kinds
   FROM unnest(ARRAY['routeId','route_id']) n WHERE c.metadata ? n) k
 LEFT JOIN public.platform_actor_routes o ON o.id::text=k.old AND o.actor_id=hit.actor_id AND o.party_id=p_receiver
   AND o.interchange_party_id=p_receiver AND o.environment='production' AND o.message_family='PRODAT' AND o.status<>'blocked'
   AND lower(btrim(o.communication_address))=hit.address AND nullif(btrim(o.subaddress),'') IS NOT DISTINCT FROM hit.subaddress
 WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production' AND c.purpose='encryption'
  AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND (c.valid_to IS NULL OR c.valid_to>clock_timestamp())
  AND NOT gridex_certificate_trust.empty_certificate_row_v1(c) AND k.variants>0;
 IF own.clear IS NOT TRUE OR jsonb_array_length(own.moves) NOT BETWEEN 1 AND 16 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('actorId',hit.actor_id,'routeId',hit.route_id,'moves',own.moves,'key',encode(sha256(convert_to(
  jsonb_build_array('gridex/certificate-route-move/v1',p_receiver,hit.actor_id,hit.owner_id,hit.route_id,hit.address,hit.subaddress,plan,own.moves)::text,'UTF8')),'hex'));
EXCEPTION WHEN SQLSTATE 'GX274' OR data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION public.ediel_certificate_route_reviews_v1(p_actor_user_id uuid,p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE item record; state jsonb; moves jsonb:='[]'; reviews jsonb;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF p_company_id IS NULL THEN RETURN NULL; END IF;
 FOR item IN SELECT DISTINCT r.party_id receiver FROM public.platform_actor_routes r
   JOIN public.platform_actor_certificates c ON c.actor_id=r.actor_id AND c.ediel_id=r.party_id
    AND c.environment='production' AND c.purpose='encryption' AND c.status IN ('valid','expires_soon')
   WHERE r.environment='production' AND r.message_family='PRODAT' AND r.registry_market='EL' AND r.status='active' AND r.is_verified
    AND EXISTS(SELECT FROM unnest(ARRAY['routeId','route_id']) k WHERE c.metadata ? k AND c.metadata->>k<>r.id::text)
    AND NOT EXISTS(SELECT FROM public.ediel_certificates e WHERE e.owner_ediel_id=r.party_id AND e.company_id IS NULL
      AND e.environment='production' AND e.usage='outbound_recipient')
   ORDER BY 1
 LOOP
  state:=gridex_certificate_trust.certificate_route_move_state_v1(p_company_id,item.receiver);
  IF state IS NOT NULL THEN moves:=moves||jsonb_build_object('receiverEdielId',item.receiver,'key',state->'key',
    'certificates',jsonb_array_length(state->'moves')); END IF;
 END LOOP;
 -- Vägar i det publicerade registret som inte har kunnat verifieras. Samma två
 -- frågor som verifieringen av importerade nätägare ställer: finns en kopia av
 -- nätägaren, och stämmer den sparade adressen med registrets?
 SELECT coalesce(jsonb_agg(jsonb_build_object('receiverEdielId',q.receiver,'problem',q.problem) ORDER BY q.receiver),'[]') INTO reviews
 FROM (SELECT r.party_id receiver,CASE
    WHEN EXISTS(SELECT FROM public.grid_owners x WHERE x.id<>g.id AND x.company_id IS NULL AND x.environment='production'
      AND (x.platform_market_actor_id=a.id OR lower(btrim(x.ediel_id))=r.party_id
       OR nullif(translate(a.org_number,' -',''),'') IN (translate(x.org_number,' -',''),translate(x.organization_number,' -',''))
       OR public.gridex_grid_owner_name_key(x.name)=public.gridex_grid_owner_name_key(a.name))) THEN 'duplicate'
    WHEN nullif(btrim(g.communication_email),'') IS NOT NULL AND lower(g.communication_email) IS DISTINCT FROM lower(r.communication_address)
     THEN CASE WHEN nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND g.default_prodat_subaddress IS DISTINCT FROM r.subaddress
      THEN 'address_and_subaddress' ELSE 'address' END
    WHEN nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND g.default_prodat_subaddress IS DISTINCT FROM r.subaddress THEN 'subaddress' END problem
   FROM public.platform_actor_routes r JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active'
   JOIN public.grid_owners g ON g.platform_market_actor_id=a.id AND g.ediel_id=r.party_id AND g.company_id IS NULL AND g.environment='production'
   WHERE r.environment='production' AND r.message_family='PRODAT' AND r.registry_market='EL' AND r.status='needs_review' AND NOT r.is_verified
    AND EXISTS(SELECT FROM gridex_registry_import.route_market_current m WHERE m.route_id=r.id)
    AND EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=a.id AND c.ediel_id=r.party_id
      AND c.environment='production' AND c.purpose='encryption' AND c.status IN ('valid','expires_soon'))) q
 WHERE q.problem IS NOT NULL;
 RETURN jsonb_build_object('moves',moves,'reviews',reviews);
END $$;

CREATE FUNCTION public.ediel_certificate_route_move_v1(p_actor_user_id uuid,p_company_id uuid,p_receiver text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE state jsonb; receipt uuid; n integer;
BEGIN
 -- Samma ordning som registerimporten: först det gemensamma låset, sedan tabellerna.
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$' AND p_key ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'certificate_route_move_scope_required'; END IF;
 -- Ett upprepat klick ger samma kvitto och ändrar inget.
 SELECT m.id INTO receipt FROM gridex_certificate_trust.certificate_route_moves m WHERE m.evidence_sha256=p_key AND m.receiver_ediel_id=p_receiver;
 IF FOUND THEN RETURN jsonb_build_object('receiptId',receipt,'receiverEdielId',p_receiver); END IF;
 LOCK TABLE public.platform_actor_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE public.platform_actor_routes,public.grid_owners IN SHARE MODE NOWAIT;
 state:=gridex_certificate_trust.certificate_route_move_state_v1(p_company_id,p_receiver);
 IF state->>'key' IS DISTINCT FROM p_key THEN RAISE EXCEPTION 'certificate_route_move_changed'; END IF;
 UPDATE public.platform_actor_certificates c SET updated_at=clock_timestamp(),metadata=c.metadata
   ||CASE WHEN c.metadata ? 'routeId' THEN jsonb_build_object('routeId',state->'routeId') ELSE '{}' END
   ||CASE WHEN c.metadata ? 'route_id' THEN jsonb_build_object('route_id',state->'routeId') ELSE '{}' END
   ||jsonb_build_object('previousRouteId',v->'fromRouteId')
 FROM jsonb_array_elements(state->'moves') v WHERE c.id::text=v->>'id';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>jsonb_array_length(state->'moves') THEN RAISE EXCEPTION 'certificate_route_move_changed'; END IF;
 INSERT INTO gridex_certificate_trust.certificate_route_moves(receiver_ediel_id,actor_id,to_route_id,evidence_sha256,certificates,moved_by)
 SELECT p_receiver,(state->>'actorId')::uuid,(state->>'routeId')::uuid,p_key,jsonb_agg(v-'metadata' ORDER BY v->>'id'),p_actor_user_id
 FROM jsonb_array_elements(state->'moves') v RETURNING id INTO receipt;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,actor_type,request_id,correlation_id,resource_type,resource_id)
 SELECT NULL,p_actor_user_id,'platform_actor_certificates',receipt::text,'certificate_route_moved',
  jsonb_build_object('receiverEdielId',p_receiver,'toRouteId',m.to_route_id,'certificates',m.certificates,'evidenceSha256',p_key),
  'user',gen_random_uuid()::text,receipt::text,'platform_actor_certificates',receipt::text
 FROM gridex_certificate_trust.certificate_route_moves m WHERE m.id=receipt;
 RETURN jsonb_build_object('receiptId',receipt,'receiverEdielId',p_receiver);
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.certificate_route_move_state_v1(uuid,text),
 public.ediel_certificate_route_reviews_v1(uuid,uuid),public.ediel_certificate_route_move_v1(uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_certificate_route_reviews_v1(uuid,uuid),
 public.ediel_certificate_route_move_v1(uuid,uuid,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
