-- r4456: 6.3, NY.54, SV.04, TR.08
-- UTILTS 25-A-5 s. 101: APERAK och UTILTS-ERR inom 30 minuter, också för en fil med många serier.
-- Kontrollerna och deras utfall är oförändrade. Bara upprepad läsning av samma innehåll tas bort.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Varje sparat värde läste och prövade om hela filen två gånger. Tiden växte då med filens storlek gånger antalet värden.
--    Utfallet av de kontroller som bara beror på oföränderligt innehåll delas nu inom transaktionen, på samma sätt som de
--    färdiga läsningarna i 20270120602000. Inget finns kvar efter transaktionen.
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_utilts_binding.stored_contract_tokens_v1(uuid,uuid,text)'::regprocedure)<>'30befe751be9cef098e5108bf6f5af63'
  THEN RAISE EXCEPTION 'stored_contract_tokens_predecessor_changed'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_utilts_binding.stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, OUT checked_contract jsonb, OUT checked_tokens jsonb)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_source public.ediel_messages%rowtype; v_receipt gridex_utilts_binding.receipts%rowtype;
 v_ack public.ediel_ack_transaction_results%rowtype; v_series public.meter_reading_series%rowtype;
 v_contract gridex_utilts_binding.contracts%rowtype; v_point text; area_identity jsonb;
 -- G-6 (20261024130000): the source is tokenized once (wire_tokens_v1 is IMMUTABLE and never raises).
 v_tokens jsonb; v_reading text; v_known boolean:=false;
