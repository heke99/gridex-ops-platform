-- Forward repair: restore the 7-argument UTILTS consumption actor wrapper from
-- 20261001110500 where an environment instead carries the stale 6-argument
-- public owner (prosrc of 20260926213000, no execution-actor check) while the
-- 110500 helpers are already present. 20261123203100 strictly requires the
-- 7-argument signature, so this runs immediately before it.
--
-- Paths (fail closed on anything else):
--  A. 7-arg present with the 110500 body (or a known later owner body) and no
--     6-arg public overload: no-op (clean replay / correct environments).
--  B. 7-arg absent, 6-arg public body exactly the known legacy body, both
--     helpers exactly the 110500 bodies, nothing depends on the 6-arg function:
--     drop the 6-arg overload, create the wrapper verbatim from 110500 and
--     re-apply the SC046 rewrite from 20261013141048 verbatim, so the result
--     is the md5 2f3ea8b4… body that 20261123203100 pins.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

DO $repair_precheck$
DECLARE
  seven regprocedure := to_regprocedure('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)');
  six regprocedure := to_regprocedure('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb)');
  before_actor regprocedure := to_regprocedure('gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)');
  require_actor regprocedure := to_regprocedure('gridex_utilts_binding.require_execution_actor_v1(uuid,uuid)');
  seven_md5 text; six_md5 text; before_md5 text; require_md5 text;
  other_overloads int; dependents int; callers text;
BEGIN
  SELECT count(*) INTO other_overloads FROM pg_catalog.pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'gridex_persist_utilts_consumption_v1'
     AND p.oid IS DISTINCT FROM seven::oid AND p.oid IS DISTINCT FROM six::oid;
  IF other_overloads <> 0 THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_unexpected_overloads: % other public overload(s)', other_overloads;
  END IF;

  IF seven IS NOT NULL THEN
    SELECT md5(p.prosrc) INTO seven_md5 FROM pg_catalog.pg_proc p WHERE p.oid = seven;
    -- 2f3ea8b4…: 110500 wrapper after the 20261013141048 SC046 rewrite.
    -- d551a799…: after 20261123203100; 2e1a6a07…: after 20261124152200
    -- (environments where this out-of-order file is recorded later).
    IF six IS NULL AND seven_md5 IN ('2f3ea8b4f861d02e93be3582b1fad5f1',
       'd551a7993741900dc7b735d90e1d651c', '2e1a6a07fb93d71dd177674165bc52e4') THEN
      RAISE NOTICE 'utilts_actor_wrapper_repair: no-op (7-arg present, md5 %)', seven_md5;
      RETURN;
    END IF;
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_unexpected_state: 7-arg md5 %, 6-arg present %', seven_md5, six IS NOT NULL;
  END IF;

  IF six IS NULL THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_unexpected_state: neither 7-arg nor 6-arg public function exists';
  END IF;
  IF before_actor IS NULL OR require_actor IS NULL THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_helper_missing: before_actor % require_execution_actor %', before_actor, require_actor;
  END IF;

  SELECT md5(p.prosrc) INTO six_md5 FROM pg_catalog.pg_proc p WHERE p.oid = six;
  SELECT md5(p.prosrc) INTO before_md5 FROM pg_catalog.pg_proc p WHERE p.oid = before_actor;
  SELECT md5(p.prosrc) INTO require_md5 FROM pg_catalog.pg_proc p WHERE p.oid = require_actor;
  IF six_md5 IS DISTINCT FROM '3a87d0ec8fbb25d2f0c87242ec93eb42' THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_legacy_body_changed: 6-arg md5 %', six_md5;
  END IF;
  IF before_md5 IS DISTINCT FROM '2780f6cde3bee5e1f7cf58403bb2f9a1' THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_helper_changed: before_actor md5 %', before_md5;
  END IF;
  IF require_md5 IS DISTINCT FROM '57edea105e6180eae575b777ff25c74b' THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_helper_changed: require_execution_actor md5 %', require_md5;
  END IF;

  SELECT count(*) INTO dependents FROM pg_catalog.pg_depend d
   WHERE d.refclassid = 'pg_catalog.pg_proc'::regclass AND d.refobjid = six::oid;
  IF dependents <> 0 THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_dependents: % pg_depend row(s) reference the 6-arg function', dependents;
  END IF;
  -- plpgsql/sql bodies are not tracked in pg_depend: refuse if any other
  -- routine body names the function (a 6-arg call would become ambiguous).
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO callers FROM pg_catalog.pg_proc p
   WHERE p.oid <> six::oid AND p.prosrc LIKE '%gridex_persist_utilts_consumption_v1%';
  IF callers IS NOT NULL THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_callers: %', callers;
  END IF;

  DROP FUNCTION public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb);
  PERFORM pg_catalog.set_config('gridex.utilts_actor_wrapper_repair', 'create', true);
