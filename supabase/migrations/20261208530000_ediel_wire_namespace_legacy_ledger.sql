-- Ediel-rättningsplan steg 1 (S1-C): namnrymdstriggern. Fel-ID A-NAMNRYMD-TRIGGER
-- (underlag A §4). Kvittensindexen (A-KVITTENSUPPSLAG-INDEX) ligger i
-- 20261208530100-20261208531100, ett index och en tabell per fil och transaktion.
-- scripts/check-wire-namespace-ledger-rebuild.cjs (CI) kräver att senare
-- migreringar som omdefinierar keys-kropparna anropar inspect_legacy_v1().
--
-- gridex_ediel_wire_namespace.reserve (20260930171116, aldrig omdefinierad)
-- körs vid varje utgående skrivning i ediel_messages, kvittenser inräknade, och
-- via ediel_reserve_wire_reference_namespace_v1 vid sändning. För en rad utan
-- täckning gick den igenom alla utgående EDIFACT-rader i miljön, räknade sha256
-- för var och en och SQL-tokeniserade varje rad utan täckning.
--
-- Rader utan täckning är rader från före triggern eller rader som skrivits med
-- triggern avstängd; varje rad som skrivs genom triggern får täckning eller
-- avvisas. inspect_legacy_v1() inspekterar dem till en ledger som bara växer:
--   legacy_sources: rad, miljö, inspekterade bytes (sha256), nyckelfingeravtryck,
--     kvalificerad eller felets SQLSTATE;
--   legacy_keys: nycklarna enligt keys(text) för just de bytesen;
--   legacy_ledger: fingeravtrycket ledgern senast byggdes med.
-- Fingeravtrycket är sha256 av definitionerna (kropp, SECURITY DEFINER,
-- volatilitet och SET-alternativ) för keys(text) och de funktioner den
-- tokeniserar med (wire_tokens_v1, utilts_reference_constraints_v1). reserve()
-- jämför det med katalogen och stoppar med ediel_wire_reference_legacy_ledger_stale
-- om de skiljer sig (fail closed). En migrering som omdefinierar någon av dem
-- måste därför avslutas med SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
-- Samma anrop tar in rader som skrivits eller ändrats med triggern avstängd;
-- rader vars bytes eller miljö ändrats inspekteras på nytt, inte bara nya id.
--
-- reserve() byts med CREATE OR REPLACE. Allt utom genomsökningen är detsamma.
-- En ledgerrad räknas precis som en rad i den tidigare genomsökningen: raden
-- finns, är utgående i samma miljö, har de inspekterade bytesen och saknar
-- täckning för dem. Kvalificerade rader slås upp med ett primärnyckeluppslag per
-- nyckel. En rad som keys(text) inte kunde kvalificera tokeniseras om vid varje
-- reservation, som tidigare. Förekommer både en sådan rad och en kolliderande rad
-- blir felet alltid ediel_wire_reference_legacy_source_unqualified (tidigare den
-- som kom först i heap-ordning). Ingen TS-kod grenar på den felkoden.
--
-- Täckningstabellen rörs inte; kvittensägarna läser den som bevis för
-- reservation. Filen läser ediel_messages och coverage men tar inga lås som
-- blockerar skrivningar i ediel_messages, outbound_requests eller
-- ediel_business_references. Okänd föregångare, ändrad definition (SECURITY
-- DEFINER, search_path) eller ändrad ACL avbryter (fail closed). Nya tabeller:
-- RLS på och tvingad, inga grants (som reservations/coverage). Inga DELETE.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '600s';

