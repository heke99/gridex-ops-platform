-- Privat, jämförbar verksamhetsbild för omprövning av registerändringar.
-- Körs under samma lås före och efter den verkliga importfunktionen.
-- Nycklar från körningen, rå-XML och klockslag är inte verksamhetsvärden.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.electricity_state_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
 WITH actor_keys AS (
   SELECT a.id,CASE WHEN count(i.id)=1 THEN min(i.identifier_value) ELSE 'unresolved:'||a.id::text END AS k
   FROM public.platform_market_actors a LEFT JOIN public.platform_actor_identifiers i ON i.actor_id=a.id
    AND lower(i.identifier_type) IN('edielid','ediel_id')
   GROUP BY a.id
 ), actors AS (
   SELECT k.k AS key,jsonb_build_object(
      'actor',jsonb_build_array(a.name,a.legal_name,a.org_number,a.country_code,a.status,a.match_status,a.source,
         a.visible_to_tenants,a.not_seen_in_latest_import,a.registry_import_status,a.metadata->'market',a.metadata->'roles'),
      'identifiers',coalesce(ids.items,'[]'::jsonb),'roles',coalesce(roles.items,'[]'::jsonb),
      'aliases',coalesce(aliases.items,'[]'::jsonb),'routes',coalesce(routes.items,'[]'::jsonb),
      'markets',coalesce(markets.items,'[]'::jsonb)
   ) AS item
   FROM actor_keys k JOIN public.platform_market_actors a ON a.id=k.id
   LEFT JOIN LATERAL (
     SELECT jsonb_agg(row_value ORDER BY row_value) items FROM (
       SELECT jsonb_build_array(i.identifier_type,i.identifier_value,i.id_code_qualifier,i.id_code_responsible,
         i.source,i.is_verified,i.valid_from,i.valid_to) AS row_value
       FROM public.platform_actor_identifiers i WHERE i.actor_id=k.id
     ) sub
   ) ids ON true
   LEFT JOIN LATERAL (
     SELECT jsonb_agg(jsonb_build_array(r.actor_role,r.role_source,r.is_active,r.metadata->'market')
       ORDER BY r.actor_role) items FROM public.platform_actor_roles r WHERE r.actor_id=k.id
   ) roles ON true
   LEFT JOIN LATERAL (
     SELECT jsonb_agg(jsonb_build_array(l.alias,l.alias_source,l.confidence,l.is_verified)
       ORDER BY l.normalized_alias) items FROM public.platform_actor_aliases l WHERE l.actor_id=k.id
   ) aliases ON true
   LEFT JOIN LATERAL (
     SELECT jsonb_agg(row_value ORDER BY row_value) items FROM (
       SELECT jsonb_build_object('market',r.registry_market,'environment',r.environment,'family',r.message_family,
         'reference',r.application_reference,'address',r.communication_address,'subaddress',r.subaddress,
         'wire',gridex_certificate_trust.ca_route_digest_v1(k.k,r),'status',r.status,'source',r.source,
         'validFrom',r.valid_from,'validTo',r.valid_to,'verified',r.is_verified,'autoSend',r.auto_send_allowed,
         'requiresPoa',r.requires_poa,'conflict',r.metadata->'sourceTargetConflict',
         'requiresMandate',r.metadata->'representation_requires_mandate','subaddressStatus',r.metadata->'subaddress_status',
         'type',r.communication_type,'partyId',r.party_id,'partyQualifier',r.party_id_qualifier,
         'partyResponsible',r.party_id_responsible,'interchangeId',r.interchange_party_id,
         'interchangeQualifier',r.interchange_id_qualifier,'charset',r.edi_charset,'syntax',r.edi_syntax,
         'blankReview',r.metadata->'blank_subaddress_requires_review','sourceSha256',c.source_sha256) AS row_value
       FROM public.platform_actor_routes r LEFT JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id
       WHERE r.actor_id=k.id
     ) sub
   ) routes ON true
   LEFT JOIN LATERAL (
     SELECT jsonb_agg(jsonb_build_array(m.market,m.source_sha256) ORDER BY m.market) items
     FROM gridex_registry_import.market_current m WHERE m.actor_id=k.id
   ) markets ON true
 ), protected AS (
   SELECT 'readiness' AS kind,id::text AS key,sha256(convert_to(to_jsonb(r)::text,'UTF8')) AS digest FROM public.ediel_agt_readiness r
   UNION ALL SELECT 'invalidations',id::text,sha256(convert_to(to_jsonb(i)::text,'UTF8')) FROM public.ediel_retest_invalidations i
   UNION ALL SELECT 'attestations',id::text,sha256(convert_to(to_jsonb(a)::text,'UTF8')) FROM gridex_ediel_readiness.production_attestations a
 )
 SELECT jsonb_build_object(
   'actors',(SELECT coalesce(jsonb_object_agg_unique(key,item),'{}'::jsonb) FROM actors),
   'protected',(SELECT encode(sha256(convert_to(coalesce(string_agg(encode(digest,'hex'),'' ORDER BY kind,key),''),'UTF8')),'hex') FROM protected)
 )
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.electricity_state_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.electricity_effects_v1(p_before jsonb,p_after jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_before->'actors') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_after->'actors') IS DISTINCT FROM 'object'
    OR (p_before->>'protected' ~ '^[0-9a-f]{64}$') IS NOT TRUE
    OR p_before->'protected' IS DISTINCT FROM p_after->'protected'
 THEN RAISE EXCEPTION 'ediel_registry_attestation_changed'; END IF;
 IF EXISTS(SELECT FROM jsonb_object_keys(p_before->'actors') k WHERE NOT (p_after->'actors' ? k))
 THEN RAISE EXCEPTION 'ediel_registry_actor_removed'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.key,'change',CASE WHEN o.key IS NULL THEN 'new' ELSE 'changed' END,
    'before',o.value,'after',n.value) ORDER BY n.key),'[]'::jsonb) INTO result
 FROM jsonb_each(p_after->'actors') n LEFT JOIN jsonb_each(p_before->'actors') o USING(key)
 WHERE n.value IS DISTINCT FROM o.value;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.electricity_effects_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
