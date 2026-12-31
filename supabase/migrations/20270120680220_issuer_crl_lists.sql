-- Spärrlistor för de godkända utfärdarna EDIEL CA v2 och v3. Registreringens
-- kvitto har bara listans avtryck. Sändning kräver en hämtad lista. En lista som har
-- gått ut används vidare med larm tills nästa finns (SV.03), som i de äldre källorna.
-- Rotbeslutets id är också källans id. Det befintliga hämtjobbet tar därför med
-- listorna utan ny schemaläggning. Listans signatur kontrolleras i TypeScript före
-- lagringen. Här prövas utfärdare, avtryck, tider och återspelning på nytt.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.issuer_crl_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid NOT NULL REFERENCES gridex_certificate_trust.ca_root_decisions(id),
 -- Samma gräns som platform_public_pem_v1. Hämtningens gräns i crlFetch.ts ryms i den.
 crl_pem text NOT NULL CHECK(octet_length(crl_pem) BETWEEN 1 AND 5592406),
 crl_sha256 text NOT NULL CHECK(crl_sha256 ~ '^[0-9a-f]{64}$'),
 this_update timestamptz NOT NULL, next_update timestamptz NOT NULL,
 fetched_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(decision_id,crl_sha256), CHECK(isfinite(next_update) AND next_update>this_update)
);
CREATE INDEX issuer_crl_snapshots_newest ON gridex_certificate_trust.issuer_crl_snapshots(decision_id,this_update DESC,recorded_at DESC);
CREATE TABLE gridex_certificate_trust.issuer_crl_failures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid NOT NULL REFERENCES gridex_certificate_trust.ca_root_decisions(id),
 code text NOT NULL CHECK(code ~ '^crl_[a-z_]{1,60}$'), failed_at timestamptz NOT NULL,
 previous_snapshot_id uuid REFERENCES gridex_certificate_trust.issuer_crl_snapshots(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX issuer_crl_failures_newest ON gridex_certificate_trust.issuer_crl_failures(decision_id,failed_at DESC);
CREATE INDEX issuer_crl_failures_previous ON gridex_certificate_trust.issuer_crl_failures(previous_snapshot_id);
-- En förtida hämtning som gav samma lista. Hämttid och kontrolltid hålls isär.
CREATE TABLE gridex_certificate_trust.issuer_crl_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 snapshot_id uuid NOT NULL REFERENCES gridex_certificate_trust.issuer_crl_snapshots(id),
 checked_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX issuer_crl_checks_newest ON gridex_certificate_trust.issuer_crl_checks(snapshot_id,checked_at DESC);
ALTER TABLE gridex_certificate_trust.issuer_crl_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.issuer_crl_checks FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.issuer_crl_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.issuer_crl_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.issuer_crl_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.issuer_crl_failures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.issuer_crl_snapshots,gridex_certificate_trust.issuer_crl_failures,
 gridex_certificate_trust.issuer_crl_checks
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_issuer_list BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.issuer_crl_snapshots
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
CREATE TRIGGER immutable_issuer_list BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.issuer_crl_failures
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
CREATE TRIGGER immutable_issuer_list BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.issuer_crl_checks
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

-- Rötter som gäller nu: godkända, inte återkallade och med oförändrat innehåll.
CREATE FUNCTION gridex_certificate_trust.current_issuers_v1()
RETURNS SETOF gridex_certificate_trust.ca_root_decisions LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT d.* FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=clock_timestamp()
  AND d.valid_from<=clock_timestamp() AND d.valid_to>clock_timestamp()
  AND d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
  AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)
  AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations x WHERE x.decision_id=d.id)
$$;
CREATE FUNCTION gridex_certificate_trust.issuer_list_v1(p_decision uuid)
RETURNS SETOF gridex_certificate_trust.issuer_crl_snapshots LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.* FROM gridex_certificate_trust.issuer_crl_snapshots s WHERE s.decision_id=p_decision
 ORDER BY s.this_update DESC,s.recorded_at DESC LIMIT 1
