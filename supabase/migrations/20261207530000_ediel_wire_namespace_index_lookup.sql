-- Ediel-rättningsplan steg 1 (S1-C): namnrymdstriggern och kvittensuppslagen.
-- Fel-ID A-NAMNRYMD-TRIGGER och A-KVITTENSUPPSLAG-INDEX (underlag A §4).
--
-- 1. gridex_ediel_wire_namespace.reserve (20260930171116, aldrig omdefinierad)
--    körs vid varje utgående skrivning i ediel_messages, kvittenser inräknade,
--    och via ediel_reserve_wire_reference_namespace_v1 vid sändning. För en rad
--    utan täckning gick den igenom alla utgående EDIFACT-rader i miljön, räknade
--    sha256 för var och en och SQL-tokeniserade varje rad utan täckning.
--
--    Rader utan täckning kan bara vara rader som fanns innan triggern infördes:
--    varje rad som skrivs genom triggern får täckning eller avvisas. De gamla
--    raderna inspekteras därför en gång här, i en idempotent backfill, till
--    legacy_sources (rad, miljö, inspekterade bytes, kvalificerad eller inte)
--    och legacy_keys (nycklarna enligt nuvarande keys(text)). Täckningstabellen
--    rörs inte; den läses också av kvittensägarna som bevis för reservation.
--    Kontrollen blir ett indexuppslag per nyckel. En gammal rad räknas precis
--    som i den tidigare genomsökningen: så länge den finns, är utgående i samma
--    miljö, har de inspekterade bytesen och saknar täckning för dem. En gammal
--    rad som keys(text) inte kunde kvalificera tokeniseras om vid varje
--    reservation, som tidigare, så att fel och kollisioner blir desamma.
--    Skillnad: rader som skrivs med triggern avstängd (session_replication_role
--    = replica) efter denna migrering inspekteras inte. Ingen produktionsväg gör
--    så. Om keys(text) omdefinieras senare måste ledgern byggas om.
--
-- 2. Kvittensuppslag utan index som börjar med referensen:
--    - lib/ediel/core/tenantResolver.ts:118-125 läser ediel_business_references
--      på (reference_type, reference_value) över alla bolag;
--    - lib/inbound-mail/inboundTenantResolver.ts:94-108 gör 8 frågor på
--      referenskolumner i ediel_messages över alla bolag (= ANY);
--    - lib/inbound-mail/inboundMatcher.ts:108-124 läser outbound_requests per
--      bolag på external_reference eller dispatch_batch_key.
--    Delindexen WHERE <kolumn> IS NOT NULL gäller också generiska planer med
--    bundna parametrar (PostgREST). Bolagsfiltren i koden ändras inte här.
--    Tidsgränsen på 2 s som ger tomt svar ändras i S1-B, inte här.
--
-- Repots indexmigreringar körs i migreringstransaktionen, så CONCURRENTLY
-- används inte. ediel_messages-indexen skapas sist så att SHARE-låset hålls så
-- kort som möjligt. Okänd föregångare, ändrad definition (SECURITY DEFINER,
-- search_path) eller ändrad ACL avbryter (fail closed). Inga befintliga
-- RLS-policyer, grants eller TS-filer ändras. Nya tabeller: RLS på och tvingad,
-- inga grants (som reservations/coverage).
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
   '41a708f791942ec4a837e9685c7aee3e4eb35d37d13f6eec71bbca975d77766b') THEN
  RAISE EXCEPTION 'wire_namespace_reserve_predecessor_required: %',coalesce(body_sha,'missing');
 END IF;
 IF to_regprocedure('gridex_ediel_wire_namespace.keys(text)') IS NULL THEN
  RAISE EXCEPTION 'wire_namespace_keys_required';
 END IF;
END $predecessor$;