BEGIN
 SELECT s.* INTO v_source FROM public.ediel_messages s WHERE s.id=p_source AND s.company_id=p_company FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_consumption_source_unavailable' USING ERRCODE='P0U01'; END IF;
 SELECT r.* INTO v_receipt FROM gridex_utilts_binding.receipts r WHERE r.source_message_id=p_source AND r.company_id=p_company;
 IF NOT FOUND OR v_receipt.environment IS DISTINCT FROM v_source.environment OR v_receipt.message_code IS DISTINCT FROM v_source.message_code
 OR v_receipt.source_context IS DISTINCT FROM gridex_utilts_binding.source_context_v1(v_source)
 OR v_receipt.raw_hash IS DISTINCT FROM encode(digest(convert_to(v_source.raw_payload,'UTF8'),'sha256'),'hex') THEN
  RAISE EXCEPTION 'utilts_consumption_source_binding_invalid' USING ERRCODE='P0U01'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements_text(v_receipt.membership) m(transaction_id) WHERE NOT EXISTS(
  SELECT FROM public.ediel_ack_transaction_results a WHERE a.company_id=p_company AND a.environment=v_source.environment AND a.source_message_id=p_source AND a.source_transaction_id=m.transaction_id))
 OR (SELECT count(*) FROM public.ediel_ack_transaction_results a WHERE a.source_message_id=p_source)<>jsonb_array_length(v_receipt.membership) THEN
  RAISE EXCEPTION 'utilts_consumption_membership_incomplete' USING ERRCODE='P0U01'; END IF;
 SELECT a.* INTO v_ack FROM public.ediel_ack_transaction_results a WHERE a.company_id=p_company AND a.environment=v_source.environment
 AND a.source_message_id=p_source AND a.source_transaction_id=p_transaction FOR SHARE;
 IF NOT FOUND OR v_ack.disposition IS DISTINCT FROM 'accepted' OR v_ack.persistence_status IS DISTINCT FROM 'persisted'
 OR v_ack.planned_response_type IS DISTINCT FROM 'positive_aperak' THEN RAISE EXCEPTION 'utilts_consumption_not_accepted' USING ERRCODE='P0U01'; END IF;
 SELECT s.* INTO v_series FROM public.meter_reading_series s WHERE s.id=v_ack.persisted_series_id AND s.company_id=p_company FOR SHARE;
 IF NOT FOUND OR v_series.immutable_hash IS DISTINCT FROM encode(digest(convert_to(v_series.raw_transaction::text,'UTF8'),'sha256'),'hex') THEN
  RAISE EXCEPTION 'utilts_consumption_raw_conflict' USING ERRCODE='P0U01'; END IF;
 SELECT c.* INTO v_contract FROM gridex_utilts_binding.contracts c WHERE c.series_id=v_series.id AND c.company_id=p_company;
 -- Är exakt samma fil, avtal och serie redan prövade i transaktionen görs inte kontrollerna av oföränderligt innehåll om.
 -- Lås, ägare, miljö, kvittens och alla kontrollsummor prövas på nytt varje gång.
 IF v_source.message_code='E66' THEN
  v_reading:=gridex_utilts_binding.readings_key_v1(p_transaction,v_receipt.raw_hash,v_contract.contract_hash,v_series.immutable_hash);
  v_known:=gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',v_reading) IS NOT DISTINCT FROM 'true'::jsonb;
 END IF;
 IF NOT FOUND OR v_contract.contract_version NOT IN (1,2) OR v_contract.contract_version IS DISTINCT FROM v_receipt.contract_version
 OR v_contract.contract->'version' IS DISTINCT FROM to_jsonb(v_contract.contract_version) OR v_contract.environment IS DISTINCT FROM v_source.environment OR v_contract.transaction_id IS DISTINCT FROM p_transaction
 OR v_contract.contract->>'companyId' IS DISTINCT FROM p_company::text OR v_contract.contract->>'environment' IS DISTINCT FROM v_source.environment
 OR v_contract.contract->>'messageCode' IS DISTINCT FROM v_source.message_code OR v_contract.contract->>'transactionId' IS DISTINCT FROM p_transaction
 OR v_contract.contract_hash IS DISTINCT FROM encode(digest(convert_to(v_contract.contract::text,'UTF8'),'sha256'),'hex')
 OR v_contract.contract IS DISTINCT FROM v_series.raw_transaction->'consumptionContract'
 OR (NOT v_known AND NOT coalesce(gridex_utilts_binding.validate_contract_v1(v_contract.contract),false)) THEN
  RAISE EXCEPTION 'utilts_consumption_contract_conflict' USING ERRCODE='P0U01'; END IF;
 -- Pre-forward receipts are not a namespace approval either. All sinks use
 -- this check, including direct calls with an already committed contract.
 v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_source.raw_payload);
 IF v_known THEN checked_contract:=v_contract.contract; checked_tokens:=v_tokens; RETURN; END IF;
 area_identity:=CASE WHEN v_source.message_code='S01' THEN gridex_utilts_binding.s01_l359_area_identity_v1(v_tokens,p_transaction) END;
 IF area_identity IS NOT NULL THEN
  PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company,p_source);
  IF NOT coalesce(gridex_utilts_binding.s01_l359_item_matches_v1(v_tokens,v_series.raw_transaction),false)
   OR v_series.time_series_product IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.raw_transaction->'timeSeriesProduct' IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.metering_point_id IS NOT NULL OR v_series.external_metering_point_id IS NOT NULL
   OR v_series.grid_area_id IS DISTINCT FROM area_identity->>'gridAreaId'
   OR v_series.series_kind IS DISTINCT FROM 'aggregate' OR v_series.product_id IS DISTINCT FROM '8716867000030'
   OR v_series.resolution IS DISTINCT FROM '1' OR v_series.unit IS DISTINCT FROM 'KWH'
   OR v_series.period_start IS DISTINCT FROM (area_identity->>'periodStart')::timestamptz
   OR v_series.period_end IS DISTINCT FROM (area_identity->>'periodEnd')::timestamptz
   OR v_series.latest_update_date IS DISTINCT FROM (area_identity->>'latestUpdateDate')::timestamptz
   OR v_series.registration_date IS NOT NULL THEN
   RAISE EXCEPTION 'utilts_s01_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSIF v_source.message_code IN('S05','E31','S03') AND gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction) IS NOT NULL THEN
  area_identity:=gridex_utilts_binding.settlement_area_identity_v1(v_tokens,p_transaction);
  PERFORM gridex_utilts_binding.require_s01_l359_basis_v1(p_company,p_source);
  IF v_source.customer_id IS NOT NULL OR v_source.site_id IS NOT NULL OR v_source.metering_point_id IS NOT NULL
   OR NOT coalesce(gridex_utilts_binding.settlement_area_item_matches_v1(v_tokens,v_series.raw_transaction),false)
   OR v_series.time_series_product IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.raw_transaction->'timeSeriesProduct' IS DISTINCT FROM area_identity->'timeSeriesProduct'
   OR v_series.metering_point_id IS NOT NULL OR v_series.external_metering_point_id IS NOT NULL
   OR v_series.grid_area_id IS DISTINCT FROM area_identity->>'gridAreaId'
   OR v_series.series_kind IS DISTINCT FROM 'aggregate' OR v_series.product_id IS DISTINCT FROM area_identity->>'productId'
   OR v_series.resolution IS DISTINCT FROM area_identity->>'resolutionValue' OR v_series.unit IS DISTINCT FROM area_identity->>'unit'
   OR v_series.period_start IS DISTINCT FROM (area_identity->>'periodStart')::timestamptz
   OR v_series.period_end IS DISTINCT FROM (area_identity->>'periodEnd')::timestamptz
   OR v_series.latest_update_date IS DISTINCT FROM (area_identity->>'latestUpdateDate')::timestamptz
   OR v_series.registration_date IS NOT NULL THEN
   RAISE EXCEPTION 'utilts_settlement_area_identity_conflict' USING ERRCODE='P0U01'; END IF;
 ELSE
 v_point:=gridex_utilts_binding.supported_point_v1(v_tokens,p_transaction);
 IF v_point IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(v_contract.contract->'observations') o WHERE o->>'externalPoint' IS DISTINCT FROM v_point) THEN
  RAISE EXCEPTION 'utilts_consumption_identity_unsupported' USING ERRCODE='P0U01'; END IF;
 END IF;
 IF v_contract.contract_version=2 AND NOT coalesce(gridex_utilts_binding.validate_decimal_source_v2(v_tokens,v_series.raw_transaction,
  CASE WHEN left(v_source.raw_payload,3)='UNA' THEN substring(v_source.raw_payload,6,1) ELSE '.' END),false) THEN
  RAISE EXCEPTION 'utilts_consumption_decimal_source_conflict' USING ERRCODE='P0U01'; END IF;
 IF v_source.message_code='E66' THEN
  PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.stored_contract_tokens_v1',v_reading,'true'::jsonb);
  -- wire_tokens_v1 frågar efter en färdig läsning först från den storleken.
  IF octet_length(v_source.raw_payload)>=32768 THEN
   PERFORM gridex_utilts_binding.remember_reading_v1('gridex_utilts_binding.wire_tokens_v1',v_source.raw_payload,v_tokens);
  END IF;
 END IF;
 checked_contract:=v_contract.contract; checked_tokens:=v_tokens; RETURN;