$$;
-- När listan senast hämtades och kontrollerades, också när den var oförändrad.
CREATE FUNCTION gridex_certificate_trust.issuer_checked_v1(p_snapshot uuid)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT greatest(s.fetched_at,(SELECT max(c.checked_at) FROM gridex_certificate_trust.issuer_crl_checks c WHERE c.snapshot_id=s.id))
 FROM gridex_certificate_trust.issuer_crl_snapshots s WHERE s.id=p_snapshot
$$;
CREATE FUNCTION gridex_certificate_trust.root_pem_v1(p_der bytea)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT E'-----BEGIN CERTIFICATE-----\n'||regexp_replace(translate(encode(p_der,'base64'),E'\n',''),'(.{1,64})',E'\\1\n','g')
  ||E'-----END CERTIFICATE-----\n'
$$;
CREATE FUNCTION gridex_certificate_trust.issuer_sources_v1()
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',d.id,
  'url','ldap://sodir01.expisoft.se:389/cn=EDIEL CA '||d.version||',o='
    ||CASE d.version WHEN 'v2' THEN 'Steria AB' ELSE 'Expisoft AB' END||',c=SE?certificateRevocationList;binary?',
  'caPems',jsonb_build_array(gridex_certificate_trust.root_pem_v1(d.root_der)),
  'nextUpdate',l.next_update,'checkedAt',gridex_certificate_trust.issuer_checked_v1(l.id),'lastFailureAt',f.failed_at) ORDER BY d.version),'[]')
 FROM gridex_certificate_trust.current_issuers_v1() d
 LEFT JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l ON true
 LEFT JOIN LATERAL (SELECT x.failed_at FROM gridex_certificate_trust.issuer_crl_failures x
  WHERE x.decision_id=d.id AND x.previous_snapshot_id IS NOT DISTINCT FROM l.id
   AND (l.id IS NULL OR x.failed_at>gridex_certificate_trust.issuer_checked_v1(l.id)) ORDER BY x.failed_at DESC LIMIT 1) f ON true
