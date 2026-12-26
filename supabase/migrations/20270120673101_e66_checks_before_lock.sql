-- r4456: 6.3, NY.54, SV.04, TR.08
-- UTILTS 25-A-5 s. 101: APERAK och UTILTS-ERR inom 30 minuter, också för en fil med många serier.
-- Sparandet av en stor fil höll plattformens gemensamma lås medan varje serie prövades. Prövningen av oföränderligt
-- innehåll görs nu före låset. Under låset används utfallet bara för exakt samma innehåll, annars görs prövningen där.
-- Regler, svar, fel och låsordning är oförändrade.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Den egna serien, filhuvudet, första IDE och den IDE som avslutar serien. Övriga IDE påverkar ingen av kontrollerna.
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_utilts_binding.series_tokens_v1(jsonb,text)'::regprocedure)<>'6a7a9468215e655f431440c3d00e2c59'
  THEN RAISE EXCEPTION 'series_tokens_predecessor_changed'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_utilts_binding.series_tokens_v1(p_tokens jsonb,p_transaction text) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $slice$
 WITH a AS MATERIALIZED (
  SELECT t,n,t->>'tag' AS tag,count(*) FILTER (WHERE t->>'tag'='IDE') OVER (ORDER BY n) AS part
  FROM jsonb_array_elements(p_tokens) WITH ORDINALITY x(t,n)
 ), own AS MATERIALIZED (SELECT part FROM a WHERE tag='IDE' AND t#>>'{elements,2,0}'=p_transaction)
 SELECT jsonb_agg(t ORDER BY n) FROM a
 WHERE part=0 OR part IN (SELECT part FROM own) OR tag IN ('UNA','UNB','UNH','BGM','NAD','UNT','UNZ')
  OR (tag='DTM' AND t#>>'{elements,1,0}'='735') OR (tag='IDE' AND (part=1 OR part-1 IN (SELECT part FROM own)))
$slice$;

-- 2. Läsaren av en serie. Finns ingen färdig läsning får kontrollen hela filen, som förut.
CREATE FUNCTION gridex_utilts_binding.series_of_v1(p_raw text,p_raw_hash text,p_transaction text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $own$
DECLARE own jsonb;
BEGIN
 IF octet_length(p_raw)>=32768 THEN
  own:=gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.series_tokens_v1',gridex_utilts_binding.readings_key_v1(p_raw_hash,p_transaction));
 END IF;
 RETURN coalesce(own,gridex_utilts_binding.wire_tokens_v1(p_raw));
END $own$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.series_of_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Sant bara när avtal, mätpunkt och värden redan har prövats mot filen i samma transaktion, för exakt samma fil, avtal och serie.
CREATE FUNCTION gridex_utilts_binding.series_checked_v1(p_transaction text,p_raw_hash text,p_contract_hash text,p_item_hash text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $known$
 SELECT gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',
  gridex_utilts_binding.readings_key_v1(p_transaction,p_raw_hash,p_contract_hash,p_item_hash)) IS NOT DISTINCT FROM 'true'::jsonb
$known$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.series_checked_v1(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Filens kontrollsumma, räknad en gång för varje lagrad version av raden i transaktionen. En ändrad rad får en ny version och räknas om.
CREATE FUNCTION gridex_utilts_binding.source_hash_v1(p_source uuid,p_raw text) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $hash$
DECLARE version text; known text;
BEGIN
 IF octet_length(p_raw)>=32768 THEN
  SELECT gridex_utilts_binding.readings_key_v1(id::text,ctid::text,xmin::text) INTO version FROM public.ediel_messages WHERE id=p_source;
  known:=gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.source_hash_v1',version)#>>'{}';
  IF known IS NOT NULL THEN RETURN known; END IF;
 END IF;
 known:=encode(sha256(convert_to(p_raw,'UTF8')),'hex');
 IF version IS NOT NULL THEN PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.source_hash_v1',version,to_jsonb(known)); END IF;
 RETURN known;
END $hash$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.source_hash_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- 3. Prövningen före låset. Den läser bara filen och det föreslagna beslutet. Den sparar bara godkända utfall och beslutar inget:
--    allt som inte godkänns här prövas på nytt under låset och ger där samma fel som förut.
CREATE FUNCTION gridex_utilts_binding.prepare_series_checks_v1(p_source uuid,p_transactions jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $prepare$
DECLARE raw text; code text; tokens jsonb; own jsonb; item jsonb; c jsonb; raw_hash text; mark text; point text; rules jsonb;
 own_facts text; ide text;
BEGIN
 SELECT raw_payload,message_code INTO raw,code FROM public.ediel_messages WHERE id=p_source AND direction='inbound' AND message_family='UTILTS';
 IF code IS DISTINCT FROM 'E66' OR octet_length(raw)<32768 OR jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' THEN RETURN; END IF;
 PERFORM gridex_utilts_binding.prepare_message_v1(p_source);
 tokens:=gridex_utilts_binding.wire_tokens_v1(raw);
 IF tokens IS NULL OR jsonb_array_length(tokens)<=500 THEN RETURN; END IF;
 raw_hash:=encode(sha256(convert_to(raw,'UTF8')),'hex');
 mark:=CASE WHEN left(raw,3)='UNA' THEN substring(raw,6,1) ELSE '.' END;
 -- Alla serier i en enda genomläsning, samma urval som series_tokens_v1.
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
 FOR item IN SELECT value FROM jsonb_array_elements(p_transactions) LOOP
  BEGIN
   IF item->>'disposition' IS DISTINCT FROM 'accepted' THEN CONTINUE; END IF;
   ide:=item->>'transactionId';c:=item->'consumptionContract';own:=gridex_utilts_binding.series_of_v1(raw,raw_hash,ide);
   rules:=gridex_utilts_binding.decimal_rules_v1(own,ide,mark);
   IF rules IS NOT NULL THEN
    PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.decimal_rules_v1',gridex_utilts_binding.readings_key_v1(raw_hash,ide,mark),rules);
   END IF;
   point:=gridex_utilts_binding.supported_point_v1(own,ide);
   IF c->'version' IS DISTINCT FROM '2'::jsonb OR point IS NULL
    OR NOT coalesce(gridex_utilts_binding.validate_contract_v1(c),false)
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'observations') o WHERE o->>'externalPoint' IS DISTINCT FROM point)
    OR NOT coalesce(gridex_utilts_binding.validate_decimal_source_v2(own,item,mark),false) THEN CONTINUE; END IF;
   PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',gridex_utilts_binding.readings_key_v1(
    ide,raw_hash,encode(sha256(convert_to(c::text,'UTF8')),'hex'),encode(sha256(convert_to(item::text,'UTF8')),'hex')),'true'::jsonb);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
 END LOOP;
 SELECT f.transaction_facts_text INTO own_facts FROM gridex_received_sources.validation_assessments v
  JOIN gridex_received_sources.utilts_transaction_validations f ON f.assessment_id=v.id
  WHERE v.source_message_id=p_source AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=v.id);
 BEGIN
  IF own_facts IS NOT NULL AND coalesce(gridex_received_sources.validate_utilts_transactions_v1(raw,own_facts::jsonb),false) THEN
   PERFORM gridex_utilts_binding.remember_reading_v1('gridex_received_sources.validate_utilts_transactions_v1',
    gridex_utilts_binding.readings_key_v1(raw_hash,encode(sha256(convert_to(own_facts,'UTF8')),'hex')),'true'::jsonb);
  END IF;
 EXCEPTION WHEN OTHERS THEN NULL;
 END;
