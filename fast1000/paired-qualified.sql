-- NOT a migration. Compare original and optimized source readers on the same isolated fixture.
-- This phase repeats all expensive old calls and is not a timing test.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
END $guard$;

DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.batch_route_source_v1(uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM '14ac648f1898ac60b50aa83164672ddd5ce8f11599df55414e1d891769c5e849' THEN RAISE EXCEPTION 'comparison_source_changed'; END IF;
END $guard$;
CREATE FUNCTION gridex_registry_import.pair_route_source_v1(rid uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE r public.platform_actor_routes%rowtype;own gridex_registry_import.route_market_sources%rowtype;rec gridex_registry_import.market_records%rowtype;n record;b record;s text;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current IN SHARE MODE;
 SELECT * INTO r FROM public.platform_actor_routes WHERE id=rid FOR SHARE;
 IF r.id IS NULL OR r.registry_market IS NULL OR(r.valid_from IS NOT NULL AND r.valid_from>clock_timestamp()::date) OR(r.valid_to IS NOT NULL AND r.valid_to<clock_timestamp()::date) THEN RETURN jsonb_build_object('status','held','routeId',rid,'reason','source_declared_registry_market_required');END IF;
 SELECT source_sha256 INTO s FROM gridex_registry_import.route_market_current WHERE route_id=r.id FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','held','routeId',rid,'reason','prospective_route_market_basis_required');END IF;
 SELECT * INTO own FROM gridex_registry_import.route_market_sources WHERE route_id=r.id AND source_sha256=s FOR SHARE;
 SELECT * INTO rec FROM gridex_registry_import.market_records WHERE actor_id=own.actor_id AND market=own.market AND source_sha256=own.source_sha256 FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO n FROM gridex_registry_import.normalized_batches WHERE source_sha256=own.source_sha256 FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO b FROM gridex_registry_import.batches WHERE source_sha256=own.source_sha256 FOR SHARE;
 IF NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=r.actor_id AND status='active') OR own.route_id IS NULL OR rec.actor_id IS NULL OR b.source_sha256 IS NULL OR n.source_sha256 IS NULL OR own.actor_id IS DISTINCT FROM r.actor_id OR own.market IS DISTINCT FROM r.registry_market
  OR own.wire_tuple IS DISTINCT FROM gridex_registry_import.route_tuple_v1(r) OR rec.record_sha256 IS DISTINCT FROM own.record_sha256
  OR (rec.record->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE OR rec.record->>'market' IS DISTINCT FROM own.market OR nullif(rec.record->>'countryCode','') IS NULL OR rec.record->>'edielId' IS DISTINCT FROM r.party_id
  OR b.created_at>clock_timestamp()
  OR (CASE WHEN (
       jsonb_typeof(rec.record->'edielId')='string'
       AND p_scope->'party'=rec.record->'edielId'
       AND jsonb_typeof(p_scope->'items')='array'
       AND p_scope->'stamp'=jsonb_build_array(b.source_sha256,b.normalized_sha256,
          b.proof_table,b.proof_tid,b.proof_xid,n.proof_table,n.proof_tid,n.proof_xid)
      ) IS TRUE THEN
        (SELECT count(*) FROM jsonb_array_elements(p_scope->'items') item WHERE item=rec.record)<>1
      ELSE
       b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
       OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(n.records::text,'UTF8')),'hex')
       OR (SELECT count(*) FROM jsonb_array_elements(n.records) item WHERE item=rec.record)<>1
      END)
  OR NOT EXISTS(SELECT FROM gridex_registry_import.market_current p WHERE p.actor_id=own.actor_id AND p.market=own.market AND p.source_sha256=own.source_sha256)
  OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=own.actor_id AND i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' AND(i.valid_from IS NULL OR i.valid_from<=clock_timestamp()::date) AND(i.valid_to IS NULL OR clock_timestamp()::date<=i.valid_to)) THEN
  RETURN jsonb_build_object('status','held','routeId',rid,'reason','current_exact_registry_market_source_required');END IF;
 RETURN jsonb_build_object('status','source_qualified','routeId',r.id,'actorId',r.actor_id,'market',own.market,'sourceSha256',own.source_sha256,'sourceRecordSha256',own.record_sha256,'countryCode',rec.record->>'countryCode','legalName',rec.record->>'name','roles',rec.record->'roles','legalEdielId',rec.record->>'edielId','wire',own.wire_tuple);
END$_$;
REVOKE ALL ON FUNCTION gridex_registry_import.pair_route_source_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION gridex_registry_import.batch_route_source_v1(rid uuid,p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $compare$
DECLARE expected jsonb; actual jsonb;
BEGIN
 expected:=gridex_registry_import.route_source_v1(rid);
 actual:=gridex_registry_import.pair_route_source_v1(rid,p_scope);
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'comparison_failed_route_source_v1' USING ERRCODE='GX999'; END IF;
 RETURN actual;
END $compare$;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid IN ('gridex_registry_import.batch_route_source_v1(uuid,jsonb)'::regprocedure,'gridex_registry_import.pair_route_source_v1(uuid,jsonb)'::regprocedure)
    AND (a.grantee<>p.proowner OR p.prosecdef))
 THEN RAISE EXCEPTION 'private_scope_required'; END IF;