$$;
CREATE FUNCTION gridex_certificate_trust.issuer_snapshot_v1(
 p_decision uuid,p_pem text,p_sha256 text,p_this_update timestamptz,p_next_update timestamptz,p_fetched_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 d gridex_certificate_trust.ca_root_decisions%ROWTYPE;
 previous gridex_certificate_trust.issuer_crl_snapshots%ROWTYPE; result uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex/issuer-crl/'||p_decision,0));
 SELECT * INTO d FROM gridex_certificate_trust.current_issuers_v1() x WHERE x.id=p_decision;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_crl_issuer_not_approved'; END IF;
 IF encode(sha256(convert_to(p_pem,'UTF8')),'hex') IS DISTINCT FROM p_sha256
 THEN RAISE EXCEPTION 'ediel_crl_snapshot_hash_mismatch'; END IF;
 IF (gridex_certificate_trust.platform_public_pem_v1(p_pem,true)
   AND p_this_update<=p_fetched_at AND p_fetched_at<p_next_update AND p_fetched_at<=clock_timestamp()+interval '1 minute'
   AND gridex_certificate_trust.platform_crl_start_v1(p_pem)=p_this_update
   AND gridex_certificate_trust.registration_list_end_v1(jsonb_build_object('decisionId',d.id,'version',d.version,
     'rootSha256',d.root_sha256,'crlPem',p_pem,'crlSha256',encode(sha256(decode(split_part(split_part(p_pem,
     '-----BEGIN X509 CRL-----',2),'-----END',1),'base64')),'hex')),clock_timestamp())=p_next_update)
 IS NOT TRUE THEN RAISE EXCEPTION 'ediel_crl_snapshot_invalid'; END IF;
 SELECT * INTO previous FROM gridex_certificate_trust.issuer_list_v1(p_decision);
 IF p_this_update<previous.this_update THEN RAISE EXCEPTION 'ediel_crl_snapshot_older_than_current'; END IF;
 IF p_this_update=previous.this_update AND p_sha256<>previous.crl_sha256
 THEN RAISE EXCEPTION 'ediel_crl_snapshot_ambiguous'; END IF;
 INSERT INTO gridex_certificate_trust.issuer_crl_snapshots(decision_id,crl_pem,crl_sha256,this_update,next_update,fetched_at)
 VALUES(p_decision,p_pem,p_sha256,p_this_update,p_next_update,p_fetched_at)
 ON CONFLICT(decision_id,crl_sha256) DO NOTHING RETURNING id INTO result;
 -- Samma lista igen: bara kontrolltiden är ny.
 IF result IS NULL THEN INSERT INTO gridex_certificate_trust.issuer_crl_checks(snapshot_id,checked_at)
  VALUES(previous.id,p_fetched_at); END IF;
 RETURN result;
END $$;
CREATE FUNCTION gridex_certificate_trust.issuer_fetch_failure_v1(p_decision uuid,p_code text,p_failed_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE previous uuid; result uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex/issuer-crl/'||p_decision,0));
 SELECT l.id INTO previous FROM gridex_certificate_trust.issuer_list_v1(p_decision) l;
 -- Samma fel sparas högst en gång i timmen. Ett annat fel visas direkt.
 SELECT q.id INTO result FROM (SELECT f.* FROM gridex_certificate_trust.issuer_crl_failures f
   WHERE f.decision_id=p_decision ORDER BY f.failed_at DESC,f.recorded_at DESC LIMIT 1) q
 WHERE q.code=p_code AND q.previous_snapshot_id IS NOT DISTINCT FROM previous AND q.failed_at>p_failed_at-interval '1 hour'
  AND (previous IS NULL OR q.failed_at>gridex_certificate_trust.issuer_checked_v1(previous));
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO gridex_certificate_trust.issuer_crl_failures(decision_id,code,failed_at,previous_snapshot_id)
 VALUES(p_decision,p_code,p_failed_at,previous) RETURNING id INTO result;
 RETURN result;
END $$;
-- Båda utfärdarna ska ha en hämtad lista som gäller nu. Används av godkännandet.
CREATE FUNCTION gridex_certificate_trust.issuer_lists_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(count(*)=2 AND count(DISTINCT d.version)=2
  AND bool_and((l.this_update<=clock_timestamp() AND l.next_update>clock_timestamp()) IS TRUE),false)
 FROM gridex_certificate_trust.current_issuers_v1() d
 LEFT JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l ON true
$$;
-- Det superadministratören ser på sidan. Inga certifikat eller listor lämnas ut.
CREATE FUNCTION public.ediel_issuer_crl_status_v1(p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 RETURN jsonb_build_object('ready',gridex_certificate_trust.issuer_lists_ready_v1(),'lists',(
  SELECT jsonb_agg(jsonb_build_object('version',v.version,'sourceId',d.id,'approved',d.id IS NOT NULL,'fetchedAt',l.fetched_at,
    'checkedAt',gridex_certificate_trust.issuer_checked_v1(l.id),
    'nextUpdate',l.next_update,'current',coalesce(l.this_update<=clock_timestamp() AND l.next_update>clock_timestamp(),false),
    'failureCode',f.code,'failedAt',f.failed_at) ORDER BY v.version)
  FROM (VALUES('v2'),('v3')) v(version)
  LEFT JOIN gridex_certificate_trust.current_issuers_v1() d ON d.version=v.version
  LEFT JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l ON true
  -- Bara ett fel efter den senaste lyckade kontrollen är aktuellt.
  LEFT JOIN LATERAL (SELECT x.code,x.failed_at FROM gridex_certificate_trust.issuer_crl_failures x
   WHERE x.decision_id=d.id AND x.previous_snapshot_id IS NOT DISTINCT FROM l.id
    AND (l.id IS NULL OR x.failed_at>gridex_certificate_trust.issuer_checked_v1(l.id))
   ORDER BY x.failed_at DESC,x.recorded_at DESC LIMIT 1) f ON true));
END $$;

-- Oförändrade kopior av de gällande funktionerna med den nya källan tillagd.
-- Ersätt bara den version som ändringen utgår från. En annan version stoppar migreringen.
DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.crl_sources_v1()'::pg_catalog.regprocedure)
   NOT IN ('4a5a6bb101e8f719eb6481335c475714','35f0b3d190187c20dd03cd2ca3e6acb1') THEN RAISE EXCEPTION 'crl_sources_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.crl_snapshot_record_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)'::pg_catalog.regprocedure)
   NOT IN ('baae9ad52dd774410853d5538ce37def','a97720dda9e316ed9be584b753688c88') THEN RAISE EXCEPTION 'crl_snapshot_record_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)'::pg_catalog.regprocedure)
   NOT IN ('07919867014529b7f3d44ad8323f9476','c91115114a1d5c25918e28458ea66601') THEN RAISE EXCEPTION 'crl_fetch_failure_record_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.recipient_revocation_listed_v1(uuid,public.ediel_certificates)'::pg_catalog.regprocedure)
   NOT IN ('8c1bb0b1c394afdc52a315326742b04f','8351a48bde5765ea2be7720ed3ff4504') THEN RAISE EXCEPTION 'recipient_revocation_listed_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.crl_alarms_v1()'::pg_catalog.regprocedure)
   NOT IN ('c39f0e559eb558c7daad2c745169d435','929376998abe998fb2ba7c3b6bbdb50f') THEN RAISE EXCEPTION 'crl_alarms_v1_predecessor_required'; END IF;