END $prepare$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.prepare_series_checks_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- 4. Ett sparat avtal läses utan filens segment när ingen ska ha dem, och en series nummer slås upp utan att slå upp hela filens nummer.
--    De äldre namnen finns kvar med samma svar.
DO $versions$ DECLARE v record; body text; BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)','7abb82e0a87be0b5407112fc6652edfb'),
    ('gridex_utilts_issuer.read_v1(uuid,uuid)','4c0a2cb43c4486797459b4be8c5e6948')
  ) x(own,predecessor) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure)<>v.predecessor THEN RAISE EXCEPTION 'series_versions_predecessor_changed:%',v.own; END IF;
  END LOOP;
  FOR v IN SELECT own,array_agg(ARRAY[old_text,new_text] ORDER BY n) AS changes FROM (VALUES
    (0,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)',
      $o$p_transaction text, OUT checked_contract$o$,
      $o$p_transaction text, p_with_tokens boolean, OUT checked_contract$o$),
    (1,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)',
      $o$EXISTS(SELECT FROM jsonb_array_elements_text(v_receipt.membership) m(transaction_id) WHERE NOT EXISTS(
  SELECT FROM public.ediel_ack_transaction_results a WHERE a.company_id=p_company AND a.environment=v_source.environment AND a.source_message_id=p_source AND a.source_transaction_id=m.transaction_id))$o$,
      $o$(SELECT count(*) FROM jsonb_array_elements_text(v_receipt.membership) m(transaction_id) LEFT JOIN (SELECT a.source_transaction_id
   FROM public.ediel_ack_transaction_results a WHERE a.company_id=p_company AND a.environment=v_source.environment AND a.source_message_id=p_source OFFSET 0) a
   ON a.source_transaction_id=m.transaction_id WHERE a.source_transaction_id IS NULL)>0$o$),
    (2,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)',
      $o$ v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload);
 IF v_known THEN$o$,
      $o$ IF NOT v_known OR p_with_tokens THEN v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload); END IF;
 IF v_known THEN$o$),
    (3,'gridex_utilts_issuer.read_v1(uuid,uuid)',
      $o$p_source uuid)$o$,
      $o$p_source uuid, p_transaction text)$o$),
    (4,'gridex_utilts_issuer.read_v1(uuid,uuid)',
      $o$  IF NOT FOUND THEN RETURN prior; END IF;
  SELECT * INTO authority$o$,
      $o$  IF NOT FOUND THEN RETURN prior; END IF;
  a.transactions:=coalesce((SELECT jsonb_agg(x ORDER BY n) FROM jsonb_array_elements(a.transactions) WITH ORDINALITY own(x,n)
    WHERE x->>'transactionId'=p_transaction),'[]'::jsonb);
  SELECT * INTO authority$o$),
    (5,'gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)',
      $o$encode(digest(convert_to(v_source.raw_payload,'UTF8'),'sha256'),'hex')$o$,
      $o$gridex_utilts_binding.source_hash_v1(v_source.id,v_source.raw_payload)$o$)
  ) x(n,own,old_text,new_text) GROUP BY own LOOP
    body:=pg_get_functiondef(v.own::regprocedure);
    FOR i IN 1..array_length(v.changes,1) LOOP
      IF length(body)-length(replace(body,v.changes[i][1],''))<>length(v.changes[i][1]) THEN RAISE EXCEPTION 'series_versions_text_missing:%:%',v.own,v.changes[i][1]; END IF;
      body:=replace(body,v.changes[i][1],v.changes[i][2]);
    END LOOP;
    EXECUTE replace(body,'CREATE OR REPLACE FUNCTION','CREATE FUNCTION');
  END LOOP;