END $function$;


-- 2. Kontrollen av ett svar läste alla svar på samma fil. Med många serier växte tiden med antalet svar i kvadrat.
--    Nu läses bara det svar som prövas. Kontrollerna av svaret och av filen är desamma.
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_ack_authority.read_outbound_originals_v1(uuid,text)'::regprocedure)<>'218d9be50fbce5253242e2cafef03495'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_ediel_duplicate_responses.require_business_binding_v1(uuid,text,uuid,uuid,text)'::regprocedure)<>'3b4992f062b8262ac27c55ffbf6a91b5'
  THEN RAISE EXCEPTION 'outbound_originals_predecessor_changed'; END IF;
END $guard$;
CREATE FUNCTION gridex_ack_authority.read_outbound_originals_v1(p_source uuid, p_family text, p_ack uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE source public.ediel_messages%rowtype;ack public.ediel_messages%rowtype;a jsonb;s jsonb;h jsonb;items jsonb:='[]';source_hash text;ack_hash text;qualified boolean;matched boolean;company uuid;technical gridex_ediel_technical_ack.sources%rowtype;reply gridex_ediel_technical_ack.replies%rowtype;common gridex_ediel_common_header.sources%rowtype;source_envelope jsonb;source_envelope_known boolean:=false;
BEGIN
 IF p_source IS NULL OR p_family IS NULL OR p_family NOT IN('CONTRL','APERAK','UTILTS_ERR') THEN RAISE EXCEPTION 'ack_original_read_scope_required' USING ERRCODE='22023';END IF;
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_source AND direction='inbound';
 IF source.id IS NULL THEN RAISE EXCEPTION 'ack_original_inbound_source_required' USING ERRCODE='23514';END IF;
 source_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');s:=gridex_ack_authority.wire_v1(source.raw_payload);
 SELECT * INTO technical FROM gridex_ediel_technical_ack.sources WHERE source_message_id=source.id AND environment=source.environment AND payload_sha256=source_hash AND status='ready';
 SELECT * INTO common FROM gridex_ediel_common_header.sources WHERE source_message_id=source.id AND environment=source.environment AND payload_sha256=source_hash AND status='ready';
 IF source.company_id IS NULL AND technical.company_id IS NOT NULL AND common.company_id IS NOT NULL AND technical.company_id<>common.company_id THEN RAISE EXCEPTION 'ack_original_tenant_basis_ambiguous';END IF;
 company:=coalesce(source.company_id,technical.company_id,common.company_id);
 IF company IS NULL THEN RETURN jsonb_build_object('version',1,'sourceMessageId',source.id,'sourcePayloadHash',source_hash,'environment',source.environment,'companyId',NULL,'originals','[]'::jsonb);END IF;
 -- Linear discovery: the source envelope is computed once. retained_source_v1
 -- can only return source.id when the ACK uciRef equals this envelope's
 -- uciReference, so other ACKs skip the per-ACK scan of all ready sources.
 -- If the envelope cannot be computed, the unfiltered owner call is kept.
 IF p_family='CONTRL' THEN
  BEGIN source_envelope:=gridex_ediel_technical_ack.envelope(source.raw_payload);source_envelope_known:=true;
  EXCEPTION WHEN OTHERS THEN source_envelope:=NULL;source_envelope_known:=false;END;
 END IF;
 FOR ack IN SELECT m.* FROM public.ediel_messages m WHERE m.direction='outbound' AND m.company_id=company AND m.environment=source.environment AND m.message_family=p_family AND (p_ack IS NULL OR m.id=p_ack)
  AND (m.related_message_id=source.id OR EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id WHERE c.source_message_id=m.id AND w.related_message_id=source.id)
   OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id WHERE c.ack_message_id=m.id AND w.source_message_id=source.id) OR EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r WHERE r.ack_message_id=m.id AND r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.source_payload_hash=source_hash AND r.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) OR (p_family='CONTRL' AND CASE WHEN source_envelope_known AND (m.company_id IS DISTINCT FROM company OR m.environment IS DISTINCT FROM source.environment OR source_envelope IS NULL OR gridex_ack_authority.wire_v1(m.raw_payload)->>'uciRef' IS DISTINCT FROM source_envelope->>'uciReference') THEN false ELSE gridex_ediel_technical_ack.retained_source_v1(m,false)=source.id END)) ORDER BY m.created_at,m.id LOOP
  IF gridex_ediel_duplicate_responses.is_duplicate_ack_v1(ack.id) THEN CONTINUE;END IF;
  ack_hash:=encode(sha256(convert_to(ack.raw_payload,'UTF8')),'hex');a:=gridex_ack_authority.wire_v1(ack.raw_payload);qualified:=false;matched:=false;
  IF p_family='CONTRL' THEN
   h:=gridex_ediel_technical_ack.envelope(source.raw_payload);
   matched:=a IS NOT NULL AND h IS NOT NULL AND a->>'family'='CONTRL' AND a->'sender'=h->'receiver' AND a->'receiver'=h->'sender'
    AND a->>'environment'=h->>'environment' AND coalesce(a->>'app','')=h->>'applicationReference' AND a->>'uciRef'=h->>'uciReference' AND a->'uciSender'=h->'sender' AND a->'uciReceiver'=h->'receiver';
   IF NOT coalesce(matched,false) THEN CONTINUE;END IF;
   SELECT * INTO reply FROM gridex_ediel_technical_ack.replies WHERE source_message_id=source.id AND company_id=company AND environment=source.environment AND payload_sha256=source_hash;
   qualified:=gridex_ediel_technical_ack.retained_source_v1(ack,true)=source.id AND technical.company_id IS NOT DISTINCT FROM company AND reply.source_message_id IS NOT NULL AND reply.evidence->'originalUNB'=h
    AND reply.evidence->>'syntaxDecision' IN('accepted','rejected') AND a->>'uciAction'=CASE reply.evidence->>'syntaxDecision' WHEN 'accepted' THEN '1' ELSE '4' END
    AND ack.immutable_rendered_at IS NOT NULL AND ack.immutable_payload_hash=ack_hash;
  ELSE
   matched:=gridex_ediel_header_negative_birth.source_matches_v1(a,s,source);
   IF NOT coalesce(matched,false) THEN CONTINUE;END IF;
   qualified:=EXISTS(SELECT FROM gridex_received_sources.sources r WHERE r.source_message_id=source.id AND r.company_id=company AND r.environment=source.environment AND r.payload_hash=source_hash AND r.raw_payload=source.raw_payload)
    AND EXISTS(SELECT FROM gridex_ediel_outbound_owner.consumptions c JOIN gridex_ediel_outbound_owner.witnesses w ON w.id=c.witness_id
    WHERE c.source_message_id=ack.id AND c.company_id=company AND c.environment=source.environment AND c.payload_sha256=ack_hash
     AND w.company_id=company AND w.environment=source.environment AND w.payload_sha256=ack_hash AND w.related_message_id=source.id AND w.family=p_family AND w.code=ack.message_code)
    OR EXISTS(SELECT FROM gridex_ediel_common_header.negative_consumptions c JOIN gridex_ediel_common_header.negative_witnesses w ON w.id=c.witness_id
     WHERE common.source_message_id=source.id AND common.company_id=company AND common.payload_sha256=source_hash
      AND c.ack_message_id=ack.id AND c.company_id=company AND c.environment=source.environment AND c.payload_sha256=ack_hash
      AND w.company_id=company AND w.environment=source.environment AND w.source_message_id=source.id AND w.payload_sha256=ack_hash);
  END IF;
  -- Failed/cancelled is only an operational projection. A genuine born ACK
  -- remains its own original; missing historical basis is an explicit hold.
  items:=items||jsonb_build_array(jsonb_build_object('status',CASE WHEN coalesce(qualified,false) THEN 'qualified' ELSE 'held' END,'message',to_jsonb(ack),'payloadHash',ack_hash));
 END LOOP;
 RETURN jsonb_build_object('version',1,'sourceMessageId',source.id,'sourcePayloadHash',source_hash,'environment',source.environment,'companyId',company,'originals',items);