DO $predecessor$
DECLARE body_sha text;
BEGIN
 SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') INTO body_sha FROM pg_proc
  WHERE oid=to_regprocedure('gridex_ediel_wire_namespace.reserve(public.ediel_messages)');
 -- 20260930171116 (predecessor) or this migration (idempotent re-run).
 IF body_sha IS NULL OR body_sha NOT IN('7ac69889ebbdcece738eaa5f344d38bef185dd135bcf0363206f160cf188d015',
   '3fbde9f8fbb95445725ddf8a2deb7fc0f29c99be037004104511a1d3e74d600f') THEN
  RAISE EXCEPTION 'wire_namespace_reserve_predecessor_required: %',coalesce(body_sha,'missing');
 END IF;
 IF to_regprocedure('gridex_ediel_wire_namespace.keys(text)') IS NULL
  OR to_regprocedure('gridex_utilts_binding.wire_tokens_v1(text)') IS NULL
  OR to_regprocedure('gridex_ediel_ack_guide.utilts_reference_constraints_v1()') IS NULL THEN
  RAISE EXCEPTION 'wire_namespace_keys_required';
 END IF;
END $predecessor$;

CREATE TABLE IF NOT EXISTS gridex_ediel_wire_namespace.legacy_ledger(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 keys_fingerprint text NOT NULL CHECK(keys_fingerprint ~ '^[a-f0-9]{64}$'),
 inspected_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS gridex_ediel_wire_namespace.legacy_sources(
 source_message_id uuid NOT NULL,
 payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 keys_fingerprint text NOT NULL CHECK(keys_fingerprint ~ '^[a-f0-9]{64}$'),
 company_id uuid,
 environment text NOT NULL CHECK(environment IN('test','production')),
 qualified boolean NOT NULL,
 failure_sqlstate text,
 inspected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(qualified = (failure_sqlstate IS NULL)),
 CONSTRAINT legacy_sources_pkey PRIMARY KEY(source_message_id,environment,payload_sha256,keys_fingerprint)
);
CREATE INDEX IF NOT EXISTS ediel_wire_namespace_legacy_unqualified_idx
 ON gridex_ediel_wire_namespace.legacy_sources(environment,keys_fingerprint) WHERE NOT qualified;
CREATE TABLE IF NOT EXISTS gridex_ediel_wire_namespace.legacy_keys(
 environment text NOT NULL CHECK(environment IN('test','production')),
 sender_namespace text NOT NULL,
 application_namespace text NOT NULL,
 reference_kind text NOT NULL CHECK(reference_kind IN('UNB','UNH','BGM','IDE','DM')),
 wire_reference text NOT NULL,
 keys_fingerprint text NOT NULL,
 source_message_id uuid NOT NULL,
 payload_sha256 text NOT NULL,
 CONSTRAINT legacy_keys_pkey PRIMARY KEY(environment,sender_namespace,application_namespace,reference_kind,wire_reference,keys_fingerprint,source_message_id,payload_sha256),
 CONSTRAINT legacy_keys_source_fkey FOREIGN KEY(source_message_id,environment,payload_sha256,keys_fingerprint)
  REFERENCES gridex_ediel_wire_namespace.legacy_sources(source_message_id,environment,payload_sha256,keys_fingerprint)
);
ALTER TABLE gridex_ediel_wire_namespace.legacy_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_ledger FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_keys FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_wire_namespace.legacy_ledger,gridex_ediel_wire_namespace.legacy_sources,gridex_ediel_wire_namespace.legacy_keys
 FROM PUBLIC,anon,authenticated,service_role;

-- Definitions that decide which keys a payload has: identity, body, SECURITY
-- DEFINER, volatility and SET options (e.g. search_path) of each function.
CREATE OR REPLACE FUNCTION gridex_ediel_wire_namespace.keys_fingerprint_v1() RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(coalesce(string_agg(concat_ws(E'\n',p.oid::regprocedure::text,'prosecdef='||p.prosecdef::text,
   'provolatile='||p.provolatile::text,'proconfig='||coalesce(array_to_string(p.proconfig,E'\x1f'),''),p.prosrc),E'\n' ORDER BY p.oid::regprocedure::text),''),'UTF8')),'hex')
 FROM pg_proc p
 WHERE p.oid IN(to_regprocedure('gridex_ediel_wire_namespace.keys(text)'),to_regprocedure('gridex_utilts_binding.wire_tokens_v1(text)'),
  to_regprocedure('gridex_ediel_ack_guide.utilts_reference_constraints_v1()'))