END $versions$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_utilts_issuer.read_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION gridex_utilts_binding.stored_contract_tokens_v1(p_company uuid,p_source uuid,p_transaction text,OUT checked_contract jsonb,OUT checked_tokens jsonb)
 RETURNS record LANGUAGE sql SET search_path TO 'pg_catalog', 'public', 'extensions' AS $all$
 SELECT x.checked_contract,x.checked_tokens FROM gridex_utilts_binding.stored_contract_tokens_v1(p_company,p_source,p_transaction,true) x
$all$;

-- 5. Samma kontroller, i samma ordning. Bara läsningen av hela filen per serie byts mot serien eller det färdiga utfallet.
DO $checks$ DECLARE v record; body text; BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)','f1c31b38a2198df7e7b18e9c02f014eb'),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)','65953531d1535ab47522aad34fe36257'),
    ('gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)','2780f6cde3bee5e1f7cf58403bb2f9a1'),
    ('gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)','06246e6268bb280038b26b553efb4c72'),
    ('gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)','dcd261c402b3f79074c13809c55cfa8e'),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)','6ef96cc13854763d26113a00b3ade367'),
    ('public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)','83a5d8fbd806e718841b368f9a3370fc'),
    ('public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)','fe29339cc584530a0d7f08f140883c97'),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)','2ad721a8c75538c94b5cdbe15527a665'),
    ('gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)','e7365f4d9dda68207e1d723d1c8da852'),
    ('gridex_utilts_issuer.require_first_effect_v1(uuid,uuid,text,text,jsonb)','17b1fec02248372d38dd99b13bb2d846'),
    ('gridex_utilts_issuer.read_before_registry_v1(uuid,uuid)','13e1feeb93efa37aa67f2b8aa0b1d916')
  ) x(own,predecessor) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure)<>v.predecessor THEN RAISE EXCEPTION 'series_checks_predecessor_changed:%',v.own; END IF;
  END LOOP;
  FOR v IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$ decimal_mark text; legacy_transactions jsonb;
