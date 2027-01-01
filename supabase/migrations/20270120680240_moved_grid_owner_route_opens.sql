-- En registerrad som ersatts av en ny, till en ny eller samma adress, ska inte lämna bolagets väg kvar på den gamla.
-- Den nya vägen skapas och öppnas av samma kontroll som för en ny nätägare och den gamla stängs i samma steg.
-- Undantaget gäller bara när registret har samma aktör, Ediel-id och familj på båda raderna, den gamla väntar på
-- prövning och saknas i aktörens aktuella fil, och den nya är verifierad och får sändas till. En gammal rad utan
-- marknad räknas som el, om inget i den säger gas. En väg som någon har stängt för hand öppnas eller ersätts inte.
-- En mätvärdesväg som systemet spärrade för PRODAT:s referens förblir stängd men hindrar inte den nya vägen.
-- Varje väg som inte kan flyttas redovisas med skäl.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_readiness.moved_registry_route_v1(p public.ediel_route_profiles,p_new uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
 -- En väg som systemet redan har stängt vid ett adressbyte är historik, även när nätägaren går tillbaka till samma registerrad.
 SELECT (p.environment='production' AND p.metadata ? 'movedToPlatformActorRouteId' AND NOT p.is_enabled AND NOT p.is_production_ready
   AND (p.message_family='UTILTS' OR NOT p.metadata ? 'quarantineReason')
   AND EXISTS(SELECT FROM public.platform_actor_routes n WHERE n.id=p_new AND n.environment='production' AND n.registry_market='EL'
    AND n.is_verified AND n.status='active' AND n.auto_send_allowed AND p.receiver_ediel_id=n.party_id
    AND CASE WHEN p.message_family='EDIEL_ACK' THEN p.metadata->>'replyFamily' ELSE p.message_family END=n.message_family))
 OR (p.environment='production'
  AND CASE WHEN p.metadata ? 'movedToPlatformActorRouteId' THEN NOT p.metadata ? 'quarantineReason' OR p.message_family='UTILTS'
   WHEN p.metadata ? 'quarantineReason' THEN p.message_family='UTILTS' AND NOT p.is_enabled AND NOT p.is_production_ready
    AND p.metadata->>'quarantineReason'='legacy_utilts_route_contains_prodat_application_reference'
   ELSE p.is_enabled AND p.is_active IS TRUE END
  AND EXISTS(SELECT FROM public.platform_actor_routes n JOIN public.platform_actor_routes o ON o.actor_id=n.actor_id AND o.id<>n.id
    AND o.environment=n.environment AND o.message_family=n.message_family AND n.party_id=n.interchange_party_id
    AND coalesce(o.party_id,o.interchange_party_id)=n.party_id AND coalesce(o.interchange_party_id,o.party_id)=n.party_id
    AND (o.registry_market=n.registry_market OR (o.registry_market IS NULL AND coalesce(nullif(o.metadata->>'market',''),'EL')='EL'
     AND upper(coalesce(o.subaddress,''))<>'GAS'))
   JOIN gridex_registry_import.market_current m ON m.actor_id=n.actor_id AND m.market=n.registry_market
   JOIN gridex_registry_import.route_market_current c ON c.route_id=n.id AND c.source_sha256=m.source_sha256
  WHERE n.id=p_new AND o.id::text=p.metadata->>'platform_actor_route_id' AND n.environment='production' AND n.registry_market='EL'
   AND n.is_verified AND n.status='active' AND n.auto_send_allowed AND p.receiver_ediel_id=n.party_id
   AND CASE WHEN p.message_family='EDIEL_ACK' THEN p.metadata->>'replyFamily' ELSE p.message_family END=n.message_family
   AND o.status='needs_review' AND NOT o.is_verified AND NOT o.auto_send_allowed
   AND NOT EXISTS(SELECT FROM gridex_registry_import.route_market_current x WHERE x.route_id=o.id AND x.source_sha256=m.source_sha256)))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.moved_registry_route_v1(public.ediel_route_profiles,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Vägar till en registerrad som inte längre gäller, med skälet till att de inte har flyttats.
CREATE FUNCTION gridex_ediel_readiness.unmoved_grid_owner_routes_v1(p_company_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('company',p.company_id,'family',p.message_family,'receiver',p.receiver_ediel_id,'reason',CASE
   WHEN o.is_verified AND o.status='active' THEN 'closed_by_check'
   WHEN next.n=0 THEN 'new_address_missing' WHEN next.n>1 THEN 'new_address_ambiguous'
   WHEN NOT next.sendable THEN 'new_address_not_approved_for_sending'
   WHEN gridex_ediel_readiness.moved_registry_route_v1(p,next.id) THEN CASE WHEN EXISTS(SELECT FROM public.ediel_route_profiles a
     WHERE a.company_id=p.company_id AND a.environment='production' AND a.message_family='EDIEL_ACK' AND a.metadata->>'replyFamily'=p.message_family
      AND a.receiver_ediel_id=p.receiver_ediel_id AND (a.is_enabled AND a.is_active) IS NOT TRUE
      AND NOT gridex_ediel_readiness.moved_registry_route_v1(a,next.id)) THEN 'reply_route_closed' ELSE 'waiting_for_check' END
   WHEN o.status<>'needs_review' THEN 'old_address_stopped'
   WHEN NOT p.is_enabled OR p.is_active IS NOT TRUE THEN 'closed_by_hand' ELSE 'old_address_unclear' END)
   ORDER BY p.company_id,p.message_family,p.receiver_ediel_id,p.id),'[]')
 FROM public.ediel_route_profiles p JOIN public.companies c ON c.id=p.company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
 JOIN public.platform_actor_routes o ON o.id::text=p.metadata->>'platform_actor_route_id' AND ((o.is_verified AND o.status='active') IS NOT TRUE
   -- En väg som har varit öppen och sedan stängts av en kontroll öppnas bara av en person.
   OR (o.auto_send_allowed AND p.is_enabled AND p.is_active AND NOT p.is_production_ready AND p.production_mode='disabled'
    AND EXISTS(SELECT FROM public.audit_logs a WHERE a.company_id=p.company_id AND a.entity_type='ediel_route_profile'
     AND a.entity_id=p.id::text AND a.action='verified_grid_owner_route_opened')))
 CROSS JOIN LATERAL (SELECT count(*) AS n,(array_agg(n.id))[1] AS id,bool_and(n.auto_send_allowed) AS sendable
   FROM public.platform_actor_routes n JOIN gridex_registry_import.market_current m ON m.actor_id=n.actor_id AND m.market='EL'
   JOIN gridex_registry_import.route_market_current r ON r.route_id=n.id AND r.source_sha256=m.source_sha256
   WHERE n.actor_id=o.actor_id AND n.id<>o.id AND n.environment='production' AND n.registry_market='EL' AND n.message_family=p.message_family
    AND n.is_verified AND n.status='active') next
 WHERE (p_company_id IS NULL OR p.company_id=p_company_id) AND p.environment='production' AND p.message_family IN ('PRODAT','UTILTS')
  AND NOT p.metadata ? 'movedToPlatformActorRouteId'
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.unmoved_grid_owner_routes_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
 targets regprocedure:='gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)'::regprocedure;
 opener regprocedure:='public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb)'::regprocedure;
 reply regprocedure:='gridex_ediel_readiness.open_verified_grid_owner_reply_v1(uuid,uuid,uuid,text,jsonb)'::regprocedure;
 pair regprocedure:='gridex_ediel_readiness.legacy_utilts_pair_v1(uuid,uuid,uuid,uuid,text,uuid,uuid,boolean)'::regprocedure;
 batch regprocedure:='public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer)'::regprocedure;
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
  (11,targets,'AND own.message_family=family AND own.metadata->>''platform_actor_route_id''=r.id::text',
   'AND own.message_family=family AND own.metadata->>''platform_actor_route_id''=r.id::text
     AND NOT (own.metadata ? ''movedToPlatformActorRouteId'' AND NOT own.is_enabled AND NOT own.is_production_ready)'),
  -- Går nätägaren tillbaka till en tidigare registerrad släpper de stängda vägarna sin koppling, och en ny väg skapas.
  (12,opener,E' IF v_profile IS NULL THEN\n  INSERT INTO public.communication_routes(',
   $new$ IF v_profile IS NULL THEN
  WITH closed AS (UPDATE public.ediel_route_profiles p SET metadata=(p.metadata-'platform_actor_route_id')||jsonb_build_object('previousPlatformActorRouteId',v_registry),updated_at=clock_timestamp()
    WHERE p.company_id=p_company_id AND p.metadata->>'platform_actor_route_id'=v_registry::text AND p.metadata ? 'movedToPlatformActorRouteId'
     AND (p.message_family=v_family OR p.message_family='EDIEL_ACK') AND gridex_ediel_readiness.moved_registry_route_v1(p,v_registry)
     AND NOT p.is_enabled AND NOT p.is_production_ready RETURNING p.communication_route_id)
  UPDATE public.communication_routes r SET auth_config=(r.auth_config-'platform_actor_route_id')||jsonb_build_object('previousPlatformActorRouteId',v_registry),updated_at=clock_timestamp()
   FROM closed WHERE r.company_id=p_company_id AND r.id=closed.communication_route_id AND NOT r.is_active AND r.auth_config->>'platform_actor_route_id'=v_registry::text;
  INSERT INTO public.communication_routes($new$),
  (3,targets,'AND x.id IS DISTINCT FROM peer.mapping_id)',
   'AND x.id IS DISTINCT FROM peer.mapping_id
       AND NOT EXISTS(SELECT FROM public.ediel_route_profiles old WHERE old.company_id=company.id AND old.id=x.route_profile_id
        AND old.message_family=family AND gridex_ediel_readiness.moved_registry_route_v1(old,r.id)))'),
  -- Den gamla vägen och dess kvittensväg stängs i samma steg som den nya öppnas. Går öppnandet inte igenom är allt orört.
  (4,opener,E' IF v_meter THEN\n  IF gridex_ediel_readiness.verified_grid_owner_meter_v1(',
   $new$ WITH moved AS (UPDATE public.ediel_route_profiles p SET is_enabled=false,is_production_ready=false,production_mode='disabled',
     metadata=p.metadata||jsonb_build_object('movedToPlatformActorRouteId',v_registry),updated_at=clock_timestamp()
    WHERE p.company_id=p_company_id AND p.id<>v_profile AND (p.is_enabled OR NOT p.metadata ? 'movedToPlatformActorRouteId')
     AND gridex_ediel_readiness.moved_registry_route_v1(p,v_registry)
     -- Bara en väg som hör till bolagets andra marknadsroll får vänta på den rollens egen nya väg.
     AND (p.message_family='EDIEL_ACK' OR (p.message_family=v_family AND NOT EXISTS(SELECT FROM public.ediel_actor_settings other
      WHERE other.company_id=p_company_id AND other.environment='production' AND other.is_active AND other.id<>v_setting
       AND other.id::text=coalesce(p.actor_setting_id::text,p.metadata->>'sender_settings_id'))))
    RETURNING p.id,p.communication_route_id),
   mapping AS (UPDATE public.company_market_party_routes m SET active=false,updated_at=clock_timestamp() FROM moved
    WHERE m.company_id=p_company_id AND m.route_profile_id=moved.id AND m.active RETURNING m.id)
  UPDATE public.communication_routes r SET is_active=false,updated_at=clock_timestamp() FROM moved
   WHERE r.company_id=p_company_id AND r.id=moved.communication_route_id AND r.is_active;
 IF v_meter THEN
  IF gridex_ediel_readiness.verified_grid_owner_meter_v1($new$),
  -- Lås bolagets vägar till nätägaren före kontrollen, så att en samtidig stängning för hand antingen syns eller väntar.
  (9,opener,E' IF v_family=''PRODAT'' THEN\n  PERFORM 1 FROM public.ediel_route_profiles p',
   E' PERFORM 1 FROM public.ediel_route_profiles p WHERE p.company_id=p_company_id AND p.environment=''production'' AND p.receiver_ediel_id=v_receiver
  ORDER BY p.id FOR UPDATE;\n IF v_family=''PRODAT'' THEN\n  PERFORM 1 FROM public.ediel_route_profiles p'),
  (10,batch,'''total'',coalesce(max(total),0))','''total'',coalesce(max(total),0),''unmoved'',gridex_ediel_readiness.unmoved_grid_owner_routes_v1(p_company_id))'),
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
