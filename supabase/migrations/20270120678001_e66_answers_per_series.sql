-- r4456: 6.3, NY.54, SV.04, TR.08
-- UTILTS 25-A-5 s. 101: APERAK och UTILTS-ERR inom 30 minuter, också för en fil med många serier.
-- Varje svar läste alla tidigare svar på samma fil, och sökte dem bland alla bolagets svar. Arbetet växte därför i kvadrat.
-- Regler, svar, fel och låsordning är oförändrade.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE INDEX witnesses_related_message_idx ON gridex_ediel_outbound_owner.witnesses(related_message_id);
CREATE INDEX negative_witnesses_source_message_idx ON gridex_ediel_common_header.negative_witnesses(source_message_id);
CREATE INDEX creation_receipts_source_message_idx ON gridex_ediel_ack_replay.creation_receipts(source_message_id);

-- Ett svar som enligt sitt skapandekvitto hör till en annan serie kan aldrig vara svaret på den efterfrågade serien. Det avgör
-- redan matches_business_sequence_v1. Sådana svar läses inte. Svar på hela filen och svar utan kvitto läses som förut.
DO $answers$ DECLARE v record; body text; BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)','a5ab26b68cade8baadbf972960945e01'),
    ('gridex_ediel_ack_replay.read_v1(uuid,text,uuid,uuid,text,text,text)','fd0cd795f1bd4f3dcb75fa92b0459a6f'),
    ('public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)','9e1da77e4b83d3417934f939e88c89ad')
  ) x(own,predecessor) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure)<>v.predecessor THEN RAISE EXCEPTION 'series_answers_predecessor_changed:%',v.own; END IF;
  END LOOP;
  FOR v IN SELECT step,own,array_agg(ARRAY[old_text,new_text] ORDER BY n) AS changes FROM (VALUES
    (0,0,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$read_outbound_originals_v1(p_source uuid, p_family text, p_ack uuid)$o$,
      $o$read_series_originals_v1(p_source uuid, p_family text, p_references text[])$o$),
    (0,1,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$DECLARE source public.ediel_messages%rowtype;ack$o$,
      $o$DECLARE candidates uuid[];source public.ediel_messages%rowtype;ack$o$),
    (0,2,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$ FOR ack IN SELECT m.*$o$,
      $o$ -- De svar som är knutna till filen hämtas genom sina egna index. Tidigare prövades alla bolagets svar för varje fil.
 SELECT array_agg(m.id) INTO candidates FROM public.ediel_messages m WHERE m.id IN (
   SELECT x.id FROM public.ediel_messages x WHERE x.related_message_id=source.id
   UNION SELECT c.source_message_id FROM gridex_ediel_outbound_owner.witnesses w JOIN gridex_ediel_outbound_owner.consumptions c ON c.witness_id=w.id WHERE w.related_message_id=source.id
   UNION SELECT c.ack_message_id FROM gridex_ediel_common_header.negative_witnesses w JOIN gridex_ediel_common_header.negative_consumptions c ON c.witness_id=w.id WHERE w.source_message_id=source.id
   UNION SELECT r.ack_message_id FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.source_message_id=source.id)
  AND m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family
  AND (m.related_message_id=source.id OR EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id WHERE c.source_message_id=m.id AND w.related_message_id=source.id)
   OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id WHERE c.ack_message_id=m.id AND w.source_message_id=source.id) OR EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.ack_message_id=m.id AND r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.source_payload_hash=source_hash AND r.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')));
 -- En äldre CONTRL utan knytning hittas genom sin UCI-referens. En fil som inte innehåller referensen kan inte ha den.
 IF p_family='CONTRL' THEN
  SELECT coalesce(candidates,'{}')||coalesce(array_agg(m.id),'{}') INTO candidates FROM public.ediel_messages m WHERE m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family
   AND m.id<>ALL(coalesce(candidates,'{}')) AND NOT (source_envelope_known AND coalesce(source_envelope->>'uciReference' ~ '^[A-Za-z0-9_-]+$',false)
    AND strpos(m.raw_payload,source_envelope->>'uciReference')=0 AND strpos(m.raw_payload,E'\n')=0 AND strpos(m.raw_payload,E'\r')=0)
   AND CASE WHEN source_envelope_known AND (m.company_id IS DISTINCT FROM company OR m.environment IS DISTINCT FROM source.environment OR source_envelope IS NULL OR gridex_ack_authority.wire_v1(m.raw_payload)->>'uciRef' IS DISTINCT FROM source_envelope->>'uciReference') THEN false ELSE gridex_ediel_technical_ack.retained_source_v1(m,false)=source.id END;
 END IF;
 FOR ack IN SELECT m.*$o$),
    (0,3,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$SELECT m.* FROM public.ediel_messages m WHERE m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family AND (p_ack IS NULL OR m.id=p_ack)
  AND (m.related_message_id=source.id OR EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id WHERE c.source_message_id=m.id AND w.related_message_id=source.id)
   OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id WHERE c.ack_message_id=m.id AND w.source_message_id=source.id) OR EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.ack_message_id=m.id AND r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.source_payload_hash=source_hash AND r.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) OR (p_family='CONTRL' AND CASE WHEN source_envelope_known AND (m.company_id IS DISTINCT FROM company OR m.environment IS DISTINCT FROM source.environment OR source_envelope IS NULL OR gridex_ack_authority.wire_v1(m.raw_payload)->>'uciRef' IS DISTINCT FROM source_envelope->>'uciReference') THEN false ELSE gridex_ediel_technical_ack.retained_source_v1(m,false)=source.id END))$o$,
      $o$SELECT m.* FROM public.ediel_messages m WHERE m.id=ANY(candidates) AND NOT EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts own
   WHERE own.ack_message_id=m.id AND own.sequence_field='relatedTransactionReference' AND own.sequence_value<>ALL(p_references))$o$),
    (1,4,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$DECLARE source public.ediel_messages%rowtype;ack$o$,
      $o$DECLARE candidates uuid[];source public.ediel_messages%rowtype;ack$o$),
    (1,5,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$ FOR ack IN SELECT m.*$o$,
      $o$ -- De svar som är knutna till filen hämtas genom sina egna index. Tidigare prövades alla bolagets svar för varje fil.
 SELECT array_agg(m.id) INTO candidates FROM public.ediel_messages m WHERE m.id IN (
   SELECT x.id FROM public.ediel_messages x WHERE x.related_message_id=source.id
   UNION SELECT c.source_message_id FROM gridex_ediel_outbound_owner.witnesses w JOIN gridex_ediel_outbound_owner.consumptions c ON c.witness_id=w.id WHERE w.related_message_id=source.id
   UNION SELECT c.ack_message_id FROM gridex_ediel_common_header.negative_witnesses w JOIN gridex_ediel_common_header.negative_consumptions c ON c.witness_id=w.id WHERE w.source_message_id=source.id
   UNION SELECT r.ack_message_id FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.source_message_id=source.id)
  AND m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family
  AND (m.related_message_id=source.id OR EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id WHERE c.source_message_id=m.id AND w.related_message_id=source.id)
   OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id WHERE c.ack_message_id=m.id AND w.source_message_id=source.id) OR EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.ack_message_id=m.id AND r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.source_payload_hash=source_hash AND r.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')));
 -- En äldre CONTRL utan knytning hittas genom sin UCI-referens. En fil som inte innehåller referensen kan inte ha den.
 IF p_family='CONTRL' THEN
  SELECT coalesce(candidates,'{}')||coalesce(array_agg(m.id),'{}') INTO candidates FROM public.ediel_messages m WHERE m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family
   AND m.id<>ALL(coalesce(candidates,'{}')) AND NOT (source_envelope_known AND coalesce(source_envelope->>'uciReference' ~ '^[A-Za-z0-9_-]+$',false)
    AND strpos(m.raw_payload,source_envelope->>'uciReference')=0 AND strpos(m.raw_payload,E'\n')=0 AND strpos(m.raw_payload,E'\r')=0)
   AND CASE WHEN source_envelope_known AND (m.company_id IS DISTINCT FROM company OR m.environment IS DISTINCT FROM source.environment OR source_envelope IS NULL OR gridex_ack_authority.wire_v1(m.raw_payload)->>'uciRef' IS DISTINCT FROM source_envelope->>'uciReference') THEN false ELSE gridex_ediel_technical_ack.retained_source_v1(m,false)=source.id END;
 END IF;
 FOR ack IN SELECT m.*$o$),
    (1,6,'gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid)',
      $o$SELECT m.* FROM public.ediel_messages m WHERE m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family AND (p_ack IS NULL OR m.id=p_ack)
  AND (m.related_message_id=source.id OR EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id WHERE c.source_message_id=m.id AND w.related_message_id=source.id)
   OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id WHERE c.ack_message_id=m.id AND w.source_message_id=source.id) OR EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.ack_message_id=m.id AND r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.source_payload_hash=source_hash AND r.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) OR (p_family='CONTRL' AND CASE WHEN source_envelope_known AND (m.company_id IS DISTINCT FROM company OR m.environment IS DISTINCT FROM source.environment OR source_envelope IS NULL OR gridex_ack_authority.wire_v1(m.raw_payload)->>'uciRef' IS DISTINCT FROM source_envelope->>'uciReference') THEN false ELSE gridex_ediel_technical_ack.retained_source_v1(m,false)=source.id END))$o$,
      $o$SELECT m.* FROM public.ediel_messages m WHERE m.id=ANY(candidates) AND (p_ack IS NULL OR m.id=p_ack)$o$),
    (2,7,'gridex_ediel_ack_replay.read_v1(uuid,text,uuid,uuid,text,text,text)',
      $o$basis:=gridex_ack_authority.read_outbound_originals_v1(source.id,family);$o$,
      $o$basis:=gridex_ack_authority.read_series_originals_v1(source.id,family,CASE WHEN sequence_field='relatedTransactionReference' THEN ARRAY[sequence_value] END);$o$),
    (3,8,'public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)',
      $o$public.gridex_read_outbound_acks_for_source_v2(p_source_message_id uuid, p_ack_family text, p_actor_user_id uuid, p_phase text)$o$,
      $o$public.gridex_read_outbound_acks_for_series_v1(p_source_message_id uuid, p_ack_family text, p_actor_user_id uuid, p_phase text, p_references text[])$o$),
    (3,9,'public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)',
      $o$ basis:=gridex_ack_authority.read_outbound_originals_v1(s.id,p_ack_family);$o$,
      $o$ IF p_references IS NULL OR cardinality(p_references)=0 OR array_position(p_references,NULL) IS NOT NULL THEN RAISE EXCEPTION 'ediel_ack_replay_scope_required' USING ERRCODE='22023';END IF;
 basis:=gridex_ack_authority.read_series_originals_v1(s.id,p_ack_family,p_references);$o$)
  ) x(step,n,own,old_text,new_text) GROUP BY step,own ORDER BY step LOOP
    body:=pg_get_functiondef(v.own::regprocedure);
    FOR i IN 1..array_length(v.changes,1) LOOP
      IF length(body)-length(replace(body,v.changes[i][1],''))<>length(v.changes[i][1]) THEN RAISE EXCEPTION 'series_answers_text_missing:%:%',v.own,v.changes[i][1]; END IF;
      body:=replace(body,v.changes[i][1],v.changes[i][2]);
    END LOOP;
    EXECUTE body;
  END LOOP;