END $repair_precheck$;

-- Path B only: the precheck above either returned (no-op), raised, or dropped
-- the 6-arg overload. CREATE is guarded so the no-op path stays a no-op.
DO $repair_create$
BEGIN
  IF coalesce(pg_catalog.current_setting('gridex.utilts_actor_wrapper_repair', true), '') <> 'create' THEN
    RETURN;
  END IF;
  -- Verbatim from 20261001110500 lines 22–46.
  EXECUTE $create$CREATE FUNCTION public.gridex_persist_utilts_consumption_v1(
 p_company_id uuid,p_environment text,p_source_message_id uuid,p_message_code text,
 p_raw_payload text,p_transactions jsonb,p_actor_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE source public.ediel_messages%rowtype;result jsonb;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501';END IF;
 -- Match the existing owner lock prefix. Concurrent deny/revocation commits
 -- are observed before invocation; later revocations wait for this transaction.
 PERFORM gridex_utilts_binding.lock_storage_graph_v1();
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id FOR UPDATE;
 IF source.id IS NULL OR source.environment IS DISTINCT FROM p_environment OR source.direction IS DISTINCT FROM 'inbound'
  OR source.message_family IS DISTINCT FROM 'UTILTS' OR source.message_code IS DISTINCT FROM p_message_code
  OR source.raw_payload IS DISTINCT FROM p_raw_payload THEN
  RAISE EXCEPTION 'utilts_source_binding_conflict' USING ERRCODE='P0U01';END IF;
 PERFORM gridex_utilts_binding.require_execution_actor_v1(p_company_id,p_actor_user_id);
 -- Same check applies to immutable replay: history cannot be disclosed or used
 -- for new sink/ACK effects after this operator's current grant was revoked.
 result:=gridex_utilts_binding.persist_consumption_before_actor_v1(p_company_id,p_environment,p_source_message_id,p_message_code,p_raw_payload,p_transactions);
 -- The preserved owner may wait on its source/advisory locks. Expiry during
 -- that wait rejects the result and rolls back every mutation in this call.
 PERFORM gridex_utilts_binding.require_execution_actor_v1(p_company_id,p_actor_user_id);
 RETURN result;
END $$$create$;
  -- Verbatim from 20261001110500 lines 47–49.
  EXECUTE $grants$REVOKE ALL ON FUNCTION gridex_utilts_binding.require_execution_actor_v1(uuid,uuid),gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb),
 public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role$grants$;
  EXECUTE $grants$GRANT EXECUTE ON FUNCTION public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid) TO service_role$grants$;
  -- 20261013141048 (SC046 return-state rewrite of this wrapper), DO block
  -- verbatim (file lines 7–264); it pins the 110500 body by sha256 and yields
  -- the md5 2f3ea8b4… body that 20261123203100 requires.
  EXECUTE $sc046$DO $migration$
