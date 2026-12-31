-- Optional isolated benchmark, no persistent changes outside disposable PG.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE x regprocedure:='gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'::regprocedure;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_language l ON p.prolang=l.oid WHERE p.oid=x
  AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='d3716ed8aa152828601bdef9036a69caaf6ee06b2b0d100cee7070a37567334a'
  AND p.provolatile='s' AND l.lanname='sql' AND NOT p.prosecdef)
  OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x AND a.grantee<>p.proowner)
  THEN RAISE EXCEPTION 'private_frozen_retired_required'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_registry_import.retired_el_route_v1(r public.platform_actor_routes) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF (r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review') IS NOT TRUE THEN
  RETURN false;
 END IF;
 RETURN EXISTS(
   SELECT FROM gridex_registry_import.previous_electricity_stops s
   JOIN gridex_registry_import.route_market_current c ON c.route_id=s.route_id AND c.source_sha256=s.previous_sha256
   JOIN gridex_registry_import.route_market_sources z ON z.route_id=c.route_id AND z.source_sha256=c.source_sha256
     AND z.actor_id=s.actor_id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
   JOIN gridex_registry_import.market_current m ON m.actor_id=s.actor_id AND m.market='EL' AND m.source_sha256<>s.previous_sha256
   JOIN gridex_registry_import.batches b ON b.source_sha256=m.source_sha256 AND b.source_kind='companies_xml'
   WHERE s.route_id=r.id AND s.actor_id=r.actor_id AND r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review'
     AND s.old_wire=gridex_certificate_trust.ca_route_digest_v1(r.party_id,r)
     AND jsonb_typeof(b.result->'routeIds')='array' AND NOT (b.result->'routeIds' ? r.id::text)
 );
END
$$;
COMMIT;