$o$,
      $o$ decimal_mark text; legacy_transactions jsonb; known boolean; by_id jsonb;
$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$ IF EXISTS(SELECT FROM jsonb_array_elements(p_transactions) x(item)
  JOIN jsonb_array_elements(tokens) t ON t->>'tag'='IDE' AND t#>>'{elements,2,0}'=x.item->>'transactionId'
  WHERE x.item->>'disposition'='accepted' AND t#>>'{elements,1,0}' IS DISTINCT FROM '24') THEN$o$,
      $o$ IF EXISTS(SELECT FROM jsonb_array_elements(tokens) t
  WHERE CASE WHEN t->>'tag'='IDE' AND t#>>'{elements,1,0}' IS DISTINCT FROM '24' THEN EXISTS(SELECT FROM jsonb_array_elements(p_transactions) x(item)
   WHERE x.item->>'disposition'='accepted' AND t#>>'{elements,2,0}'=x.item->>'transactionId') ELSE false END) THEN$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$results jsonb; answer jsonb:='[]';$o$,
      $o$results jsonb; answer jsonb[]:='{}';$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  answer:=answer||jsonb_build_array(r||jsonb_build_object('sourceBinding',jsonb_build_object('sourceMessageId',receipt.source_message_id,'rawHash',receipt.raw_hash,'boundAt',receipt.bound_at)));$o$,
      $o$  answer:=array_append(answer,r||jsonb_build_object('sourceBinding',jsonb_build_object('sourceMessageId',receipt.source_message_id,'rawHash',receipt.raw_hash,'boundAt',receipt.bound_at)));$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$ RETURN answer;
$o$,
      $o$ RETURN to_jsonb(answer);
$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$enriched jsonb:='[]';$o$,
      $o$enriched jsonb[]:='{}';$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  enriched:=enriched||jsonb_build_array(item);$o$,
      $o$  enriched:=array_append(enriched,item);$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$ p_transactions:=enriched;$o$,
      $o$ p_transactions:=to_jsonb(enriched);$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$answer jsonb:='[]';$o$,
      $o$answer jsonb[]:='{}';$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$  answer:=answer||jsonb_build_array(item);$o$,
      $o$  answer:=array_append(answer,item);$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$ RETURN answer;
$o$,
      $o$ RETURN to_jsonb(answer);
$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  c:=item->'consumptionContract';
  IF NOT coalesce(CASE WHEN c->'version'='3'::jsonb THEN gridex_utilts_binding.valid_rejected_item_v3(item) ELSE gridex_utilts_binding.validate_contract_v1(c) END,false) THEN
$o$,
      $o$  c:=item->'consumptionContract';
  -- Avtal, mätpunkt och värden är redan prövade mot exakt den här filen.
  IF p_message_code='E66' AND item->>'disposition'='accepted' AND gridex_utilts_binding.series_checked_v1(item->>'transactionId',raw_hash,
    encode(sha256(convert_to(c::text,'UTF8')),'hex'),encode(sha256(convert_to(item::text,'UTF8')),'hex')) THEN CONTINUE; END IF;
  IF NOT coalesce(CASE WHEN c->'version'='3'::jsonb THEN gridex_utilts_binding.valid_rejected_item_v3(item) ELSE gridex_utilts_binding.validate_contract_v1(c) END,false) THEN
$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  c:=item->'consumptionContract';
  IF NOT coalesce(CASE WHEN c->'version'='3'::jsonb THEN gridex_utilts_binding.valid_rejected_item_v3(item) ELSE gridex_utilts_binding.validate_contract_v1(c) END,false) OR c->>$o$,
      $o$  c:=item->'consumptionContract';
  known:=p_message_code='E66' AND item->>'disposition'='accepted' AND gridex_utilts_binding.series_checked_v1(item->>'transactionId',raw_hash,
    encode(sha256(convert_to(c::text,'UTF8')),'hex'),encode(sha256(convert_to(item::text,'UTF8')),'hex'));
  IF NOT coalesce(CASE WHEN known THEN true WHEN c->'version'='3'::jsonb THEN gridex_utilts_binding.valid_rejected_item_v3(item) ELSE gridex_utilts_binding.validate_contract_v1(c) END,false) OR c->>$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$ FOR r IN SELECT value FROM jsonb_array_elements(results) LOOP
  SELECT value INTO STRICT item FROM jsonb_array_elements(p_transactions) WHERE value->>'transactionId'=r->>'transactionId';
$o$,
      $o$ -- Medlemskapet ovan är unikt och lika med beslutets serier, så varje id finns exakt en gång.
 SELECT jsonb_object_agg(value->>'transactionId',value) INTO by_id FROM jsonb_array_elements(p_transactions);
 FOR r IN SELECT value FROM jsonb_array_elements(results) LOOP
  item:=by_id->(r->>'transactionId');
  IF item IS NULL THEN RAISE no_data_found; END IF;
$o$),
    ('gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)',
      $o$    OR NOT coalesce(gridex_utilts_binding.validate_contract_v1(stored.contract),false) OR$o$,
      $o$    OR NOT coalesce(CASE WHEN p_message_code='E66' AND gridex_utilts_binding.series_checked_v1(item->>'transactionId',raw_hash,contract_hash,series.immutable_hash) THEN true ELSE gridex_utilts_binding.validate_contract_v1(stored.contract) END,false) OR$o$),
    ('gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  rules:=gridex_utilts_binding.decimal_rules_v1(gridex_utilts_binding.wire_tokens_v1(source.raw_payload),item->>'transactionId',mark);
$o$,
      $o$  rules:=CASE WHEN octet_length(source.raw_payload)>=32768 THEN gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.decimal_rules_v1',
   gridex_utilts_binding.readings_key_v1(hash,item->>'transactionId',mark)) END;
  IF rules IS NULL THEN rules:=gridex_utilts_binding.decimal_rules_v1(gridex_utilts_binding.wire_tokens_v1(source.raw_payload),item->>'transactionId',mark); END IF;
$o$),
    ('gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$gridex_utilts_binding.unowned_regulating_object_v1(v_tokens,v_transaction_id)$o$,
      $o$gridex_utilts_binding.unowned_regulating_object_v1(CASE WHEN jsonb_array_length(v_tokens)>500
      THEN gridex_utilts_binding.series_of_v1(v_source.raw_payload,v_raw_hash,v_transaction_id) ELSE v_tokens END,v_transaction_id)$o$),
    ('gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$  v_tokens jsonb;
$o$,
      $o$  v_tokens jsonb;
  v_raw_hash text;
$o$),
    ('gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)',
      $o$  v_tokens := gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload);