END $function$;
CREATE OR REPLACE FUNCTION gridex_ack_authority.read_outbound_originals_v1(p_source uuid, p_family text)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
 SELECT gridex_ack_authority.read_outbound_originals_v1(p_source,p_family,NULL::uuid)
$function$;
CREATE OR REPLACE FUNCTION gridex_ediel_duplicate_responses.require_business_binding_v1(c uuid, env text, source_id uuid, ack_id uuid, family text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$DECLARE basis jsonb;entry jsonb;BEGIN
 IF ack_id IS NULL THEN RAISE EXCEPTION 'ediel_business_ack_own_original_required';END IF;
 basis:=gridex_ack_authority.read_outbound_originals_v1(source_id,family,ack_id);
 IF basis->>'sourceMessageId' IS DISTINCT FROM source_id::text OR basis->>'companyId' IS DISTINCT FROM c::text OR basis->>'environment' IS DISTINCT FROM env THEN RAISE EXCEPTION 'ediel_business_ack_own_original_required';END IF;
 SELECT x INTO entry FROM jsonb_array_elements(basis->'originals')x WHERE x#>>'{message,id}'=ack_id::text;
 IF entry->>'status' IS DISTINCT FROM 'qualified' THEN RAISE EXCEPTION 'ediel_business_ack_own_original_required';END IF;
END$function$;
REVOKE ALL ON FUNCTION gridex_ack_authority.read_outbound_originals_v1(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 3. Beslutet för en stor fil sparas i ett enda steg. Det får samma tid som när ett svar skapas i ediel_create_outbound_ack_atomic_v1.
ALTER FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb) SET statement_timeout TO '120s';
ALTER FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) SET statement_timeout TO '120s';