$$;

-- Inspects every outbound EDIFACT row without coverage that is not yet in the
-- ledger with its current bytes and the current fingerprint, with exactly the
-- former scan's row predicate. Append-only; returns the number inspected.
CREATE OR REPLACE FUNCTION gridex_ediel_wire_namespace.inspect_legacy_v1() RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE fp text:=gridex_ediel_wire_namespace.keys_fingerprint_v1(); r record; inspected jsonb; failure text; n integer:=0;
BEGIN
 FOR r IN SELECT e.id,e.company_id,e.environment,e.raw_payload,encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex') payload_sha256
  FROM public.ediel_messages e
  WHERE e.direction='outbound' AND e.environment IN('test','production') AND left(e.raw_payload,3) IN('UNA','UNB')
   AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex'))
  ORDER BY e.id
 LOOP
  CONTINUE WHEN EXISTS(SELECT FROM gridex_ediel_wire_namespace.legacy_sources s
   WHERE s.source_message_id=r.id AND s.environment=r.environment AND s.payload_sha256=r.payload_sha256 AND s.keys_fingerprint=fp);
  inspected:=NULL;failure:=NULL;
  BEGIN inspected:=gridex_ediel_wire_namespace.keys(r.raw_payload);
  EXCEPTION WHEN OTHERS THEN failure:=SQLSTATE;
  END;
  INSERT INTO gridex_ediel_wire_namespace.legacy_sources(source_message_id,payload_sha256,keys_fingerprint,company_id,environment,qualified,failure_sqlstate)
   VALUES(r.id,r.payload_sha256,fp,r.company_id,r.environment,failure IS NULL,failure);
  INSERT INTO gridex_ediel_wire_namespace.legacy_keys(environment,sender_namespace,application_namespace,reference_kind,wire_reference,keys_fingerprint,source_message_id,payload_sha256)
   SELECT r.environment,k->>'sender',k->>'application',k->>'kind',k->>'value',fp,r.id,r.payload_sha256 FROM jsonb_array_elements(coalesce(inspected,'[]')) k
   ON CONFLICT DO NOTHING;
  n:=n+1;
 END LOOP;
 INSERT INTO gridex_ediel_wire_namespace.legacy_ledger(singleton,keys_fingerprint,inspected_at) VALUES(true,fp,clock_timestamp())
  ON CONFLICT(singleton) DO UPDATE SET keys_fingerprint=EXCLUDED.keys_fingerprint,inspected_at=EXCLUDED.inspected_at;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_wire_namespace.keys_fingerprint_v1(),gridex_ediel_wire_namespace.inspect_legacy_v1()
 FROM PUBLIC,anon,authenticated,service_role;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();

