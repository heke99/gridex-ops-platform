-- Del 25. Samma källprövning som route_source_v1 i en enda läsbild.
-- Enbart läsning av plattformsregistret. Skrivning och sändning behåller
-- sina egna låsta kontroller. Inga uppgifter återanvänds mellan anrop.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_route_sources_v1(p_route_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
    RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
  END IF;
  IF p_route_ids IS NULL OR cardinality(p_route_ids)>300 OR array_ndims(p_route_ids)>1
     OR array_position(p_route_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_registry_route_ids_invalid' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH requested AS MATERIALIZED (
      SELECT rid, pos FROM unnest(p_route_ids) WITH ORDINALITY AS u(rid,pos)
    ), routes AS MATERIALIZED (
      SELECT q.rid, r.actor_id, r.registry_market, r.party_id,
             gridex_registry_import.route_tuple_v1(r) AS wire, c.source_sha256,
             r.registry_market IS NOT NULL
               AND (r.valid_from IS NULL OR r.valid_from<=clock_timestamp()::date)
               AND (r.valid_to IS NULL OR r.valid_to>=clock_timestamp()::date) AS declared
        FROM (SELECT DISTINCT rid FROM requested) q
        LEFT JOIN public.platform_actor_routes r ON r.id=q.rid
        LEFT JOIN gridex_registry_import.route_market_current c ON c.route_id=q.rid
    ), candidates AS MATERIALIZED (
      SELECT r.rid, s.actor_id, s.market, s.wire_tuple, s.source_sha256, s.record_sha256, m.record
        FROM routes r
        JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active'
        JOIN gridex_registry_import.route_market_sources s ON s.route_id=r.rid AND s.source_sha256=r.source_sha256
          AND s.actor_id=r.actor_id AND s.market=r.registry_market AND s.wire_tuple=r.wire
        JOIN gridex_registry_import.market_current p ON p.actor_id=s.actor_id AND p.market=s.market AND p.source_sha256=s.source_sha256
        JOIN gridex_registry_import.market_records m ON m.actor_id=s.actor_id AND m.market=s.market
          AND m.source_sha256=s.source_sha256 AND m.record_sha256=s.record_sha256
       WHERE r.declared AND m.record->>'market'=s.market AND nullif(m.record->>'countryCode','') IS NOT NULL
         AND m.record->>'edielId' ~ '^[0-9]{5}$' AND m.record->>'edielId'=r.party_id
         AND EXISTS (SELECT FROM public.platform_actor_identifiers i
           WHERE i.actor_id=s.actor_id AND i.identifier_type='EdielId' AND i.identifier_value=m.record->>'edielId'
             AND (i.valid_from IS NULL OR i.valid_from<=clock_timestamp()::date)
             AND (i.valid_to IS NULL OR i.valid_to>=clock_timestamp()::date))
    ),
    selected AS MATERIALIZED (
      -- Välj filerna före de dyra beräkningarna, inte hela importhistoriken.
      SELECT b.source_sha256, b.source_bytes, b.normalized_sha256, n.records FROM (SELECT DISTINCT source_sha256 FROM candidates) needed
        JOIN gridex_registry_import.batches b USING (source_sha256)
        JOIN gridex_registry_import.normalized_batches n USING (source_sha256)
       WHERE b.created_at<=clock_timestamp()
    ), batches AS MATERIALIZED (
      -- Både råfilens och normaliseringens kontrollsumma prövas en gång per fil.
      SELECT source_sha256, records FROM selected
       WHERE source_sha256=encode(sha256(source_bytes),'hex')
         AND normalized_sha256=encode(sha256(convert_to(records::text,'UTF8')),'hex')
    ), items AS MATERIALIZED (
      SELECT b.source_sha256, value AS item FROM batches b CROSS JOIN LATERAL jsonb_array_elements(b.records)
    ), exact AS (
      -- Två identiska poster är inte en entydig träff. Jämför hela posten.
      SELECT c.rid FROM candidates c JOIN items i
        ON i.source_sha256=c.source_sha256 AND i.item->>'edielId'=c.record->>'edielId' AND i.item=c.record
       GROUP BY c.rid HAVING count(*)=1
    )
    SELECT coalesce(jsonb_agg(CASE WHEN e.rid IS NOT NULL THEN
      jsonb_build_object('status','source_qualified','routeId',r.rid,'actorId',c.actor_id,'market',c.market,
        'sourceSha256',c.source_sha256,'sourceRecordSha256',c.record_sha256,'countryCode',c.record->>'countryCode',
        'legalName',c.record->>'name','roles',c.record->'roles','legalEdielId',c.record->>'edielId','wire',c.wire_tuple)
      ELSE jsonb_build_object('status','held','routeId',r.rid,'reason',CASE
        WHEN NOT r.declared THEN 'source_declared_registry_market_required'
        WHEN r.source_sha256 IS NULL THEN 'prospective_route_market_basis_required'
        ELSE 'current_exact_registry_market_source_required' END)
      END ORDER BY q.pos),'[]'::jsonb)
    FROM requested q JOIN routes r USING(rid) LEFT JOIN candidates c USING(rid) LEFT JOIN exact e USING(rid)
  );
END
$$;
REVOKE ALL ON FUNCTION public.ediel_registry_route_sources_v1(uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_route_sources_v1(uuid[]) TO service_role;
COMMIT;