-- 4. Kontroller av en serie läste igenom hela filen ett tiotal gånger. Nu läser de filhuvudet och den egna serien.
--    Kvar är allt före första serien, varje IDE, och de segment som kontrollerna söker i hela filen.
CREATE FUNCTION gridex_utilts_binding.series_tokens_v1(p_tokens jsonb,p_transaction text) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $slice$
 SELECT jsonb_agg(t ORDER BY n) FROM (
  SELECT t,n,tag,part,bool_or(tag='IDE' AND t#>>'{elements,2,0}'=p_transaction) OVER (PARTITION BY part) AS own FROM (
   SELECT t,n,t->>'tag' AS tag,count(*) FILTER (WHERE t->>'tag'='IDE') OVER (ORDER BY n) AS part
   FROM jsonb_array_elements(p_tokens) WITH ORDINALITY a(t,n)) numbered) parts
 WHERE part=0 OR own OR tag IN ('UNA','UNB','UNH','BGM','IDE','NAD','UNT','UNZ') OR (tag='DTM' AND t#>>'{elements,1,0}'='735')
$slice$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.series_tokens_v1(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
DO $series$ DECLARE v record; body text; BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('gridex_utilts_binding.supported_point_v1(jsonb,text)','38994244d43d4edb9e17960dc46db008',
      $o$BEGIN
 SELECT min($o$,
      $n$BEGIN
 IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(tokens,transaction_id); END IF;
 SELECT min($n$),
    ('gridex_utilts_binding.validate_decimal_source_v2(jsonb,jsonb,text)','b8e4bd00eb0011ac9b373e13870a9c08',
      $o$ IF item->>'disposition'<>'accepted' THEN RETURN true; END IF;
$o$,
      $n$ IF item->>'disposition'<>'accepted' THEN RETURN true; END IF;
 IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(tokens,item->>'transactionId'); END IF;
$n$),
    ('gridex_utilts_binding.decimal_rules_v1(jsonb,text,text)','6cd01857ba6cd70ffc03aa2ce71ff0d3',
      $o$BEGIN
 SELECT (s->>$o$,
      $n$BEGIN
 IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(tokens,tx); END IF;
 SELECT (s->>$n$),
    ('gridex_utilts_binding.missing_source_quality_v2(jsonb,jsonb)','53644edbba7360287e71137ba75b3fca',
      $o$ SELECT (t->>'index')::integer INTO STRICT start_at$o$,
      $n$ IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(tokens,item->>'transactionId'); END IF;
 SELECT (t->>'index')::integer INTO STRICT start_at$n$),
    ('gridex_billing_source.observation_v1(jsonb,text,integer,text)','819e7204624ac07ffad8bbc09b40c157',
      $o$BEGIN
 SELECT (t->>'index')$o$,
      $n$BEGIN
 IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(tokens,tx); END IF;
 SELECT (t->>'index')$n$),
    ('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)','e464260f22542c24159504753338e6ff',
      $o$IF tokens IS NULL THEN RETURN;END IF;$o$,
      $n$IF tokens IS NULL THEN RETURN;END IF;all_tokens:=tokens;$n$),
    ('public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)','ee0b56b2cbf60dd6b941df2fc1caea36',
      $o$  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
$o$,
      $n$  -- Raden är låst och kravet är prövat. En stor fil får lika lång tid som satsen.
  UPDATE gridex_e66_intake.work SET lease_until=greatest(lease_until,clock_timestamp()+interval '120 seconds')
    WHERE source_id=p_source RETURNING * INTO w;
  PERFORM gridex_utilts_binding.prepare_message_v1(p_source);
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
$n$)
  ) x(own,predecessor,old_text,new_text) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure)<>v.predecessor THEN RAISE EXCEPTION 'series_tokens_predecessor_changed:%',v.own; END IF;
    body:=pg_get_functiondef(v.own::regprocedure);
    IF length(body)-length(replace(body,v.old_text,''))<>length(v.old_text) THEN RAISE EXCEPTION 'series_tokens_text_missing:%',v.own; END IF;
    body:=replace(body,v.old_text,v.new_text);
    IF v.own LIKE '%consider_utilts_source_v1%' THEN
      body:=replace(replace(body,'prior_source uuid;tokens jsonb;','prior_source uuid;tokens jsonb;all_tokens jsonb;'),
        ' LOOP
  BEGIN stored:=',' LOOP
  tokens:=all_tokens;IF jsonb_array_length(tokens)>500 THEN tokens:=gridex_utilts_binding.series_tokens_v1(all_tokens,tx);END IF;
  BEGIN stored:=');
    END IF;
    EXECUTE body;
  END LOOP;
  IF position('series_tokens_v1(all_tokens,tx)' IN pg_get_functiondef('gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid)'::regprocedure))=0
  THEN RAISE EXCEPTION 'series_tokens_text_missing'; END IF;
END $series$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