CREATE TABLE IF NOT EXISTS gridex_ediel_wire_namespace.legacy_sources(
 source_message_id uuid PRIMARY KEY,
 company_id uuid,
 environment text NOT NULL CHECK(environment IN('test','production')),
 payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 qualified boolean NOT NULL,
 failure_sqlstate text,
 inspected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(qualified = (failure_sqlstate IS NULL))
);
CREATE INDEX IF NOT EXISTS ediel_wire_namespace_legacy_unqualified_idx
 ON gridex_ediel_wire_namespace.legacy_sources(environment) WHERE NOT qualified;
CREATE TABLE IF NOT EXISTS gridex_ediel_wire_namespace.legacy_keys(
 environment text NOT NULL CHECK(environment IN('test','production')),
 sender_namespace text NOT NULL,
 application_namespace text NOT NULL,
 reference_kind text NOT NULL CHECK(reference_kind IN('UNB','UNH','BGM','IDE','DM')),
 wire_reference text NOT NULL,
 source_message_id uuid NOT NULL REFERENCES gridex_ediel_wire_namespace.legacy_sources(source_message_id),
 CONSTRAINT legacy_keys_pkey PRIMARY KEY(environment,sender_namespace,application_namespace,reference_kind,wire_reference,source_message_id)
);
ALTER TABLE gridex_ediel_wire_namespace.legacy_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_wire_namespace.legacy_keys FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_wire_namespace.legacy_sources,gridex_ediel_wire_namespace.legacy_keys FROM PUBLIC,anon,authenticated,service_role;

-- One-time inspection of retained rows without coverage, with exactly the
-- former scan's row predicate. Rows already in the ledger are skipped, so a
-- re-run only adds rows that are uncovered and not yet inspected.
DO $backfill$
DECLARE r record; inspected jsonb; failure text;
BEGIN
 FOR r IN SELECT e.id,e.company_id,e.environment,e.raw_payload,encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex') payload_sha256
  FROM public.ediel_messages e
  WHERE e.direction='outbound' AND e.environment IN('test','production') AND left(e.raw_payload,3) IN('UNA','UNB')
   AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex'))
   AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.legacy_sources s WHERE s.source_message_id=e.id)
  ORDER BY e.id
 LOOP
  inspected:=NULL;failure:=NULL;
  BEGIN inspected:=gridex_ediel_wire_namespace.keys(r.raw_payload);
  EXCEPTION WHEN OTHERS THEN failure:=SQLSTATE;
  END;
  INSERT INTO gridex_ediel_wire_namespace.legacy_sources(source_message_id,company_id,environment,payload_sha256,qualified,failure_sqlstate)
   VALUES(r.id,r.company_id,r.environment,r.payload_sha256,failure IS NULL,failure);
  INSERT INTO gridex_ediel_wire_namespace.legacy_keys(environment,sender_namespace,application_namespace,reference_kind,wire_reference,source_message_id)
   SELECT r.environment,k->>'sender',k->>'application',k->>'kind',k->>'value',r.id FROM jsonb_array_elements(coalesce(inspected,'[]')) k
   ON CONFLICT DO NOTHING;
 END LOOP;
END $backfill$;