END $answers$;
REVOKE ALL ON FUNCTION gridex_ack_authority.read_series_originals_v1(uuid,text,text[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_read_outbound_acks_for_series_v1(uuid,text,uuid,text,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_outbound_acks_for_series_v1(uuid,text,uuid,text,text[]) TO service_role;

-- Varje sparat värde söker sitt normaliserade värde. Utan index lästes bolagets alla värden för varje nytt värde.
CREATE INDEX normalized_metering_values_source_value_idx ON public.normalized_metering_values(company_id,source_metering_value_id);
-- 2. En stor fil sparas och besvaras i många korta transaktioner. Varje transaktion läste hela filen på nytt. Läsningen av samma text är
--    alltid densamma. Därför behålls den mellan transaktionerna, under filens och läsarens namn. Lås, ägare, behörighet och kontrollsummor
--    prövas som förut varje gång. Ändras en läsare gäller inte det som är sparat: versionen räknas ur alla funktioner som läser filer.
CREATE UNLOGGED TABLE gridex_utilts_binding.kept_readings(
 content_sha256 bytea NOT NULL,reader text NOT NULL,version text NOT NULL,source_id uuid NOT NULL REFERENCES public.ediel_messages(id) ON DELETE CASCADE,
 reading jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(content_sha256,reader,version));
CREATE INDEX kept_readings_source_idx ON gridex_utilts_binding.kept_readings(source_id);
CREATE INDEX kept_readings_created_idx ON gridex_utilts_binding.kept_readings(created_at);
ALTER TABLE gridex_utilts_binding.kept_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_utilts_binding.kept_readings ALTER COLUMN reading SET STORAGE EXTERNAL;
REVOKE ALL ON gridex_utilts_binding.kept_readings FROM PUBLIC,anon,authenticated,service_role;
-- Raden pekar på en behållen läsning i stället för att kopiera den.
ALTER TABLE gridex_utilts_binding.prepared_readings ADD COLUMN kept_version text;

-- Versionen av alla funktioner som läser filer. En ny eller ändrad funktion ger en ny version.
CREATE FUNCTION gridex_utilts_binding.reader_version_v1() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $version$
 SELECT md5(string_agg(oid::text||':'||xmin::text,',' ORDER BY oid)) FROM pg_proc WHERE pronamespace IN ('gridex_utilts_binding'::regnamespace,
  'gridex_received_sources'::regnamespace,'gridex_ack_authority'::regnamespace,'gridex_ediel_technical_ack'::regnamespace,'gridex_ediel_ack_guide'::regnamespace)
$version$;

CREATE OR REPLACE FUNCTION gridex_utilts_binding.prepared_reading_v1(p_reader text,p_content text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE own bytea:=sha256(convert_to(p_content,'UTF8')); reading jsonb;
BEGIN
 -- Volatile, so that a reading made earlier in the same statement is seen. In plpgsql, so that the query is planned once per session.
 SELECT CASE WHEN p.kept_version IS NULL THEN p.reading ELSE (SELECT k.reading FROM gridex_utilts_binding.kept_readings k
    WHERE k.content_sha256=p.content_sha256 AND k.reader=p.reader AND k.version=p.kept_version) END INTO reading
   FROM gridex_utilts_binding.prepared_readings p WHERE p.content_sha256=own AND p.reader=p_reader AND p.transaction_id=pg_current_xact_id_if_assigned();
 -- A reading that is kept for the file is found also where the transaction has not asked for it, here without writing anything.
 IF reading IS NULL AND octet_length(p_content)>=32768 THEN
  SELECT CASE WHEN k.version=gridex_utilts_binding.reader_version_v1() THEN k.reading END INTO reading FROM gridex_utilts_binding.kept_readings k
    WHERE k.content_sha256=own AND k.reader=p_reader ORDER BY k.created_at DESC LIMIT 1;
 END IF;
 -- Joined with an empty value of its own kind, so that the caller gets the reading itself and not a reference that is fetched at every use.
 RETURN CASE jsonb_typeof(reading) WHEN 'array' THEN '[]'::jsonb||reading WHEN 'object' THEN '{}'::jsonb||reading ELSE reading END;
END $read$;

-- Samma nyckel som förut. I plpgsql planeras frågan en gång per anslutning och inte vid varje anrop.
CREATE OR REPLACE FUNCTION gridex_utilts_binding.readings_key_v1(VARIADIC p_parts text[]) RETURNS text
 LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $key$
DECLARE part text; own text;
BEGIN
 FOREACH part IN ARRAY coalesce(p_parts,'{}') LOOP own:=concat(own,coalesce(octet_length(part)::text,'-'),':',part); END LOOP;
 RETURN own;
END $key$;

CREATE FUNCTION gridex_utilts_binding.kept_version_v1() RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $version$
DECLARE known text:=gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.kept_version_v1','')#>>'{}';
BEGIN
 IF known IS NULL THEN
  known:=gridex_utilts_binding.reader_version_v1();
  PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.kept_version_v1','',to_jsonb(known));
 END IF;
 RETURN known;
END $version$;

-- Sant när läsningen finns behållen. Transaktionen får då en egen rad som pekar på den.
CREATE FUNCTION gridex_utilts_binding.use_kept_reading_v1(p_reader text,p_hash bytea) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $use$
DECLARE own text;
BEGIN
 IF NOT EXISTS(SELECT FROM gridex_utilts_binding.kept_readings k WHERE k.content_sha256=p_hash AND k.reader=p_reader) THEN RETURN false; END IF;
 own:=gridex_utilts_binding.kept_version_v1();
 INSERT INTO gridex_utilts_binding.prepared_readings(reader,content_sha256,reading,kept_version)
  SELECT k.reader,k.content_sha256,'null',k.version FROM gridex_utilts_binding.kept_readings k
  WHERE k.content_sha256=p_hash AND k.reader=p_reader AND k.version=own ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $use$;

CREATE FUNCTION gridex_utilts_binding.kept_reading_v1(p_reader text,p_key text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $kept$
DECLARE own jsonb:=gridex_utilts_binding.prepared_reading_v1(p_reader,p_key);
BEGIN
 IF own IS NULL AND gridex_utilts_binding.use_kept_reading_v1(p_reader,sha256(convert_to(p_key,'UTF8'))) THEN
  own:=gridex_utilts_binding.prepared_reading_v1(p_reader,p_key);
 END IF;
 RETURN own;
END $kept$;

-- Behåller transaktionens egna läsningar av filen. Skriver någon annan samtidigt väntar den inte: läsningen görs då om nästa gång.
CREATE FUNCTION gridex_utilts_binding.keep_readings_v1(p_source uuid,p_readers text[]) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $keep$
DECLARE own text:=gridex_utilts_binding.kept_version_v1();
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('gridex_kept_readings',0)) THEN RETURN; END IF;
 DELETE FROM gridex_utilts_binding.kept_readings WHERE created_at<clock_timestamp()-interval '1 day' OR (source_id=p_source AND version<>own);
 INSERT INTO gridex_utilts_binding.kept_readings(content_sha256,reader,version,source_id,reading)
  SELECT p.content_sha256,p.reader,own,p_source,p.reading FROM gridex_utilts_binding.prepared_readings p
  WHERE p.transaction_id=pg_current_xact_id() AND p.reader=ANY(p_readers) AND p.kept_version IS NULL ON CONFLICT DO NOTHING;
END $keep$;

-- Alla serier i en enda genomläsning, samma urval som series_tokens_v1.
CREATE FUNCTION gridex_utilts_binding.keep_series_v1(p_source uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $series$
DECLARE raw text; tokens jsonb; raw_hash text;
BEGIN
 SELECT raw_payload INTO raw FROM public.ediel_messages WHERE id=p_source AND direction='inbound' AND message_family='UTILTS' AND message_code='E66';
 IF raw IS NULL OR octet_length(raw)<32768 THEN RETURN; END IF;
 raw_hash:=gridex_utilts_binding.source_hash_v1(p_source,raw);
 IF gridex_utilts_binding.use_kept_reading_v1('gridex_utilts_binding.keep_series_v1',decode(raw_hash,'hex')) THEN RETURN; END IF;
 PERFORM gridex_utilts_binding.prepare_readings_v1(raw);
 tokens:=gridex_utilts_binding.wire_tokens_v1(raw);
 IF tokens IS NULL OR jsonb_array_length(tokens)<=500 THEN RETURN; END IF;
 WITH a AS MATERIALIZED (
  SELECT t,n,t->>'tag' AS tag,count(*) FILTER (WHERE t->>'tag'='IDE') OVER (ORDER BY n) AS part
  FROM jsonb_array_elements(tokens) WITH ORDINALITY x(t,n)
 ), series AS MATERIALIZED (SELECT DISTINCT part,t#>>'{elements,2,0}' AS id FROM a WHERE tag='IDE' AND t#>>'{elements,2,0}' IS NOT NULL
 ), shared AS MATERIALIZED (SELECT t,n FROM a WHERE part=0 OR tag IN ('UNA','UNB','UNH','BGM','NAD','UNT','UNZ')
   OR (tag='DTM' AND t#>>'{elements,1,0}'='735') OR (tag='IDE' AND part=1)
 ), picked AS (
  SELECT s.id,h.n,h.t FROM (SELECT DISTINCT id FROM series) s CROSS JOIN shared h
  UNION ALL SELECT s.id,a.n,a.t FROM series s JOIN a ON a.part=s.part
  UNION ALL SELECT s.id,a.n,a.t FROM series s JOIN a ON a.part=s.part+1 AND a.tag='IDE'
 ), once AS (SELECT DISTINCT ON (id,n) id,n,t FROM picked ORDER BY id,n)
 INSERT INTO gridex_utilts_binding.prepared_readings(reader,content_sha256,reading)
  SELECT 'gridex_utilts_binding.series_tokens_v1',sha256(convert_to(gridex_utilts_binding.readings_key_v1(raw_hash,id),'UTF8')),jsonb_agg(t ORDER BY n)
  FROM once GROUP BY id ON CONFLICT DO NOTHING;
 PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.keep_series_v1',raw,'true'::jsonb);
 PERFORM gridex_utilts_binding.keep_readings_v1(p_source,ARRAY['gridex_utilts_binding.keep_series_v1','gridex_utilts_binding.series_tokens_v1','gridex_utilts_binding.wire_tokens_v1',
  'gridex_received_sources.wire_tokens_bounded_v1','gridex_ack_authority.wire_v1','gridex_ediel_technical_ack.envelope','gridex_ediel_ack_guide.original_parties_v1']);
END $series$;
-- Parterna i ett original, i filens ordning. NULL när filen inte kan läsas.
CREATE FUNCTION gridex_ediel_ack_guide.original_parties_v1(p_raw text) RETURNS jsonb
 LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $parties$
DECLARE own jsonb; tokens jsonb;
BEGIN
 IF octet_length(p_raw)>=32768 THEN
  own:=gridex_utilts_binding.prepared_reading_v1('gridex_ediel_ack_guide.original_parties_v1',p_raw);
  IF own IS NOT NULL THEN RETURN nullif(own,'null'::jsonb); END IF;
 END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_raw)));
 RETURN CASE WHEN tokens IS NOT NULL THEN coalesce((SELECT jsonb_agg(x ORDER BY (x->>'index')::int) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='NAD'),'[]') END;
END $parties$;
DO $own$ DECLARE own regprocedure; BEGIN
 FOREACH own IN ARRAY ARRAY['gridex_utilts_binding.reader_version_v1()','gridex_utilts_binding.kept_version_v1()','gridex_utilts_binding.use_kept_reading_v1(text,bytea)','gridex_utilts_binding.kept_reading_v1(text,text)',
  'gridex_utilts_binding.keep_readings_v1(uuid,text[])','gridex_utilts_binding.keep_series_v1(uuid)','gridex_ediel_ack_guide.original_parties_v1(text)']::regprocedure[] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',own);
 END LOOP;
END $own$;

DO $kept$ DECLARE v record; body text; BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.prepare_readings_v1(text,boolean)','18b3a95b4f4777ed7c5486b0186a939a'),
    ('gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)','1f70819256b3de07eb5f77aabe41d260'),
    ('public.gridex_claim_e66_qualification_v1(uuid,text,uuid,uuid)','f36bc773522413df83593abdc4c44e32'),
    ('public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text)','4f97bf63d2a5cbcd6c3c48f19f44dd24'),
    ('gridex_e66_intake.delivery_case_text_v1(text,boolean)','eba73c42cdbd6c1989cd67b7ca2e111d'),
    ('gridex_ediel_ack_replay.capture_value_permissions_v1(uuid,uuid,uuid)','e67965d41b7efa488aedd56a7fda1be0'),
    ('gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)','cd8271c90eb661d72f4342bf3cba7db1'),
    ('gridex_utilts_binding.application_value_hash_v1(public.metering_values)','abfdbf7b5ac7f884e75101383d3cd1eb'),
    ('gridex_utilts_binding.application_normalized_hash_v1(public.normalized_metering_values)','29321193c3806303287b1b25f0d182d6'),
    ('gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)','a3d038619faf4cda82abcc52671bcc0b'),
    ('gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)','c1dc47fd11b75d744835c693fa0e16f1'),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)','9e42843d4ee29897ca0183a953c9224a'),
    ('gridex_ediel_source_rules.require_v1(uuid,uuid)','85c286520e56ea8a89a467bd2d411c5e'),
    ('gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)','665aa139dca8ed768a9f30891e7eb6f0'),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)','aa5c7da7e4954b8f16c888080a303bd8'),
    ('gridex_utilts_binding.series_of_v1(text,text,text)','05c7559cc6532d95b7968cee4b05a096'),
    ('gridex_utilts_binding.prepare_series_checks_v1(uuid,jsonb)','fd353ef0da1c93c4213d9d4260678301'),
    ('gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text,boolean)','4f7d4ece45b4e54ed8215e7467fcc172'),
    ('public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)','4c0350f5ad5c144effb6dd11fb0d7bbd')
  ) x(own,predecessor) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure)<>v.predecessor THEN RAISE EXCEPTION 'kept_readings_predecessor_changed:%',v.own; END IF;
  END LOOP;
  FOR v IN SELECT own,array_agg(ARRAY[old_text,new_text] ORDER BY n) AS changes FROM (VALUES
    (0,'gridex_utilts_binding.prepare_readings_v1(text,boolean)',
      $o$AND transaction_id=pg_current_xact_id());
$o$,
      $o$AND transaction_id=pg_current_xact_id()) OR gridex_utilts_binding.use_kept_reading_v1(own,hash);