$o$,
      $o$  v_tokens := gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload);
  v_raw_hash := encode(sha256(convert_to(v_source.raw_payload,'UTF8')),'hex');
$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$gridex_utilts_binding.missing_source_quality_v2(gridex_utilts_binding.wire_tokens_v1(s.raw_payload),t)$o$,
      $o$gridex_utilts_binding.missing_source_quality_v2(gridex_utilts_binding.series_of_v1(s.raw_payload,raw_hash,t->>'transactionId'),t)$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$remove_quality boolean;
$o$,
      $o$remove_quality boolean;raw_hash text;
$o$),
    ('gridex_utilts_binding.preserve_committed_projection_v1(uuid,text,uuid,jsonb)',
      $o$ SELECT * INTO STRICT s FROM public.ediel_messages WHERE company_id=c AND id=sid AND environment=env;
$o$,
      $o$ SELECT * INTO STRICT s FROM public.ediel_messages WHERE company_id=c AND id=sid AND environment=env;
 raw_hash:=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex');
$o$),
    ('gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$NOT coalesce(gridex_received_sources.validate_utilts_transactions_v1(s.raw_payload,projection),false)$o$,
      $o$NOT coalesce(CASE WHEN octet_length(s.raw_payload)>=32768 AND gridex_utilts_binding.prepared_reading_v1('gridex_received_sources.validate_utilts_transactions_v1',
   gridex_utilts_binding.readings_key_v1(assessment.source_payload_hash,facet.transaction_facts_hash)) IS NOT DISTINCT FROM 'true'::jsonb THEN true
   ELSE gridex_received_sources.validate_utilts_transactions_v1(s.raw_payload,projection) END,false)$o$),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$tokens:=gridex_utilts_binding.series_tokens_v1(all_tokens,tx);END IF;$o$,
      $o$tokens:=gridex_utilts_binding.series_of_v1(m.raw_payload,raw_hash,tx);IF jsonb_array_length(tokens)=jsonb_array_length(all_tokens) THEN tokens:=gridex_utilts_binding.series_tokens_v1(all_tokens,tx);END IF;END IF;$o$),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$tokens jsonb;all_tokens jsonb;$o$,
      $o$tokens jsonb;all_tokens jsonb;raw_hash text;$o$),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)',
      $o$all_tokens:=tokens;$o$,
      $o$all_tokens:=tokens;raw_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');$o$),
    ('public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)',
      $o$  accepted_count integer;
BEGIN
$o$,
      $o$  accepted_count integer;
BEGIN
  -- Filens serier prövas innan något lås tas. Ägare, uppdrag och källa prövas under låset, som förut.
  SELECT jsonb_agg(t-ARRAY['rejection','dataRequestId'] ORDER BY ord) INTO decided
    FROM jsonb_array_elements(CASE jsonb_typeof(p_transactions) WHEN 'array' THEN p_transactions END) WITH ORDINALITY a(t,ord);
  PERFORM gridex_utilts_binding.prepare_series_checks_v1(p_source,decided);
  -- Ett sparande i taget. Den som väntar gör det här och håller då inget av de gemensamma låsen.
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-e66-point-delivery',0));
$o$),
    ('public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)',
      $o$clock_timestamp()+interval '120 seconds')$o$,
      $o$clock_timestamp()+interval '60 seconds')$o$),
    ('public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)',
      $o$  replies integer;
BEGIN
$o$,
      $o$  replies integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-e66-point-delivery',0));
$o$),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',
      $o$ sc046_item jsonb; sc046_answer jsonb := '[]'::jsonb;$o$,
      $o$ sc046_item jsonb; sc046_answer jsonb[] := '{}'; raw_hash text; id_counts jsonb;$o$),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',
      $o$ FOR sc046_item IN SELECT value FROM jsonb_array_elements(result) LOOP