DECLARE
 target oid := 'public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)'::regprocedure;
 before_metadata jsonb; after_metadata jsonb; old_body text; new_body text;
 old_definition text; new_definition text; installed_body text;
 declaration_anchor text := 'DECLARE source public.ediel_messages%rowtype;result jsonb;';
 return_anchor text := ' -- The preserved owner may wait on its source/advisory locks.';
 declarations text := $declarations$
 -- SC046 return-state declarations
 sc046_item jsonb; sc046_answer jsonb := '[]'::jsonb; sc046_contract jsonb;
 sc046_series public.meter_reading_series%rowtype; sc046_count bigint;
 sc046_state text; sc046_heads uuid[];
 sc046_head public.meter_reading_series%rowtype; sc046_head_source public.ediel_messages%rowtype;
 sc046_head_contract jsonb; sc046_returned_time timestamptz; sc046_head_time timestamptz;$declarations$;
 classification text := $classification$ -- SC046 stored return-state begin
 IF jsonb_typeof(result) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
 END IF;
 FOR sc046_item IN SELECT value FROM jsonb_array_elements(result) LOOP
  IF jsonb_typeof(sc046_item) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
  END IF;
  IF sc046_item->>'persistenceStatus'='persisted' THEN
   -- The result is from the retained lower owner, never caller metadata.
   -- Persisted classification requires one own accepted ACK reservation and
   -- the exact returned series/transaction plus its genuine contract origin.
   IF sc046_item->>'disposition' IS DISTINCT FROM 'accepted'
    OR sc046_item->>'responseType' IS DISTINCT FROM 'positive_aperak'
    OR nullif(sc046_item->>'transactionId','') IS NULL
    OR sc046_item ? 'versionState'
    OR sc046_item#>>'{sourceBinding,sourceMessageId}' IS DISTINCT FROM source.id::text
    OR sc046_item#>>'{sourceBinding,rawHash}' IS DISTINCT FROM encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex')
    OR (SELECT count(*) FROM jsonb_array_elements(result) x
      WHERE x->>'transactionId'=sc046_item->>'transactionId')<>1 THEN
    RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
   END IF;
   -- Lock candidate rows after the retained graph/source locks; check every
   -- binding below AFTER any row-lock wait, including mutable origin context.
   -- Authentic reuse may have an earlier source origin in the SAME scope.
   SELECT s.* INTO sc046_series FROM public.ediel_ack_transaction_results a
   JOIN public.meter_reading_series s ON s.id=a.persisted_series_id
   JOIN public.ediel_messages o ON o.id=s.source_ediel_message_id
   JOIN gridex_utilts_binding.contracts c ON c.series_id=s.id
   WHERE a.company_id=p_company_id AND a.environment=p_environment
    AND a.source_message_id=source.id AND a.source_transaction_id=sc046_item->>'transactionId'
    AND s.id::text=sc046_item->>'seriesId'
   FOR SHARE OF a,s,o,c;
   IF NOT FOUND THEN
    RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
   END IF;
   SELECT count(*) INTO sc046_count
   FROM public.ediel_ack_transaction_results a
   JOIN public.meter_reading_series s ON s.id=a.persisted_series_id
   JOIN public.ediel_messages o ON o.id=s.source_ediel_message_id
   JOIN gridex_utilts_binding.contracts c ON c.series_id=s.id
   WHERE a.company_id=p_company_id AND a.environment=p_environment
    AND a.source_message_id=source.id AND a.source_transaction_id=sc046_item->>'transactionId'
    AND a.disposition='accepted' AND a.persistence_status='persisted' AND a.planned_response_type='positive_aperak'
    AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
    AND s.id::text=sc046_item->>'seriesId' AND s.company_id=p_company_id
    AND s.message_code=p_message_code AND s.source_transaction_reference=a.source_transaction_id
    AND o.company_id=p_company_id AND o.environment=p_environment AND o.direction='inbound'
    AND o.message_family='UTILTS' AND o.message_code=p_message_code AND o.raw_payload IS NOT NULL
    AND c.company_id=p_company_id AND c.environment=p_environment
    AND c.source_message_id=o.id AND c.transaction_id=a.source_transaction_id
    AND c.contract_version IN (1,2) AND c.contract->'version'=to_jsonb(c.contract_version)
    AND c.contract_version::text=sc046_item->>'contractVersion' AND c.contract_hash=sc046_item->>'contractHash'
    AND c.contract_hash=encode(sha256(convert_to(c.contract::text,'UTF8')),'hex')
    AND c.contract=sc046_item->'consumptionContract'
    AND s.raw_transaction->'consumptionContract'=c.contract
    AND jsonb_typeof(s.raw_transaction)='object'
    AND s.immutable_hash=encode(sha256(convert_to(s.raw_transaction::text,'UTF8')),'hex');
   IF sc046_count<>1 THEN
    RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
   END IF;
   -- This existing port independently validates stored raw/contract/source and
   -- supported point/decimal authority. NULL or disagreement is never current.
   sc046_contract:=gridex_utilts_binding.stored_contract_v1(p_company_id,source.id,sc046_item->>'transactionId');
   IF jsonb_typeof(sc046_contract) IS DISTINCT FROM 'object'
    OR sc046_contract IS DISTINCT FROM sc046_item->'consumptionContract' THEN
    RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
   END IF;
   -- Installed immutable-series guard permits changing only is_current.
   -- Initial1 and correction-with-predecessor are born current, including
   -- later noncurrent replay. U04's higher/no-predecessor birth is late history.
   IF sc046_series.version_no=1 AND sc046_series.supersedes_series_id IS NULL THEN
    sc046_state:='current';
   ELSIF sc046_series.version_no>1 AND sc046_series.supersedes_series_id IS NOT NULL THEN
    SELECT count(*) INTO sc046_count FROM public.meter_reading_series p
    JOIN public.ediel_messages o ON o.id=p.source_ediel_message_id
    WHERE p.id=sc046_series.supersedes_series_id AND p.id<>sc046_series.id
     AND p.company_id=p_company_id AND o.company_id=p_company_id AND o.environment=p_environment
     AND o.direction='inbound' AND o.message_family='UTILTS' AND o.message_code=p_message_code
     AND p.version_no=sc046_series.version_no-1
     AND p.series_kind=sc046_series.series_kind AND p.message_code IS NOT DISTINCT FROM sc046_series.message_code
     AND coalesce(p.external_metering_point_id,'')=coalesce(sc046_series.external_metering_point_id,'')
     AND coalesce(p.grid_area_id,'')=coalesce(sc046_series.grid_area_id,'')
     AND p.period_start IS NOT DISTINCT FROM sc046_series.period_start
     AND p.period_end IS NOT DISTINCT FROM sc046_series.period_end
     AND p.resolution=sc046_series.resolution AND coalesce(p.product_id,'')=coalesce(sc046_series.product_id,'');
    IF sc046_count<>1 THEN
     RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
    END IF;
    sc046_state:='current';
   ELSIF sc046_series.version_no>1 AND sc046_series.supersedes_series_id IS NULL AND sc046_series.is_current IS FALSE THEN
    sc046_state:='late_older_history';
   ELSE
    RAISE EXCEPTION 'utilts_return_state_unavailable' USING ERRCODE='P0U01';
   END IF;
   -- Birth remains the compatibility default. A distinct active same-cohort
   -- series supplies historical consumer interpretation only with complete
   -- own-source/ACK/raw/contract authority and strictly newer stored532/512.
   -- Admission of the requested source still belongs to the retained owner;
   -- no caller namespace, lineage or mutable is_current flag qualifies it.
   IF sc046_state='current' THEN
    SELECT array_agg(h.id ORDER BY h.id) INTO sc046_heads
    FROM public.meter_reading_series h
    LEFT JOIN public.ediel_messages o ON o.id=h.source_ediel_message_id
    WHERE h.id<>sc046_series.id AND h.company_id=p_company_id AND h.is_current
     AND (o.environment=p_environment OR o.id IS NULL)
     AND h.series_kind=sc046_series.series_kind AND h.message_code IS NOT DISTINCT FROM sc046_series.message_code
     AND coalesce(h.external_metering_point_id,'')=coalesce(sc046_series.external_metering_point_id,'')
     AND coalesce(h.grid_area_id,'')=coalesce(sc046_series.grid_area_id,'')
     AND h.period_start IS NOT DISTINCT FROM sc046_series.period_start
     AND h.period_end IS NOT DISTINCT FROM sc046_series.period_end
     AND h.resolution=sc046_series.resolution AND coalesce(h.product_id,'')=coalesce(sc046_series.product_id,'');
    IF coalesce(cardinality(sc046_heads),0)>0 THEN
     -- The returned A counts too when current: two mutable current markers
     -- cannot silently choose a head. Invalid witness bindings never become
     -- the no-head compatibility branch by filtering the bad metadata away.
     IF cardinality(sc046_heads)<>1 OR sc046_series.is_current IS TRUE THEN
      RAISE EXCEPTION 'utilts_return_state_head_unavailable' USING ERRCODE='P0U01';
     END IF;
     SELECT * INTO sc046_head FROM public.meter_reading_series WHERE id=sc046_heads[1] FOR SHARE;
     SELECT * INTO sc046_head_source FROM public.ediel_messages WHERE id=sc046_head.source_ediel_message_id FOR SHARE;
     IF NOT FOUND OR sc046_head_source.company_id IS DISTINCT FROM p_company_id
      OR sc046_head_source.environment IS DISTINCT FROM p_environment OR sc046_head_source.direction IS DISTINCT FROM 'inbound'
      OR sc046_head_source.message_family IS DISTINCT FROM 'UTILTS' OR sc046_head_source.message_code IS DISTINCT FROM p_message_code
      OR sc046_head_source.raw_payload IS NULL OR sc046_head.is_current IS DISTINCT FROM true
      OR sc046_head.version_no<=sc046_series.version_no OR sc046_head.supersedes_series_id IS NULL
      OR jsonb_typeof(sc046_head.raw_transaction) IS DISTINCT FROM 'object'
      OR sc046_head.raw_transaction->>'transactionId' IS DISTINCT FROM sc046_head.source_transaction_reference
      OR sc046_head.immutable_hash IS DISTINCT FROM encode(sha256(convert_to(sc046_head.raw_transaction::text,'UTF8')),'hex') THEN
      RAISE EXCEPTION 'utilts_return_state_head_unavailable' USING ERRCODE='P0U01';
     END IF;
     -- The existing storage graph serializes series/ACK/receipt/contract
     -- writers. These row locks precede all mutable context qualification.
     PERFORM 1 FROM public.ediel_ack_transaction_results a WHERE a.source_message_id=sc046_head_source.id
      AND a.source_transaction_id=sc046_head.source_transaction_reference FOR SHARE;
     PERFORM 1 FROM gridex_utilts_binding.receipts r WHERE r.source_message_id=sc046_head_source.id FOR SHARE;
     SELECT c.contract INTO sc046_head_contract FROM gridex_utilts_binding.contracts c WHERE c.series_id=sc046_head.id FOR SHARE;
     SELECT count(*) INTO sc046_count FROM public.ediel_ack_transaction_results a
     JOIN gridex_utilts_binding.receipts r ON r.source_message_id=a.source_message_id
     JOIN gridex_utilts_binding.contracts c ON c.series_id=a.persisted_series_id
     WHERE a.source_message_id=sc046_head_source.id AND a.source_transaction_id=sc046_head.source_transaction_reference
      AND a.company_id=p_company_id AND a.environment=p_environment AND a.persisted_series_id=sc046_head.id
      AND a.disposition='accepted' AND a.persistence_status='persisted' AND a.planned_response_type='positive_aperak'
      AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
      AND r.company_id=p_company_id AND r.environment=p_environment AND r.message_code=p_message_code
      AND r.raw_hash=encode(sha256(convert_to(sc046_head_source.raw_payload,'UTF8')),'hex')
      AND r.source_context=gridex_utilts_binding.source_context_v1(sc046_head_source)
      AND r.membership ? sc046_head.source_transaction_reference
      AND c.company_id=p_company_id AND c.environment=p_environment AND c.source_message_id=sc046_head_source.id
      AND c.transaction_id=sc046_head.source_transaction_reference AND c.contract_version IN (1,2)
      AND c.contract_version=r.contract_version AND c.contract->'version'=to_jsonb(c.contract_version)
      AND c.contract->>'companyId'=p_company_id::text AND c.contract->>'environment'=p_environment
      AND c.contract->>'messageCode'=p_message_code AND c.contract->>'transactionId'=sc046_head.source_transaction_reference
      AND c.contract_hash=encode(sha256(convert_to(c.contract::text,'UTF8')),'hex')
      AND c.contract=sc046_head.raw_transaction->'consumptionContract';
     IF sc046_count<>1 OR (SELECT count(*) FROM public.ediel_ack_transaction_results a
      WHERE a.source_message_id=sc046_head_source.id AND a.source_transaction_id=sc046_head.source_transaction_reference)<>1 THEN
      RAISE EXCEPTION 'utilts_return_state_head_unavailable' USING ERRCODE='P0U01';
     END IF;
     -- A higher current head must have the canonical correction birth, with
     -- a genuine same-cohort predecessor. A late-history bit flip cannot mint
     -- a current head, nor can a foreign/mismatched predecessor qualify it.
     SELECT count(*) INTO sc046_count FROM public.meter_reading_series p
     JOIN public.ediel_messages o ON o.id=p.source_ediel_message_id
     WHERE p.id=sc046_head.supersedes_series_id AND p.id<>sc046_head.id
      AND p.company_id=p_company_id AND o.company_id=p_company_id AND o.environment=p_environment
      AND o.direction='inbound' AND o.message_family='UTILTS' AND o.message_code=p_message_code
      AND p.version_no=sc046_head.version_no-1
      AND p.series_kind=sc046_head.series_kind AND p.message_code IS NOT DISTINCT FROM sc046_head.message_code
      AND coalesce(p.external_metering_point_id,'')=coalesce(sc046_head.external_metering_point_id,'')
      AND coalesce(p.grid_area_id,'')=coalesce(sc046_head.grid_area_id,'')
      AND p.period_start IS NOT DISTINCT FROM sc046_head.period_start
      AND p.period_end IS NOT DISTINCT FROM sc046_head.period_end
      AND p.resolution=sc046_head.resolution AND coalesce(p.product_id,'')=coalesce(sc046_head.product_id,'');
     IF sc046_count<>1 THEN
      RAISE EXCEPTION 'utilts_return_state_head_unavailable' USING ERRCODE='P0U01';
     END IF;
     sc046_contract:=gridex_utilts_binding.stored_contract_v1(p_company_id,sc046_head_source.id,sc046_head.source_transaction_reference);
     IF jsonb_typeof(sc046_contract) IS DISTINCT FROM 'object' OR sc046_contract IS DISTINCT FROM sc046_head_contract THEN
      RAISE EXCEPTION 'utilts_return_state_head_unavailable' USING ERRCODE='P0U01';
     END IF;
     -- Use the same532-before512 fallback as canonical v2. No-head legacy
     -- rows keep their old behavior; a witness with missing/unbound time fails
     -- closed, including malformed immutable raw dates rather than guessing.
     BEGIN
      IF sc046_series.registration_date IS DISTINCT FROM nullif(sc046_series.raw_transaction->>'registrationDate','')::timestamptz
       OR sc046_series.latest_update_date IS DISTINCT FROM nullif(sc046_series.raw_transaction->>'latestUpdateDate','')::timestamptz
       OR sc046_head.registration_date IS DISTINCT FROM nullif(sc046_head.raw_transaction->>'registrationDate','')::timestamptz
       OR sc046_head.latest_update_date IS DISTINCT FROM nullif(sc046_head.raw_transaction->>'latestUpdateDate','')::timestamptz THEN
       RAISE EXCEPTION 'utilts_return_state_head_time_unavailable' USING ERRCODE='P0U01';
      END IF;
     EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'utilts_return_state_head_time_unavailable' USING ERRCODE='P0U01';
     END;
     sc046_returned_time:=coalesce(sc046_series.latest_update_date,sc046_series.registration_date);
     sc046_head_time:=coalesce(sc046_head.latest_update_date,sc046_head.registration_date);
     IF sc046_returned_time IS NULL OR sc046_head_time IS NULL THEN
      RAISE EXCEPTION 'utilts_return_state_head_time_unavailable' USING ERRCODE='P0U01';
     END IF;
     IF sc046_head_time>sc046_returned_time THEN sc046_state:='late_older_history'; END IF;
    END IF;
   END IF;
   sc046_item:=sc046_item||jsonb_build_object('versionState',sc046_state);
  END IF;
  -- Array iteration retains order; all existing members and nonpersisted
  -- results (including negative outcomes and NULL content) stay untouched.
  sc046_answer:=sc046_answer||jsonb_build_array(sc046_item);
 END LOOP;
 result:=sc046_answer;
 -- SC046 stored return-state end
