-- En nätägare som byter adress får sin nya väg skapad och öppnad av samma kontroll som en ny nätägare. Tidigare
-- hindrade bolagets gamla väg den nya. Undantaget gäller bara när registret har samma aktör och Ediel-id på båda
-- raderna, den gamla raden väntar på prövning och saknas i aktörens aktuella fil, och den nya är verifierad.
-- Alla övriga villkor är oförändrade. En väg som någon har stängt för hand öppnas eller ersätts inte.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_readiness.moved_registry_route_v1(p public.ediel_route_profiles,p_new uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT p.environment='production' AND NOT p.metadata ? 'quarantineReason' AND ((p.is_enabled AND p.is_active IS TRUE) OR p.metadata ? 'movedToPlatformActorRouteId')
  AND EXISTS(SELECT FROM public.platform_actor_routes n JOIN public.platform_actor_routes o ON o.actor_id=n.actor_id AND o.id<>n.id
    AND o.environment=n.environment AND o.registry_market=n.registry_market AND o.message_family=n.message_family
    AND o.party_id=n.party_id AND o.interchange_party_id=n.interchange_party_id
   JOIN public.platform_market_actors a ON a.id=n.actor_id
   JOIN gridex_registry_import.market_current m ON m.actor_id=n.actor_id AND m.market=n.registry_market
   JOIN gridex_registry_import.route_market_current c ON c.route_id=n.id AND c.source_sha256=m.source_sha256
  WHERE n.id=p_new AND o.id::text=p.metadata->>'platform_actor_route_id' AND n.environment='production' AND n.registry_market='EL'
   AND n.is_verified AND n.status='active' AND n.auto_send_allowed AND p.receiver_ediel_id=n.interchange_party_id
   AND CASE WHEN p.message_family='EDIEL_ACK' THEN p.metadata->>'replyFamily' ELSE p.message_family END=n.message_family
   AND lower(btrim(o.communication_address)) IS DISTINCT FROM lower(btrim(n.communication_address))
   AND o.status='needs_review' AND NOT o.is_verified AND NOT o.auto_send_allowed
   AND NOT EXISTS(SELECT FROM gridex_registry_import.route_market_current x WHERE x.route_id=o.id AND x.source_sha256=m.source_sha256))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.moved_registry_route_v1(public.ediel_route_profiles,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
 targets regprocedure:='gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)'::regprocedure;
 opener regprocedure:='public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb)'::regprocedure;
 reply regprocedure:='gridex_ediel_readiness.open_verified_grid_owner_reply_v1(uuid,uuid,uuid,text,jsonb)'::regprocedure;
 pair regprocedure:='gridex_ediel_readiness.legacy_utilts_pair_v1(uuid,uuid,uuid,uuid,text,uuid,uuid,boolean)'::regprocedure;
 change record; body text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  -- Den gamla vägen, dess kanal och dess koppling hindrar inte den nya.
  (1,targets,'x.id IS DISTINCT FROM peer.profile_id)',
   'x.id IS DISTINCT FROM peer.profile_id AND NOT gridex_ediel_readiness.moved_registry_route_v1(x,r.id))'),
  (2,targets,'OR (x.grid_owner_id=g.id AND (x.supported_payload_version=family OR x.supported_message_families ? family))))',
   'OR (x.grid_owner_id=g.id AND (x.supported_payload_version=family OR x.supported_message_families ? family)))
       AND NOT EXISTS(SELECT FROM public.ediel_route_profiles old WHERE old.company_id=company.id AND old.communication_route_id=x.id
        AND old.message_family=family AND gridex_ediel_readiness.moved_registry_route_v1(old,r.id)))'),
  (3,targets,'AND x.id IS DISTINCT FROM peer.mapping_id)',
   'AND x.id IS DISTINCT FROM peer.mapping_id
       AND NOT EXISTS(SELECT FROM public.ediel_route_profiles old WHERE old.company_id=company.id AND old.id=x.route_profile_id
        AND old.message_family=family AND gridex_ediel_readiness.moved_registry_route_v1(old,r.id)))'),
  -- Den gamla vägen och dess kvittensväg stängs i samma steg som den nya öppnas. Går öppnandet inte igenom är allt orört.
  (4,opener,E' IF v_meter THEN\n  IF gridex_ediel_readiness.verified_grid_owner_meter_v1(',
   $new$ IF v_live THEN
  WITH moved AS (UPDATE public.ediel_route_profiles p SET is_enabled=false,is_production_ready=false,production_mode='disabled',
     metadata=p.metadata||jsonb_build_object('movedToPlatformActorRouteId',v_registry),updated_at=clock_timestamp()
    WHERE p.company_id=p_company_id AND p.id<>v_profile AND p.is_enabled AND gridex_ediel_readiness.moved_registry_route_v1(p,v_registry)
     AND ((p.message_family=v_family AND p.actor_setting_id=v_setting) OR p.message_family='EDIEL_ACK')
    RETURNING p.id,p.communication_route_id),
   mapping AS (UPDATE public.company_market_party_routes m SET active=false,updated_at=clock_timestamp() FROM moved
    WHERE m.company_id=p_company_id AND m.route_profile_id=moved.id AND m.active RETURNING m.id)
  UPDATE public.communication_routes r SET is_active=false,updated_at=clock_timestamp() FROM moved
   WHERE r.company_id=p_company_id AND r.id=moved.communication_route_id AND r.is_active;
 END IF;
 IF v_meter THEN
  IF gridex_ediel_readiness.verified_grid_owner_meter_v1($new$),
  (5,reply,'IS NOT DISTINCT FROM t.subaddress) THEN RETURN false; END IF;',
   'IS NOT DISTINCT FROM t.subaddress AND NOT gridex_ediel_readiness.moved_registry_route_v1(x,p_registry)) THEN RETURN false; END IF;'),
  -- Mätvärden kräver ett enda par. En stängd väg till den gamla adressen är inte ett andra par.
  (6,pair,'cr.supported_message_families ? ''UTILTS'')))',
   'cr.supported_message_families ? ''UTILTS'')))
    AND NOT EXISTS(SELECT FROM public.ediel_route_profiles old WHERE old.company_id=p_company AND old.communication_route_id=cr.id
     AND NOT cr.is_active AND NOT old.is_enabled AND gridex_ediel_readiness.moved_registry_route_v1(old,p_registry))'),
  (7,pair,'(ep.message_family=''UTILTS'' AND ep.receiver_ediel_id=p_receiver))))',
   '(ep.message_family=''UTILTS'' AND ep.receiver_ediel_id=p_receiver))))
    AND (NOT ep.is_enabled AND gridex_ediel_readiness.moved_registry_route_v1(ep,p_registry)) IS NOT TRUE'),
  (8,pair,'WHERE m.company_id=p_company',
   'WHERE m.company_id=p_company AND NOT EXISTS(SELECT FROM public.ediel_route_profiles old WHERE old.company_id=p_company AND old.id=m.route_profile_id
     AND NOT m.active AND NOT old.is_enabled AND gridex_ediel_readiness.moved_registry_route_v1(old,p_registry))')
 ) x(n,target,old_text,new_text) ORDER BY n LOOP
  body:=pg_get_functiondef(change.target);
  IF cardinality(string_to_array(body,change.old_text))<>2 THEN RAISE EXCEPTION 'moved_grid_owner_route_predecessor_required:%',change.n; END IF;
  EXECUTE replace(body,change.old_text,change.new_text);
 END LOOP;
END $patch$;
COMMIT;