$o$,
      $o$ raw_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');
 SELECT jsonb_object_agg(id,n) INTO id_counts FROM (SELECT value->>'transactionId' AS id,count(*) AS n FROM jsonb_array_elements(result)
  WHERE value->>'transactionId' IS NOT NULL GROUP BY 1) counted;
 FOR sc046_item IN SELECT value FROM jsonb_array_elements(result) LOOP
$o$),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',
      $o$'{sourceBinding,rawHash}' IS DISTINCT FROM encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex')
    OR (SELECT count(*) FROM jsonb_array_elements(result) x
      WHERE x->>'transactionId'=sc046_item->>'transactionId')<>1 THEN$o$,
      $o$'{sourceBinding,rawHash}' IS DISTINCT FROM raw_hash
    OR id_counts->>(sc046_item->>'transactionId') IS DISTINCT FROM '1' THEN$o$),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',
      $o$  sc046_answer:=sc046_answer||jsonb_build_array(sc046_item);$o$,
      $o$  sc046_answer:=array_append(sc046_answer,sc046_item);$o$),
    ('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',
      $o$ result:=sc046_answer;$o$,
      $o$ result:=to_jsonb(sc046_answer);$o$),
    ('gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)',
      $o$gridex_utilts_binding.stored_contract_tokens_v1(p_company,p_source,p_transaction);$o$,
      $o$gridex_utilts_binding.stored_contract_tokens_v1(p_company,p_source,p_transaction,false);$o$),
    ('gridex_utilts_issuer.require_first_effect_v1(uuid,uuid,text,text,jsonb)',
      $o$facts:=gridex_utilts_issuer.read_v1(p_company,p_source);$o$,
      $o$facts:=gridex_utilts_issuer.read_v1(p_company,p_source,p_transaction);$o$),
    ('gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)',
      $o$mark text;result jsonb;$o$,
      $o$mark text;result jsonb;basis_checked boolean:=false;$o$),
    ('gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)',
      $o$  PERFORM gridex_ediel_inbound_context.require_v1(p_company_id,source.id);
  PERFORM gridex_ediel_source_rules.require_v1(p_company_id,source.id);
$o$,
      $o$  -- Samma låsta källa för alla serier: kravet prövas vid den första.
  IF NOT basis_checked THEN
   PERFORM gridex_ediel_inbound_context.require_v1(p_company_id,source.id);
   PERFORM gridex_ediel_source_rules.require_v1(p_company_id,source.id);
   basis_checked:=true;
  END IF;
$o$),
    ('gridex_utilts_issuer.read_before_registry_v1(uuid,uuid)',
      $o$source_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');$o$,
      $o$source_payload_hash=(SELECT gridex_utilts_binding.source_hash_v1(m.id,m.raw_payload));$o$),
    ('gridex_utilts_issuer.read_before_registry_v1(uuid,uuid)',
      $o$'sourcePayloadHash',encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')$o$,
      $o$'sourcePayloadHash',gridex_utilts_binding.source_hash_v1(m.id,m.raw_payload)$o$),
    ('gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb)',
      $o$v.source_payload_hash=encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex')$o$,
      $o$v.source_payload_hash=(SELECT gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload))$o$)
  ) x(own,old_text,new_text) LOOP
    body:=pg_get_functiondef(v.own::regprocedure);
    IF length(body)-length(replace(body,v.old_text,''))<>length(v.old_text) THEN RAISE EXCEPTION 'series_checks_text_missing:%:%',v.own,v.old_text; END IF;
    EXECUTE replace(body,v.old_text,v.new_text);
  END LOOP;
END $checks$;

-- 6. En väntan på lås avbryts före filens lån på 60 sekunder, och ett sparande som inte blir klart avbryts i tid för körningens slut vid 300 sekunder.
ALTER FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb) SET statement_timeout TO '45s';
ALTER FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb) SET lock_timeout TO '15s';
ALTER FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) SET statement_timeout TO '45s';
ALTER FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) SET lock_timeout TO '15s';
ALTER FUNCTION public.gridex_read_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) SET lock_timeout TO '15s';
ALTER FUNCTION public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) SET lock_timeout TO '15s';

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