$o$),
    (1,'gridex_utilts_binding.prepare_readings_v1(text,boolean)',
      $o$'gridex_ediel_technical_ack.envelope']
$o$,
      $o$'gridex_ediel_technical_ack.envelope','gridex_ediel_ack_guide.original_parties_v1']
$o$),
    (2,'gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)',
      $o$original jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw)));a jsonb$o$,
      $o$original jsonb;a jsonb$o$),
    (3,'gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)',
      $o$ IF tokens IS NULL OR (SELECT count(*)$o$,
      $o$ -- För UTILTS prövas bara parterna i originalet. De läses en gång för en stor fil.
 IF s->>'family'='UTILTS' AND octet_length(p_source_raw)>=32768 THEN original:=gridex_ediel_ack_guide.original_parties_v1(p_source_raw);
 ELSE original:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw)));END IF;
 IF tokens IS NULL OR (SELECT count(*)$o$),
    (4,'public.gridex_claim_e66_qualification_v1(uuid,text,uuid,uuid)',
      $o$lease_until=clock_timestamp()+interval '60 seconds',ready_at$o$,
      $o$lease_until=clock_timestamp()+interval '60 seconds'
   -- En stor fil tar längre tid att läsa innan den sparas. Fristen får inte gå ut medan samma körning läser den.
   +interval '1 second'*(SELECT least(180,octet_length(m.raw_payload)/5000) FROM public.ediel_messages m WHERE m.id=x.source_id),ready_at$o$),
    (5,'public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text)',
      $o$RETURN gridex_e66_intake.count_delivery_failure_v1(w,p_actor,p_reason);$o$,
      $o$-- UTILTS 25-A-5 avsnitt 3.6.20: en överföring bör vara högst 1 MB. En större fil läses inte in, och ett nytt försök ändrar inget.
  RETURN gridex_e66_intake.count_delivery_failure_v1(w,p_actor,CASE WHEN EXISTS(SELECT FROM public.ediel_messages m WHERE m.id=w.source_id
    AND octet_length(m.raw_payload)>1048576) THEN 'e66_file_too_large_unsupported' ELSE p_reason END);$o$),
    (6,'gridex_e66_intake.delivery_case_text_v1(text,boolean)',
      $o$    WHEN p_series THEN 'Kontrollera$o$,
      $o$    WHEN p_code='e66_file_too_large_unsupported' THEN 'Filen är större än 1 MB och läses inte in. Inga mätvärden är inlästa och serierna är inte besvarade. Be nätägaren skicka mätvärdena i flera mindre filer.'
    WHEN p_series THEN 'Kontrollera$o$),
    (7,'gridex_ediel_ack_replay.capture_value_permissions_v1(uuid,uuid,uuid)',
      $o$BEGIN
 INSERT INTO$o$,
      $o$BEGIN
 -- Ett enskilt värde som inte kommer från en energitjänst har inga behörigheter att spara. Utan den prövningen lästes bolagets alla värden.
 IF src IS NOT NULL AND NOT EXISTS(SELECT FROM public.metering_value_sources v JOIN public.ediel_messages m ON m.company_id=v.company_id AND m.id=v.source_ediel_message_id
  WHERE v.id=src AND m.direction='inbound' AND m.application_reference LIKE '23-DGI-E66-%') THEN RETURN; END IF;
 INSERT INTO$o$),
    (8,'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',
      $o$      FROM gridex_utilts_binding.stored_contract_tokens_v1(p_company,s.id,n.source_transaction_reference);
      payload_hash:=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex');$o$,
      $o$      FROM gridex_utilts_binding.stored_contract_tokens_v1(p_company,s.id,n.source_transaction_reference,s.message_code IS DISTINCT FROM 'E66' OR octet_length(s.raw_payload)<32768);
      payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);$o$),
    (9,'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',
      $o$    payload_hash:=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex');
    at:=array_position(token_keys,payload_hash);tokens:=token_values[at];
    IF tokens IS NULL THEN$o$,
      $o$    payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);
    -- I en stor fil räcker seriens egna segment, samma urval som i de andra prövningarna av serien.
    IF s.message_code='E66' AND octet_length(s.raw_payload)>=32768 THEN
     memo_key:='serie/'||payload_hash||'/'||n.source_transaction_reference;
     at:=array_position(token_keys,memo_key);
     IF at IS NULL THEN tokens:=gridex_utilts_binding.series_of_v1(s.raw_payload,payload_hash,n.source_transaction_reference);token_keys:=token_keys||memo_key;token_values:=token_values||coalesce(tokens,'null');
     ELSE tokens:=nullif(token_values[at],'null');END IF;
    ELSE at:=array_position(token_keys,payload_hash);tokens:=token_values[at];END IF;
    IF tokens IS NULL THEN$o$),
    (10,'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',
      $o$'sourcePayloadHash',encode(digest(convert_to(s.raw_payload,'UTF8'),'sha256'),'hex'),'observationOrdinal'$o$,
      $o$'sourcePayloadHash',payload_hash,'observationOrdinal'$o$),
    (11,'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',
      $o$    payload_hash:=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex');
    memo_key:=payload_hash$o$,
      $o$    payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);
    memo_key:=payload_hash$o$),
    (12,'gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',
      $o$     at:=array_position(token_keys,payload_hash);tokens:=token_values[at];
     IF tokens IS NULL THEN$o$,
      $o$     IF s.message_code='E66' AND octet_length(s.raw_payload)>=32768 THEN tokens:=gridex_utilts_binding.series_of_v1(s.raw_payload,payload_hash,n.source_transaction_reference);
     ELSE at:=array_position(token_keys,payload_hash);tokens:=token_values[at];END IF;
     IF tokens IS NULL THEN$o$),
    (13,'gridex_utilts_binding.application_value_hash_v1(public.metering_values)',
      $o$ LANGUAGE sql
$o$,
      $o$ LANGUAGE plpgsql
$o$),
    (14,'gridex_utilts_binding.application_value_hash_v1(public.metering_values)',
      $o$AS $function$ SELECT sha256$o$,
      $o$AS $function$ BEGIN
  -- Råposten ingår inte i kontrollsumman. Den innehåller hela seriens avtal och görs därför inte om till text för varje värde.
  m.raw_payload:=NULL;
  RETURN (SELECT sha256$o$),
    (15,'gridex_utilts_binding.application_value_hash_v1(public.metering_values)',
      $o$]))::text,'UTF8')) $function$$o$,
      $o$]))::text,'UTF8'))); END $function$$o$),
    (16,'gridex_utilts_binding.application_normalized_hash_v1(public.normalized_metering_values)',
      $o$ LANGUAGE sql
$o$,
      $o$ LANGUAGE plpgsql
$o$),
    (17,'gridex_utilts_binding.application_normalized_hash_v1(public.normalized_metering_values)',
      $o$AS $function$ SELECT sha256$o$,
      $o$AS $function$ BEGIN
  n.raw_payload:=NULL;
  RETURN (SELECT sha256$o$),
    (18,'gridex_utilts_binding.application_normalized_hash_v1(public.normalized_metering_values)',
      $o$]))::text,'UTF8')) $function$$o$,
      $o$]))::text,'UTF8'))); END $function$$o$),
    (19,'gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)',
      $o$ source_hash:=encode(digest(convert_to(source.raw_payload,'UTF8'),'sha256'),'hex');$o$,
      $o$ source_hash:=gridex_utilts_binding.source_hash_v1(source.id,source.raw_payload);$o$),
    (20,'gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)',
      $o$ tokens:=gridex_utilts_binding.wire_tokens_v1(source.raw_payload);
$o$,
      $o$ -- I en stor fil räcker seriens egna segment och filens huvud. Alla IDE med samma referens följer med.
 tokens:=CASE WHEN source.message_code='E66' AND octet_length(source.raw_payload)>=32768 THEN gridex_utilts_binding.series_of_v1(source.raw_payload,source_hash,p_transaction_id)
  ELSE gridex_utilts_binding.wire_tokens_v1(source.raw_payload) END;
$o$),
    (21,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$        v_order := 0;
        for v_quantity in select value from jsonb_array_elements(coalesce(v_item->'quantities','[]'::jsonb))
        loop
          v_order := v_order + 1;
          insert into public.meter_reading_values($o$,
      $o$        -- Seriens värden sparas i en sats, i filens ordning.
          insert into public.meter_reading_values($o$),
    (22,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$            observation_id,qualifier,raw_value,metadata
          ) values (
            p_company_id$o$,
      $o$            observation_id,qualifier,raw_value,metadata
          ) select
            p_company_id$o$),
    (23,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$coalesce(nullif(v_quantity->>'quality',''),'unknown'),v_order,$o$,
      $o$coalesce(nullif(v_quantity->>'quality',''),'unknown'),q.v_order::integer,$o$),
    (24,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$coalesce(nullif(v_quantity->>'observationId',''),v_order::text),$o$,
      $o$coalesce(nullif(v_quantity->>'observationId',''),q.v_order::text),$o$),
    (25,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$coalesce(v_quantity->'metadata','{}'::jsonb)
          );
        end loop;$o$,
      $o$coalesce(v_quantity->'metadata','{}'::jsonb)
          from jsonb_array_elements(coalesce(v_item->'quantities','[]'::jsonb)) with ordinality as q(v_quantity,v_order) order by q.v_order;$o$),
    (26,'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$  v_quantity jsonb;
  v_order integer;
$o$,
      $o$$o$),
    (27,'gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$receipt jsonb;matched bool;
BEGIN
$o$,
      $o$receipt jsonb;matched bool;points text[];
BEGIN
$o$),
    (28,'gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$ tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);IF tokens IS NULL$o$,
      $o$  -- Bara en mätpunkt med en väntad avläsning eller en ändring med avläsning kan ge något här. Övriga serier behöver inte läsas.
 SELECT array_agg(point_id) INTO points FROM (
  SELECT x.contract#>>'{object,objectId}' AS point_id FROM gridex_received_reading_expectations.expectations x WHERE x.company_id=c AND x.environment=env
  UNION SELECT o#>>'{object,objectId}' FROM (
   SELECT objects FROM gridex_received_sources.structural_apply_receipts WHERE company_id=c AND environment=env
   UNION ALL SELECT jsonb_build_array(effect) FROM gridex_received_sources.structural_object_apply_receipts WHERE company_id=c AND environment=env) r
   CROSS JOIN LATERAL jsonb_array_elements(r.objects) o WHERE o#>>'{wire,businessCase}'='change_with_reading') known WHERE point_id IS NOT NULL;
 IF points IS NULL THEN RETURN;END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);IF tokens IS NULL$o$),
    (29,'gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$raw_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');$o$,
      $o$raw_hash:=gridex_utilts_binding.source_hash_v1(m.id,m.raw_payload);$o$),
    (30,'gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$  BEGIN stored:=gridex_utilts_binding.stored_contract_v1$o$,
      $o$  IF NOT EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LOC' AND t#>>'{elements,1,0}'='172' AND t#>>'{elements,2,0}'=ANY(points)) THEN CONTINUE;END IF;
  BEGIN stored:=gridex_utilts_binding.stored_contract_v1$o$),
    (31,'gridex_ediel_source_rules.require_v1(uuid,uuid)',
      $o$encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')$o$,
      $o$gridex_utilts_binding.source_hash_v1(m.id,m.raw_payload)$o$),
    (32,'gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$facts jsonb;own jsonb;projection jsonb;basis jsonb;$o$,
      $o$facts jsonb;own jsonb;projection jsonb;basis jsonb;facet_key text;$o$),
    (33,'gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$ IF facet.assessment_id IS NULL OR facet.transaction_facts_hash$o$,
      $o$ -- I en stor fil läses hela underlaget en gång per transaktion i databasen. Nyckeln är radens egen version, så en ändrad rad prövas på nytt.
 IF octet_length(s.raw_payload)>=32768 THEN
  SELECT gridex_utilts_binding.readings_key_v1(f.assessment_id::text,f.ctid::text,f.xmin::text,assessment.source_payload_hash) INTO facet_key FROM gridex_received_sources.utilts_transaction_validations f WHERE f.assessment_id=facet.assessment_id;
  own:=gridex_utilts_binding.prepared_reading_v1('gridex_received_sources.utilts_transaction_own_v1',facet_key||gridex_utilts_binding.readings_key_v1(p_transaction));
 END IF;
 IF facet.assessment_id IS NULL OR own IS NULL AND facet.transaction_facts_hash$o$),
    (34,'gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$projection:=facet.transaction_facts_text::jsonb;$o$,
      $o$IF own IS NULL THEN projection:=facet.transaction_facts_text::jsonb; END IF;$o$),
    (35,'gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$OR NOT coalesce(CASE WHEN octet_length(s.raw_payload)>=32768 AND$o$,
      $o$OR own IS NULL AND NOT coalesce(CASE WHEN octet_length(s.raw_payload)>=32768 AND$o$),
    (36,'gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$ SELECT value INTO STRICT own FROM jsonb_array_elements(projection->'transactions') WHERE coalesce(value->>'transactionId','transaction-'||((value->>'transactionIndex')::integer+1)::text)=p_transaction;$o$,
      $o$ IF own IS NULL THEN
  SELECT value INTO STRICT own FROM jsonb_array_elements(projection->'transactions') WHERE coalesce(value->>'transactionId','transaction-'||((value->>'transactionIndex')::integer+1)::text)=p_transaction;
  -- Bara en referens som finns en gång sparas. En dubbel prövas som förut, och nekas.
  IF facet_key IS NOT NULL THEN
   PERFORM gridex_utilts_binding.remember_reading_v1('gridex_received_sources.utilts_transaction_own_v1',facet_key||gridex_utilts_binding.readings_key_v1(x.id),x.own->0)
    FROM (SELECT coalesce(value->>'transactionId','transaction-'||((value->>'transactionIndex')::integer+1)::text) AS id,jsonb_agg(value) AS own FROM jsonb_array_elements(projection->'transactions') GROUP BY 1 HAVING count(*)=1) x WHERE x.id IS NOT NULL;
  END IF;
 END IF;$o$),
    (37,'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$legacy_transactions jsonb; known boolean;$o$,
      $o$legacy_transactions jsonb; known boolean; checked_ids text[]:='{}';$o$),
    (38,'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$encode(sha256(convert_to(item::text,'UTF8')),'hex')) THEN CONTINUE; END IF;$o$,
      $o$encode(sha256(convert_to(item::text,'UTF8')),'hex')) THEN checked_ids:=array_append(checked_ids,item->>'transactionId'); CONTINUE; END IF;$o$),
    (39,'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  known:=p_message_code='E66' AND item->>'disposition'='accepted' AND$o$,
      $o$  -- Samma serier som i prövningen ovan, om de inte har gjorts om till den äldre versionen.
  known:=p_message_code='E66' AND item->>'disposition'='accepted' AND CASE WHEN receipt.contract_version=2 THEN item->>'transactionId'=ANY(checked_ids) ELSE$o$),
    (40,'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$encode(sha256(convert_to(item::text,'UTF8')),'hex'));
  IF NOT coalesce(CASE WHEN known$o$,
      $o$encode(sha256(convert_to(item::text,'UTF8')),'hex')) END;
  IF NOT coalesce(CASE WHEN known$o$),
    (41,'gridex_utilts_binding.series_of_v1(text,text,text)',
      $o$own:=gridex_utilts_binding.prepared_reading_v1($o$,
      $o$own:=gridex_utilts_binding.kept_reading_v1($o$),
    (42,'gridex_utilts_binding.prepare_series_checks_v1(uuid,jsonb)',
      $o$ PERFORM gridex_utilts_binding.prepare_message_v1(p_source);
$o$,
      $o$ PERFORM gridex_utilts_binding.prepare_message_v1(p_source);
 PERFORM gridex_utilts_binding.keep_series_v1(p_source);
$o$),
    (43,'gridex_utilts_binding.prepare_series_checks_v1(uuid,jsonb)',
      $o$ WITH a AS MATERIALIZED (
  SELECT t,n,t->>'tag' AS tag,count(*) FILTER (WHERE t->>'tag'='IDE') OVER (ORDER BY n) AS part
  FROM jsonb_array_elements(tokens) WITH ORDINALITY x(t,n)
 ), series AS MATERIALIZED (SELECT DISTINCT part,t#>>'{elements,2,0}' AS id FROM a WHERE tag='IDE' AND t#>>'{elements,2,0}' IS NOT NULL
 ), shared AS MATERIALIZED (SELECT t,n FROM a WHERE part=0 OR tag IN ('UNA','UNB','UNH','BGM','NAD','UNT','UNZ')
   OR (tag='DTM' AND t#>>'{elements,1,0}'='735') OR (tag='IDE' AND part=1)
 ), picked AS (
  SELECT s.id,h.n,h.t FROM (SELECT DISTINCT id FROM series) s CROSS JOIN shared h
  UNION ALL SELECT s.id,a.n,a.t FROM series s JOIN a ON a.part=s.part
  UNION ALL SELECT s.id,a.n,a.t FROM series s JOIN a ON a.part=s.part+1 AND a.tag='IDE'
 ), once AS (SELECT DISTINCT ON (id,n) id,n,t FROM picked ORDER BY id,n)
 INSERT INTO gridex_utilts_binding.prepared_readings(reader,content_sha256,reading)
  SELECT 'gridex_utilts_binding.series_tokens_v1',sha256(convert_to(gridex_utilts_binding.readings_key_v1(raw_hash,id),'UTF8')),jsonb_agg(t ORDER BY n)
  FROM once GROUP BY id ON CONFLICT DO NOTHING;$o$,
      $o$ -- Serierna är redan avgränsade av keep_series_v1.$o$),
    (44,'gridex_utilts_binding.prepare_series_checks_v1(uuid,jsonb)',
      $o$  EXCEPTION WHEN OTHERS THEN NULL;
  END;
 END LOOP;
$o$,
      $o$  EXCEPTION WHEN OTHERS THEN NULL;
  END;
 END LOOP;
 PERFORM gridex_utilts_binding.keep_readings_v1(p_source,ARRAY['gridex_utilts_binding.stored_contract_tokens_v1']);
$o$),
    (45,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text,boolean)',
      $o$v_known:=gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',v_reading) IS$o$,
      $o$v_known:=CASE WHEN octet_length(v_source.raw_payload)>=32768 THEN gridex_utilts_binding.kept_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',v_reading)
   ELSE gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',v_reading) END IS$o$),
    (46,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text,boolean)',
      $o$ IF NOT v_known OR p_with_tokens THEN v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload); END IF;$o$,
      $o$ -- Prövningen av en serie läser samma urval ur filen som prepare_series_checks_v1. Hela filen läses bara när den efterfrågas.
 IF v_source.message_code='E66' AND NOT p_with_tokens AND octet_length(v_source.raw_payload)>=32768 THEN
  IF NOT v_known THEN v_tokens:=gridex_utilts_binding.series_of_v1(v_source.raw_payload,v_receipt.raw_hash,p_transaction); END IF;
 ELSIF NOT v_known OR p_with_tokens THEN
  IF octet_length(v_source.raw_payload)>=32768 THEN PERFORM gridex_utilts_binding.use_kept_reading_v1('gridex_utilts_binding.wire_tokens_v1',decode(v_receipt.raw_hash,'hex')); END IF;
  v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload);
 END IF;$o$),
    (47,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text,boolean)',
      $o$  IF octet_length(v_source.raw_payload)>=32768 THEN
   PERFORM gridex_utilts_binding.remember$o$,
      $o$  IF p_with_tokens AND octet_length(v_source.raw_payload)>=32768 THEN
   PERFORM gridex_utilts_binding.remember$o$),
    (48,'public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)',
      $o$    PERFORM gridex_e66_intake.store_point_chunk_v1($o$,
      $o$    PERFORM gridex_utilts_binding.keep_series_v1(p_source);
    PERFORM gridex_e66_intake.store_point_chunk_v1($o$)
  ) x(n,own,old_text,new_text) GROUP BY own LOOP
    body:=pg_get_functiondef(v.own::regprocedure);
    FOR i IN 1..array_length(v.changes,1) LOOP
      IF length(body)-length(replace(body,v.changes[i][1],''))<>length(v.changes[i][1]) THEN RAISE EXCEPTION 'kept_readings_text_missing:%:%',v.own,v.changes[i][1]; END IF;
      body:=replace(body,v.changes[i][1],v.changes[i][2]);
    END LOOP;
    EXECUTE body;
  END LOOP;
END $kept$;

COMMIT;