END $$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_sources_v1()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT gridex_certificate_trust.issuer_sources_v1()||gridex_certificate_trust.platform_sources_v1()||coalesce(jsonb_agg(jsonb_build_object('sourceId',s.id,'url',s.url,'caPems',v.anchors||v.intermediates,
  'nextUpdate',latest.next_update,'lastFailureAt',failure.failed_at) ORDER BY s.id),'[]'::jsonb)
 FROM gridex_certificate_trust.crl_sources s JOIN gridex_certificate_trust.authority_versions v ON v.id=s.authority_version_id
 LEFT JOIN LATERAL (SELECT x.id,x.next_update FROM gridex_certificate_trust.crl_snapshots x
  WHERE x.source_id=s.id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) latest ON true
 LEFT JOIN LATERAL (SELECT f.failed_at FROM gridex_certificate_trust.crl_fetch_alarms f
  WHERE f.source_id=s.id AND f.previous_snapshot_id IS NOT DISTINCT FROM latest.id ORDER BY f.failed_at DESC LIMIT 1) failure ON true
 WHERE v.valid_to>now()
$function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_snapshot_record_v1(p_source_id uuid, p_crl_pem text, p_crl_sha256 text, p_this_update timestamp with time zone, p_next_update timestamp with time zone, p_fetched_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s gridex_certificate_trust.crl_sources%rowtype; latest timestamptz; result uuid;
BEGIN
 IF EXISTS(SELECT FROM gridex_certificate_trust.ca_root_decisions WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.issuer_snapshot_v1(p_source_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at);
 END IF;
 IF EXISTS(SELECT FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.platform_snapshot_v1(p_source_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at);
 END IF;
 SELECT * INTO STRICT s FROM gridex_certificate_trust.crl_sources WHERE id=p_source_id;
 IF encode(sha256(convert_to(p_crl_pem,'UTF8')),'hex')<>p_crl_sha256 THEN RAISE EXCEPTION 'ediel_crl_snapshot_hash_mismatch'; END IF;
 -- En äldre CRL får aldrig ersätta en nyare (skydd mot återspelning).
 SELECT max(this_update) INTO latest FROM gridex_certificate_trust.crl_snapshots WHERE source_id=p_source_id;
 IF latest IS NOT NULL AND p_this_update<latest THEN RAISE EXCEPTION 'ediel_crl_snapshot_older_than_current'; END IF;
 INSERT INTO gridex_certificate_trust.crl_snapshots(source_id,company_id,crl_pem,crl_sha256,this_update,next_update,fetched_at)
 VALUES(s.id,s.company_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at)
 ON CONFLICT(source_id,crl_sha256) DO NOTHING RETURNING id INTO result;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_fetch_failure_record_v1(p_source_id uuid, p_code text, p_failed_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  s gridex_certificate_trust.crl_sources%ROWTYPE;
  prev gridex_certificate_trust.crl_snapshots%ROWTYPE;
  result uuid;
BEGIN
 IF EXISTS(SELECT FROM gridex_certificate_trust.ca_root_decisions WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.issuer_fetch_failure_v1(p_source_id,p_code,p_failed_at);
 END IF;
 IF EXISTS(SELECT FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.platform_fetch_failure_v1(p_source_id,p_code,p_failed_at);
 END IF;
  -- En källa i taget. Läs om larmen i en egen sats efter eventuell väntan.
  SELECT * INTO STRICT s FROM gridex_certificate_trust.crl_sources
  WHERE id = p_source_id FOR NO KEY UPDATE;

  SELECT * INTO prev FROM gridex_certificate_trust.crl_snapshots
  WHERE source_id = s.id AND company_id = s.company_id
  ORDER BY this_update DESC, recorded_at DESC LIMIT 1;

  -- Ogiltiga indata ska fortfarande stoppas av tabellens villkor.
  IF p_code ~ '^crl_[a-z_]{1,60}$' AND p_failed_at IS NOT NULL THEN
    SELECT f.id INTO result FROM gridex_certificate_trust.crl_fetch_alarms f
    WHERE f.source_id = s.id AND f.company_id = s.company_id
      AND f.previous_snapshot_id IS NOT DISTINCT FROM prev.id
      AND f.failed_at > p_failed_at - interval '1 hour'
    ORDER BY f.failed_at DESC LIMIT 1;
    IF FOUND THEN RETURN result; END IF;
  END IF;

  INSERT INTO gridex_certificate_trust.crl_fetch_alarms(
    source_id, company_id, code, failed_at, previous_snapshot_id, previous_next_update, recorded_at
  ) VALUES (s.id, s.company_id, p_code, p_failed_at, prev.id, prev.next_update, clock_timestamp())
  RETURNING id INTO result;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.recipient_revocation_listed_v1(p_company_id uuid, x ediel_certificates)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_end timestamptz:=coalesce(greatest(x.valid_to,x.certificate_valid_to),'infinity'); v_leaf bytea:=gridex_certificate_trust.certificate_serial_v1(x.public_certificate_pem);
 a record; list text; block text; b bytea; h integer[]; serial bytea; serials bytea[]; lists text[];
BEGIN
 FOR a IN SELECT v.id,v.crls,v.intermediates FROM gridex_certificate_trust.authority_versions v
  WHERE v.company_id=p_company_id AND v.receiver_ediel_id=x.owner_ediel_id
   AND v.recipient_fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(x)
  UNION ALL
  SELECT NULL::uuid,(e.materials->'crls')||gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls'),e.materials->'intermediates'
  FROM gridex_certificate_trust.platform_recipient_proposals e
  JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=e.id AND d.decision='approve'
  WHERE x.company_id IS NULL AND x.scope='platform_shared' AND x.usage='outbound_recipient' AND x.environment='production'
   AND e.receiver_ediel_id=x.owner_ediel_id AND e.valid_from<=now()
   AND e.materials->'recipientFingerprints' ? gridex_certificate_trust.certificate_fingerprint_v1(x)
  UNION ALL
  -- Utfärdaren enligt registreringskvittot, även efter en återkallad rot.
  SELECT NULL::uuid,jsonb_build_array(l.crl_pem),'[]'::jsonb
  FROM (SELECT DISTINCT v->>'decisionId' decision FROM gridex_certificate_trust.registry_recipient_registrations r
   CROSS JOIN LATERAL jsonb_array_elements(r.leaves) v
   WHERE x.company_id IS NULL AND x.scope='platform_shared' AND x.usage='outbound_recipient' AND x.environment='production'
    AND r.receiver_ediel_id=x.owner_ediel_id
    AND v->>'fingerprintSha256'=gridex_certificate_trust.certificate_fingerprint_v1(x)) q
  CROSS JOIN LATERAL gridex_certificate_trust.issuer_list_v1(q.decision::uuid) l LOOP
  IF v_leaf IS NULL THEN RETURN true; END IF;
  serials:=ARRAY[v_leaf]||ARRAY(SELECT gridex_certificate_trust.certificate_serial_v1(i) FROM jsonb_array_elements_text(a.intermediates) i);
  lists:=ARRAY(SELECT l.crl_pem FROM gridex_certificate_trust.crl_sources s CROSS JOIN LATERAL (
    (SELECT n.crl_pem FROM gridex_certificate_trust.crl_snapshots n WHERE n.source_id=s.id AND n.company_id=p_company_id AND n.this_update<=v_end ORDER BY n.this_update DESC,n.recorded_at DESC LIMIT 1)
    UNION ALL
    (SELECT n.crl_pem FROM gridex_certificate_trust.crl_snapshots n WHERE n.source_id=s.id AND n.company_id=p_company_id AND n.this_update>v_end ORDER BY n.this_update,n.recorded_at LIMIT 1)) l
   WHERE s.authority_version_id=a.id AND s.company_id=p_company_id);
  -- Utgåvans egen startlista läses alltid. Den kan ha varit den enda som gällde före slutdatum.
  lists:=lists||ARRAY(SELECT jsonb_array_elements_text(a.crls));
  FOREACH list IN ARRAY lists LOOP
   IF list NOT LIKE '%-----BEGIN X509 CRL-----%' THEN RETURN true; END IF;
   FOR block IN SELECT part FROM regexp_split_to_table(list,'-----BEGIN X509 CRL-----') WITH ORDINALITY p(part,n) WHERE n>1 LOOP
    b:=decode(split_part(block,'-----END',1),'base64');
    -- En tom eller avkortad lista är oläslig.
    IF length(b)<16 THEN RETURN true; END IF;
    h:=gridex_certificate_trust.der_header_v1(b,0);
    IF h[1] IS DISTINCT FROM 48 OR length(b)<>h[2]+h[3] THEN RETURN true; END IF;
    -- Efter serienumret i en spärrpost står alltid en tid (UTCTime eller GeneralizedTime).
    FOREACH serial IN ARRAY serials LOOP
     IF serial IS NOT NULL AND (position(serial||'\x17'::bytea IN b)>0 OR position(serial||'\x18'::bytea IN b)>0) THEN RETURN true; END IF;
    END LOOP;
   END LOOP;
  END LOOP;
 END LOOP;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_alarms_v1()
 RETURNS TABLE(event_key text, kind text, environment text, occurred_at timestamp with time zone, due_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 WITH edition AS MATERIALIZED (
  SELECT a.id,a.company_id,a.environment,a.crls FROM gridex_certificate_trust.authority_versions a WHERE a.valid_from<=now() AND a.valid_to>now()
   UNION ALL SELECT e.id,NULL::uuid,'production',gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls')
    FROM gridex_certificate_trust.platform_recipient_editions e WHERE e.valid_from<=now() AND e.valid_to>now()),
 newest AS MATERIALIZED (
  -- En källa hör till en CA. Därför läses bara den nyaste listan per källa.
  SELECT e.id,e.environment,n.this_update,n.next_update,g.issuer
  FROM edition e JOIN gridex_certificate_trust.crl_sources s ON s.authority_version_id=e.id
  CROSS JOIN LATERAL (SELECT x.crl_pem,x.this_update,x.next_update FROM gridex_certificate_trust.crl_snapshots x
   WHERE x.source_id=s.id AND x.company_id=e.company_id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) n
  CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(n.crl_pem) g),
 used AS (
  SELECT DISTINCT ON (n.id,n.issuer) n.environment,n.issuer,n.next_update FROM newest n WHERE n.issuer IS NOT NULL ORDER BY n.id,n.issuer,n.this_update DESC),
 start AS MATERIALIZED (
  SELECT e.environment,c.pem,g.issuer,g.next_update FROM edition e
  CROSS JOIN LATERAL jsonb_array_elements_text(e.crls) c(pem) CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(c.pem) g
  WHERE g.issuer IS NULL OR NOT EXISTS(SELECT FROM newest n WHERE n.id=e.id AND n.issuer=g.issuer)),
 overdue AS (SELECT DISTINCT u.environment,u.issuer,date_trunc('second',u.next_update) next_update
  FROM (SELECT * FROM used UNION ALL SELECT t.environment,t.issuer,t.next_update FROM start t WHERE t.issuer IS NOT NULL
   -- De godkända utfärdarnas listor larmar som de äldre källorna (SV.03).
   UNION ALL SELECT 'production',g.issuer,l.next_update FROM gridex_certificate_trust.current_issuers_v1() d
    CROSS JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l
    CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(l.crl_pem) g) u WHERE u.next_update<=now())
 SELECT 'crl:'||encode(sha256(o.issuer),'hex')||':'||o.environment||':'||extract(epoch FROM o.next_update)::bigint||CASE WHEN r.remind THEN ':reminder' ELSE '' END,
  CASE WHEN r.remind THEN 'crl_overdue_reminder' ELSE 'crl_overdue' END,o.environment,o.next_update,o.next_update
 FROM overdue o CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM public.ops_alarm_mail_settings s WHERE o.next_update<=now()-make_interval(hours=>s.crl_reminder_hours)) remind) r
 UNION ALL
 -- Utan läsbar tid går det inte att se när listan är för gammal. Det måste någon kontrollera.
 SELECT DISTINCT 'crl:'||encode(sha256(convert_to(t.pem,'UTF8')),'hex')||':'||t.environment||':unreadable','crl_unreadable',t.environment,now(),NULL::timestamptz
 FROM start t WHERE t.issuer IS NULL OR t.next_update IS NULL
UNION ALL
 -- Utan någon hämtad lista är sändningen stoppad.
 SELECT 'crl:issuer:'||d.root_sha256||':missing'||CASE WHEN r.remind THEN ':reminder' ELSE '' END,
  'crl_issuer_missing','production',d.approved_at+interval '1 hour',NULL::timestamptz
 FROM gridex_certificate_trust.current_issuers_v1() d
 CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM public.ops_alarm_mail_settings s
  WHERE d.approved_at+interval '1 hour'<=now()-make_interval(hours=>s.crl_reminder_hours)) remind) r
 WHERE d.approved_at+interval '1 hour'<=now()
  AND NOT EXISTS(SELECT FROM gridex_certificate_trust.issuer_list_v1(d.id))
$function$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.current_issuers_v1(),gridex_certificate_trust.issuer_list_v1(uuid),gridex_certificate_trust.issuer_checked_v1(uuid),
 gridex_certificate_trust.root_pem_v1(bytea),gridex_certificate_trust.issuer_sources_v1(),
 gridex_certificate_trust.issuer_snapshot_v1(uuid,text,text,timestamptz,timestamptz,timestamptz),
 gridex_certificate_trust.issuer_fetch_failure_v1(uuid,text,timestamptz),gridex_certificate_trust.issuer_lists_ready_v1(),
 public.ediel_issuer_crl_status_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_issuer_crl_status_v1(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