CREATE OR REPLACE FUNCTION gridex_ediel_wire_namespace.reserve(m public.ediel_messages) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,extensions AS $$
DECLARE keys jsonb; key jsonb; payload_hash text; old public.ediel_messages%rowtype; old_keys jsonb; owner uuid; test_indicator text; fp text;
BEGIN
 IF m.direction IS DISTINCT FROM 'outbound' THEN RETURN; END IF;
 IF nullif(m.raw_payload,'') IS NULL THEN RETURN; END IF;
 IF left(m.raw_payload,3) NOT IN('UNA','UNB') THEN
  IF m.message_family IN('PRODAT','UTILTS','UTILTS_ERR','APERAK','CONTRL') THEN RAISE EXCEPTION 'ediel_wire_reference_source_invalid'; END IF;
  RETURN;
 END IF;
 IF m.company_id IS NULL OR m.environment NOT IN('test','production') OR m.id IS NULL THEN RAISE EXCEPTION 'ediel_wire_reference_source_invalid'; END IF;
 keys:=gridex_ediel_wire_namespace.keys(m.raw_payload);
 SELECT coalesce(x#>>'{elements,11,0}','') INTO test_indicator FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) x WHERE x->>'tag'='UNB';
 IF test_indicator NOT IN('','1') OR m.environment IS DISTINCT FROM (CASE WHEN test_indicator='1' THEN 'test' ELSE 'production' END) THEN RAISE EXCEPTION 'ediel_wire_reference_source_invalid'; END IF;
 payload_hash:=encode(digest(convert_to(m.raw_payload,'UTF8'),'sha256'),'hex');
 -- Stable lock order makes shared-sender concurrency atomic across tenants.
 FOR key IN SELECT x FROM jsonb_array_elements(keys) x ORDER BY x::text LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(m.environment||':'||key::text,0));
 END LOOP;
 IF EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=m.id AND c.payload_sha256=payload_hash AND c.company_id=m.company_id AND c.environment=m.environment) THEN
  IF EXISTS(SELECT FROM jsonb_array_elements(keys) k WHERE NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.reservations r WHERE r.environment=m.environment AND r.sender_namespace=k->>'sender' AND r.application_namespace=k->>'application' AND r.reference_kind=k->>'kind' AND r.wire_reference=k->>'value' AND r.source_message_id=m.id AND r.company_id=m.company_id)) THEN RAISE EXCEPTION 'ediel_wire_reference_reservation_missing'; END IF;
  RETURN;
 END IF;
 -- Retained rows without coverage are read from the inspected ledger
 -- (inspect_legacy_v1). A ledger built with other key-deciding bodies is not
 -- trusted: fail closed until it is rebuilt.
 fp:=gridex_ediel_wire_namespace.keys_fingerprint_v1();
 IF NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.legacy_ledger g WHERE g.keys_fingerprint=fp) THEN
  RAISE EXCEPTION 'ediel_wire_reference_legacy_ledger_stale';
 END IF;
 -- A ledger row counts like a row of the former scan: still outbound in this
 -- environment, with the inspected bytes and without coverage for them. An
 -- unqualified one is tokenized again, exactly as the former scan did.
 FOR old IN SELECT e.* FROM gridex_ediel_wire_namespace.legacy_sources s JOIN public.ediel_messages e ON e.id=s.source_message_id
  WHERE s.environment=m.environment AND s.keys_fingerprint=fp AND NOT s.qualified AND e.id<>m.id AND e.direction='outbound' AND e.environment=m.environment AND left(e.raw_payload,3) IN('UNA','UNB')
   AND encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex')=s.payload_sha256
   AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=s.payload_sha256) LOOP
  BEGIN old_keys:=gridex_ediel_wire_namespace.keys(old.raw_payload); EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'ediel_wire_reference_legacy_source_unqualified'; END;
  IF EXISTS(SELECT FROM jsonb_array_elements(keys) k JOIN jsonb_array_elements(old_keys) o ON k=o) THEN RAISE EXCEPTION 'ediel_wire_reference_namespace_collision'; END IF;
 END LOOP;
 -- One primary-key lookup per key in the inspected qualified legacy keys; only
 -- its hits are joined to their message (primary key).
 FOR key IN SELECT x FROM jsonb_array_elements(keys) x ORDER BY x::text LOOP
  IF EXISTS(WITH hit AS MATERIALIZED(SELECT l.source_message_id,l.payload_sha256 FROM gridex_ediel_wire_namespace.legacy_keys l
     WHERE l.environment=m.environment AND l.sender_namespace=key->>'sender' AND l.application_namespace=key->>'application' AND l.reference_kind=key->>'kind' AND l.wire_reference=key->>'value'
      AND l.keys_fingerprint=fp AND l.source_message_id<>m.id)
    SELECT FROM hit JOIN public.ediel_messages e ON e.id=hit.source_message_id
    WHERE e.direction='outbound' AND e.environment=m.environment AND left(e.raw_payload,3) IN('UNA','UNB')
     AND encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex')=hit.payload_sha256
     AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=hit.payload_sha256)) THEN
   RAISE EXCEPTION 'ediel_wire_reference_namespace_collision';
  END IF;
 END LOOP;
 FOR key IN SELECT x FROM jsonb_array_elements(keys) x ORDER BY x::text LOOP
  INSERT INTO gridex_ediel_wire_namespace.reservations(environment,sender_namespace,application_namespace,reference_kind,wire_reference,source_message_id,company_id,first_payload_sha256)
   VALUES(m.environment,key->>'sender',key->>'application',key->>'kind',key->>'value',m.id,m.company_id,payload_hash) ON CONFLICT DO NOTHING;
  SELECT source_message_id INTO owner FROM gridex_ediel_wire_namespace.reservations WHERE environment=m.environment AND sender_namespace=key->>'sender' AND application_namespace=key->>'application' AND reference_kind=key->>'kind' AND wire_reference=key->>'value';
  IF owner IS DISTINCT FROM m.id OR NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.reservations WHERE environment=m.environment AND sender_namespace=key->>'sender' AND application_namespace=key->>'application' AND reference_kind=key->>'kind' AND wire_reference=key->>'value' AND company_id=m.company_id) THEN RAISE EXCEPTION 'ediel_wire_reference_namespace_collision'; END IF;
 END LOOP;
 INSERT INTO gridex_ediel_wire_namespace.coverage VALUES(m.id,payload_hash,m.company_id,m.environment)
  ON CONFLICT(source_message_id) DO UPDATE SET payload_sha256=EXCLUDED.payload_sha256,company_id=EXCLUDED.company_id,environment=EXCLUDED.environment;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_wire_namespace.reserve(public.ediel_messages) FROM PUBLIC,anon,authenticated,service_role;