$classification$;
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid)
 INTO STRICT before_metadata,old_body,old_definition FROM pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(old_body,'UTF8')),'hex')<>'d1072ccfd2c9ed9d7edd8e4bf780c0809bb4d904fe61a579be5239dfa6f220b1'
  OR (length(old_body)-length(replace(old_body,declaration_anchor,'')))<>length(declaration_anchor)
  OR (length(old_body)-length(replace(old_body,return_anchor,'')))<>length(return_anchor)
  OR position('sc046_' IN old_body)>0 THEN
  RAISE EXCEPTION 'utilts_return_state_predecessor_conflict' USING ERRCODE='P0U01';
 END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid='public.meter_reading_series'::regclass
  AND t.tgname='meter_reading_series_immutable_guard' AND NOT t.tgisinternal
  AND t.tgenabled IN ('O','A') AND t.tgtype=27
  AND t.tgfoid='public.gridex_guard_immutable_meter_reading_series()'::regprocedure)
  OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
    WHERE p.oid='public.gridex_guard_immutable_meter_reading_series()'::regprocedure)
    IS DISTINCT FROM '2042b573d05a577deaa451e1fcc66e1c797dd1e52c4b1a7756afda4632f1bf43' THEN
  RAISE EXCEPTION 'utilts_return_state_immutable_guard_unavailable' USING ERRCODE='P0U01';
 END IF;
 new_body:=replace(old_body,declaration_anchor,declaration_anchor||declarations);
 new_body:=replace(new_body,return_anchor,classification||return_anchor);
 IF replace(replace(new_body,declaration_anchor||declarations,declaration_anchor),classification,'') IS DISTINCT FROM old_body
  OR (length(old_definition)-length(replace(old_definition,old_body,'')))<>length(old_body) THEN
  RAISE EXCEPTION 'utilts_return_state_inverse_conflict' USING ERRCODE='P0U01';
 END IF;
 new_definition:=replace(old_definition,old_body,new_body);
 EXECUTE new_definition;
 SELECT to_jsonb(p)-'prosrc',p.prosrc INTO STRICT after_metadata,installed_body FROM pg_proc p WHERE p.oid=target;
 IF after_metadata IS DISTINCT FROM before_metadata OR installed_body IS DISTINCT FROM new_body
  OR replace(replace(installed_body,declaration_anchor||declarations,declaration_anchor),classification,'') IS DISTINCT FROM old_body THEN
  RAISE EXCEPTION 'utilts_return_state_metadata_or_inverse_conflict' USING ERRCODE='P0U01';
 END IF;