CREATE OR REPLACE FUNCTION gridex_ediel_wire_namespace.reserve(m public.ediel_messages) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,extensions AS $$
DECLARE keys jsonb; key jsonb; payload_hash text; old public.ediel_messages%rowtype; old_keys jsonb; owner uuid; test_indicator text;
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
 -- Retained legacy rows were inspected once (20261207530000). A ledger row
 -- counts like a row of the former scan: still outbound in this environment,
 -- with the inspected bytes and without coverage for them. An unqualified one
 -- is tokenized again, exactly as the former scan did.
 FOR old IN SELECT e.* FROM gridex_ediel_wire_namespace.legacy_sources s JOIN public.ediel_messages e ON e.id=s.source_message_id
  WHERE s.environment=m.environment AND NOT s.qualified AND e.id<>m.id AND e.direction='outbound' AND e.environment=m.environment AND left(e.raw_payload,3) IN('UNA','UNB')
   AND encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex')=s.payload_sha256
   AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=s.payload_sha256) LOOP
  BEGIN old_keys:=gridex_ediel_wire_namespace.keys(old.raw_payload); EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'ediel_wire_reference_legacy_source_unqualified'; END;
  IF EXISTS(SELECT FROM jsonb_array_elements(keys) k JOIN jsonb_array_elements(old_keys) o ON k=o) THEN RAISE EXCEPTION 'ediel_wire_reference_namespace_collision'; END IF;
 END LOOP;
 -- One primary-key lookup per key in the inspected qualified legacy keys; only
 -- its hits are joined to their message (primary keys).
 FOR key IN SELECT x FROM jsonb_array_elements(keys) x ORDER BY x::text LOOP
  IF EXISTS(WITH hit AS MATERIALIZED(SELECT l.source_message_id FROM gridex_ediel_wire_namespace.legacy_keys l
     WHERE l.environment=m.environment AND l.sender_namespace=key->>'sender' AND l.application_namespace=key->>'application' AND l.reference_kind=key->>'kind' AND l.wire_reference=key->>'value'
      AND l.source_message_id<>m.id)
    SELECT FROM hit JOIN gridex_ediel_wire_namespace.legacy_sources s ON s.source_message_id=hit.source_message_id
     JOIN public.ediel_messages e ON e.id=hit.source_message_id
    WHERE e.direction='outbound' AND e.environment=m.environment AND left(e.raw_payload,3) IN('UNA','UNB')
     AND encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex')=s.payload_sha256
     AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=s.payload_sha256)) THEN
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
  OR f.body_sha<>'41a708f791942ec4a837e9685c7aee3e4eb35d37d13f6eec71bbca975d77766b' THEN
  RAISE EXCEPTION 'wire_namespace_reserve_definition_changed: %',f.body_sha;
 END IF;
 IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE
   has_function_privilege(r,'gridex_ediel_wire_namespace.reserve(public.ediel_messages)','EXECUTE')
   OR has_table_privilege(r,'gridex_ediel_wire_namespace.legacy_sources','SELECT,INSERT,UPDATE,DELETE')
   OR has_table_privilege(r,'gridex_ediel_wire_namespace.legacy_keys','SELECT,INSERT,UPDATE,DELETE'))
  OR EXISTS(SELECT FROM pg_class c WHERE c.oid IN('gridex_ediel_wire_namespace.legacy_sources'::regclass,'gridex_ediel_wire_namespace.legacy_keys'::regclass)
   AND NOT(c.relrowsecurity AND c.relforcerowsecurity)) THEN
  RAISE EXCEPTION 'wire_namespace_ledger_acl_changed';
 END IF;
END $postcondition$;
ANALYZE gridex_ediel_wire_namespace.legacy_sources;
ANALYZE gridex_ediel_wire_namespace.legacy_keys;

-- ACK reference lookups.
CREATE INDEX IF NOT EXISTS ediel_business_references_reference_idx
 ON public.ediel_business_references(reference_type,reference_value);
CREATE INDEX IF NOT EXISTS outbound_requests_company_external_reference_idx
 ON public.outbound_requests(company_id,external_reference) WHERE external_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS outbound_requests_company_dispatch_batch_key_idx
 ON public.outbound_requests(company_id,dispatch_batch_key) WHERE dispatch_batch_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_interchange_reference_lookup_idx
 ON public.ediel_messages(interchange_reference) WHERE interchange_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_transaction_reference_lookup_idx
 ON public.ediel_messages(transaction_reference) WHERE transaction_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_external_reference_lookup_idx
 ON public.ediel_messages(external_reference) WHERE external_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_correlation_reference_lookup_idx
 ON public.ediel_messages(correlation_reference) WHERE correlation_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_original_message_id_lookup_idx
 ON public.ediel_messages(original_message_id) WHERE original_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_original_transaction_id_lookup_idx
 ON public.ediel_messages(original_transaction_id) WHERE original_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_message_reference_lookup_idx
 ON public.ediel_messages(message_reference) WHERE message_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_bgm_reference_lookup_idx
 ON public.ediel_messages(bgm_reference) WHERE bgm_reference IS NOT NULL;
COMMIT;