END $acl$;

DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.batch_current_el_actor_source_v1(uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM 'bbb8c2c2b9075ff18c64791b4623214c3f09e31372e7945ecf361fd75e3c6f17' THEN RAISE EXCEPTION 'comparison_source_changed'; END IF;
END $guard$;
CREATE FUNCTION gridex_registry_import.pair_current_el_actor_source_v1(p_actor_id uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE s text;rec gridex_registry_import.market_records%rowtype;n record;b record;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current IN SHARE MODE;
 IF p_actor_id IS NULL THEN RAISE EXCEPTION 'ediel_registry_actual_legal_actor_required';END IF;
 SELECT source_sha256 INTO s FROM gridex_registry_import.market_current WHERE actor_id=p_actor_id AND market='EL' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','held','actorId',p_actor_id,'reason','current_original_legal_actor_source_required');END IF;
 SELECT * INTO rec FROM gridex_registry_import.market_records WHERE actor_id=p_actor_id AND market='EL' AND source_sha256=s FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO n FROM gridex_registry_import.normalized_batches WHERE source_sha256=s FOR SHARE;
 SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO b FROM gridex_registry_import.batches WHERE source_sha256=s FOR SHARE;
 PERFORM 1 FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' ORDER BY i.actor_id FOR SHARE;
 IF NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=p_actor_id AND status='active') OR rec.actor_id IS NULL OR n.source_sha256 IS NULL OR b.source_sha256 IS NULL OR rec.record->>'market' IS DISTINCT FROM 'EL'
  OR nullif(rec.record->>'name','') IS NULL OR nullif(rec.record->>'countryCode','') IS NULL OR (rec.record->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE
  OR rec.record_sha256 IS DISTINCT FROM encode(sha256(convert_to(rec.record::text,'UTF8')),'hex')
  OR b.created_at>clock_timestamp()
  OR (CASE WHEN (
       jsonb_typeof(rec.record->'edielId')='string'
       AND p_scope->'party'=rec.record->'edielId'
       AND jsonb_typeof(p_scope->'items')='array'
       AND p_scope->'stamp'=jsonb_build_array(b.source_sha256,b.normalized_sha256,
          b.proof_table,b.proof_tid,b.proof_xid,n.proof_table,n.proof_tid,n.proof_xid)
      ) IS TRUE THEN
        (SELECT count(*) FROM jsonb_array_elements(p_scope->'items') item WHERE item=rec.record)<>1
      ELSE
       b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
       OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(n.records::text,'UTF8')),'hex')
       OR (SELECT count(*) FROM jsonb_array_elements(n.records) item WHERE item=rec.record)<>1
      END)
  OR(SELECT count(*) FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=rec.record->>'edielId' AND i.actor_id=p_actor_id AND(i.valid_from IS NULL OR i.valid_from<=clock_timestamp()::date) AND(i.valid_to IS NULL OR clock_timestamp()::date<=i.valid_to))<>1 THEN
  RETURN jsonb_build_object('status','held','actorId',p_actor_id,'reason','current_original_legal_actor_source_required');END IF;
 RETURN jsonb_build_object('status','source_qualified','actorId',p_actor_id,'market','EL','legalEdielId',rec.record->>'edielId','legalName',rec.record->>'name','countryCode',rec.record->>'countryCode','roles',rec.record->'roles','sourceSha256',s,'sourceRecordSha256',rec.record_sha256);
END$_$;
REVOKE ALL ON FUNCTION gridex_registry_import.pair_current_el_actor_source_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION gridex_registry_import.batch_current_el_actor_source_v1(p_actor_id uuid,p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $compare$
DECLARE expected jsonb; actual jsonb;
BEGIN
 expected:=gridex_registry_import.current_el_actor_source_v1(p_actor_id);
 actual:=gridex_registry_import.pair_current_el_actor_source_v1(p_actor_id,p_scope);
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'comparison_failed_current_el_actor_source_v1' USING ERRCODE='GX999'; END IF;
 RETURN actual;
END $compare$;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid IN ('gridex_registry_import.batch_current_el_actor_source_v1(uuid,jsonb)'::regprocedure,'gridex_registry_import.pair_current_el_actor_source_v1(uuid,jsonb)'::regprocedure)
    AND (a.grantee<>p.proowner OR p.prosecdef))
 THEN RAISE EXCEPTION 'private_scope_required'; END IF;
END $acl$;
COMMIT;