DO $postcondition$
DECLARE f record;
BEGIN
 SELECT p.prosecdef,p.proconfig,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') body_sha INTO STRICT f FROM pg_proc p
  WHERE p.oid='gridex_ediel_wire_namespace.reserve(public.ediel_messages)'::regprocedure;
 IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, extensions']
  OR f.body_sha<>'3fbde9f8fbb95445725ddf8a2deb7fc0f29c99be037004104511a1d3e74d600f' THEN
  RAISE EXCEPTION 'wire_namespace_reserve_definition_changed: %',f.body_sha;
 END IF;
 IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE
   has_function_privilege(r,'gridex_ediel_wire_namespace.reserve(public.ediel_messages)','EXECUTE')
   OR has_function_privilege(r,'gridex_ediel_wire_namespace.keys_fingerprint_v1()','EXECUTE')
   OR has_function_privilege(r,'gridex_ediel_wire_namespace.inspect_legacy_v1()','EXECUTE')
   OR has_table_privilege(r,'gridex_ediel_wire_namespace.legacy_ledger','SELECT,INSERT,UPDATE,DELETE')
   OR has_table_privilege(r,'gridex_ediel_wire_namespace.legacy_sources','SELECT,INSERT,UPDATE,DELETE')
   OR has_table_privilege(r,'gridex_ediel_wire_namespace.legacy_keys','SELECT,INSERT,UPDATE,DELETE'))
  OR EXISTS(SELECT FROM pg_class c WHERE c.oid IN('gridex_ediel_wire_namespace.legacy_ledger'::regclass,
   'gridex_ediel_wire_namespace.legacy_sources'::regclass,'gridex_ediel_wire_namespace.legacy_keys'::regclass)
   AND NOT(c.relrowsecurity AND c.relforcerowsecurity)) THEN
  RAISE EXCEPTION 'wire_namespace_ledger_acl_changed';
 END IF;
 IF NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.legacy_ledger WHERE keys_fingerprint=gridex_ediel_wire_namespace.keys_fingerprint_v1()) THEN
  RAISE EXCEPTION 'wire_namespace_ledger_not_built';
 END IF;
END $postcondition$;
ANALYZE gridex_ediel_wire_namespace.legacy_sources;
ANALYZE gridex_ediel_wire_namespace.legacy_keys;
COMMIT;