END
$migration$$sc046$;
END $repair_create$;

DO $repair_assert$
DECLARE
  seven regprocedure := to_regprocedure('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)');
  r record;
BEGIN
  IF to_regprocedure('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_postcondition: 6-arg overload still present';
  END IF;
  SELECT md5(p.prosrc) AS h, p.prosecdef, p.proconfig, p.pronargdefaults,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc,
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
    INTO r FROM pg_catalog.pg_proc p WHERE p.oid = seven;
  IF seven IS NULL THEN
    RAISE EXCEPTION 'utilts_actor_wrapper_repair_postcondition: 7-arg function absent';
  END IF;
  IF coalesce(pg_catalog.current_setting('gridex.utilts_actor_wrapper_repair', true), '') = 'create' THEN
    IF r.h IS DISTINCT FROM '2f3ea8b4f861d02e93be3582b1fad5f1' OR NOT r.prosecdef
       OR r.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog'] OR r.pronargdefaults <> 1
       OR NOT r.svc OR r.anon_x OR r.auth_x THEN
      RAISE EXCEPTION 'utilts_actor_wrapper_repair_postcondition: md5 % secdef % config % defaults % svc % anon % auth %',
        r.h, r.prosecdef, r.proconfig, r.pronargdefaults, r.svc, r.anon_x, r.auth_x;
    END IF;
  END IF;
END $repair_assert$;
COMMIT;
