-- AV10: retain the separate maximum-demand review. Apply only a single
-- source-bound ordinary energy value, never request completion, billing or ACK.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE TABLE gridex_e66_intake.separate_energy_receipts (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.separate_peak_holds(source_id),
  company_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  command_hash bytea NOT NULL CHECK (octet_length(command_hash)=32),
  request_id uuid,
  sent_proof_hash bytea CHECK (octet_length(sent_proof_hash)=32),
  value_id uuid UNIQUE,
  normalized_id uuid UNIQUE,
  CHECK (num_nonnulls(request_id,sent_proof_hash,value_id,normalized_id) IN (0,4)),
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_e66_intake.separate_energy_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.separate_energy_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.apply_separate_energy_v1(
  p_company uuid, p_environment text, p_mailbox uuid, p_source uuid,
  p_actor uuid, p_lease uuid, p_command jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $energy$
DECLARE
  w gridex_e66_intake.work;
  h gridex_e66_intake.separate_peak_holds;
  saved gridex_e66_intake.separate_energy_receipts;
  src public.ediel_messages;
  q public.grid_owner_data_requests;
  m public.metering_values;
  peak text := p_command->>'transactionId';
  energy text := p_command->>'energyTransactionId';
  assessment uuid := (p_command->>'assessmentId')::uuid;
  items jsonb := p_command->'transactions';
  fingerprint bytea := sha256(convert_to(p_command::text,'UTF8'));
  replaying boolean;
  held jsonb;
  pc jsonb;
  ec jsonb;
  obs jsonb;
  tokens jsonb;
  amount numeric;
  proof jsonb;
  stamp bytea;
  lo timestamptz;
  hi timestamptz;
  persisted jsonb;
  unsupported boolean;
  normalized uuid;
BEGIN
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO STRICT w FROM gridex_e66_intake.work
    WHERE (source_id,company_id,environment,mailbox_id)=(p_source,p_company,p_environment,p_mailbox)
    FOR UPDATE;
  SELECT * INTO saved FROM gridex_e66_intake.separate_energy_receipts WHERE source_id=p_source FOR SHARE;
  replaying:=FOUND;
  -- A held command stays held even when a later retry could now write.
  IF replaying AND saved.value_id IS NULL THEN
    IF (saved.company_id,saved.environment,saved.command_hash) IS DISTINCT FROM (p_company,p_environment,fingerprint)
    THEN RAISE EXCEPTION 'e66_separate_energy_replay_changed' USING ERRCODE='55000'; END IF;
    RETURN gridex_e66_intake.hold_separate_peak_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,assessment,peak,energy);
  END IF;
  IF replaying THEN
    SELECT * INTO STRICT h FROM gridex_e66_intake.separate_peak_holds WHERE source_id=p_source FOR SHARE;
    IF w.phase IS DISTINCT FROM 'separate_peak_review'
      OR w.lease_token IS NOT NULL OR w.lease_actor IS NOT NULL OR w.lease_until IS NOT NULL
      OR (saved.company_id,saved.environment,saved.command_hash) IS DISTINCT FROM (p_company,p_environment,fingerprint)
      OR (h.company_id,h.environment,h.mailbox_id,h.reception_id,h.payload_sha256,h.actor_id,
          h.lease_token,h.assessment_id,h.transaction_id,h.energy_transaction_id)
         IS DISTINCT FROM (p_company,p_environment,p_mailbox,w.reception_id,w.payload_sha256,
                            p_actor,p_lease,assessment,peak,energy)
      OR h.profile_checksum IS DISTINCT FROM gridex_ediel_source_rules.require_v1(p_company,p_source)->>'sourceHash'
      OR NOT EXISTS (SELECT FROM gridex_received_sources.validation_assessments a
        WHERE (a.id,a.company_id,a.environment,a.source_message_id,a.source_payload_hash)
          =(assessment,p_company,p_environment,p_source,w.payload_sha256)
        AND NOT EXISTS (SELECT FROM gridex_received_sources.validation_assessments child
                        WHERE child.previous_assessment_id=a.id))
    THEN RAISE EXCEPTION 'e66_separate_energy_replay_changed' USING ERRCODE='55000'; END IF;
    PERFORM gridex_received_sources.require_utilts_transaction_v1(
      p_company,p_source,peak,'accepted','positive_aperak','[]'::jsonb);
    PERFORM gridex_received_sources.require_utilts_transaction_v1(
      p_company,p_source,energy,'accepted','positive_aperak','[]'::jsonb);
  ELSE
    held:=gridex_e66_intake.hold_separate_peak_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,assessment,peak,energy);
    -- A previous hold was not an authorization to extend its effects.
    IF held->>'replayed' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'e66_separate_energy_claim_required' USING ERRCODE='55000'; END IF;
  END IF;

  SELECT * INTO STRICT src FROM public.ediel_messages
    WHERE (id,company_id,environment,immutable_payload_hash)=(p_source,p_company,p_environment,w.payload_sha256)
      AND direction='inbound' AND message_standard='edifact' AND message_family='UTILTS' AND message_code='E66'
    FOR UPDATE;
  tokens:=gridex_utilts_binding.wire_tokens_v1(src.raw_payload);
  IF jsonb_array_length(items) IS DISTINCT FROM 2
    OR EXISTS (SELECT FROM jsonb_array_elements(items) t WHERE
      (t @> '{"disposition":"accepted","responseType":"positive_aperak"}') IS NOT TRUE
      OR gridex_utilts_binding.validate_contract_v1(t->'consumptionContract') IS NOT TRUE
      OR gridex_utilts_binding.validate_decimal_source_v2(tokens,t,
          CASE WHEN left(src.raw_payload,3)='UNA' THEN substr(src.raw_payload,6,1) ELSE '.' END) IS NOT TRUE
      OR t->>'productId' IS DISTINCT FROM (CASE WHEN t->>'transactionId'=peak THEN '8716867000016' ELSE '8716867000030' END)
      OR t->>'externalMeteringPointId' IS DISTINCT FROM gridex_utilts_binding.supported_point_v1(tokens,t->>'transactionId')
      OR t->'issueCodes' IS DISTINCT FROM '[]'::jsonb
      OR (t->'consumptionContract' @> jsonb_build_object('version',2,'messageCode','E66',
          'transactionId',t->>'transactionId','companyId',p_company,'environment',p_environment)) IS NOT TRUE)
    OR (SELECT jsonb_agg(t->>'transactionId' ORDER BY pos) FROM jsonb_array_elements(items) WITH ORDINALITY a(t,pos))
       IS DISTINCT FROM (SELECT jsonb_agg(t#>>'{elements,2,0}' ORDER BY pos)
         FROM jsonb_array_elements(tokens) WITH ORDINALITY a(t,pos) WHERE t->>'tag'='IDE')
    OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='735')<>1
  THEN RAISE EXCEPTION 'e66_separate_energy_command_invalid' USING ERRCODE='22023'; END IF;
  -- Mixed qualification does not persist inferred source links. An
  -- application projection alone cannot authorize a meter write.
  IF NOT replaying AND num_nulls(src.grid_owner_data_request_id,src.customer_id,src.site_id,
      src.metering_point_id,src.grid_owner_id)>0 THEN
    INSERT INTO gridex_e66_intake.separate_energy_receipts(source_id,company_id,environment,command_hash)
      VALUES (p_source,p_company,p_environment,fingerprint);
    RETURN held;
  END IF;
  SELECT * INTO STRICT q FROM public.grid_owner_data_requests
    WHERE (company_id,id,customer_id,site_id,metering_point_id)
        =(p_company,src.grid_owner_data_request_id,src.customer_id,src.site_id,src.metering_point_id)
      AND grid_owner_id=src.grid_owner_id AND request_scope IN ('meter_values','billing_underlay') AND status='sent'
    FOR UPDATE NOWAIT;
  proof:=public.gridex_read_sent_e73_period_v1(p_company,q.id,p_environment,p_actor);
  lo:=(proof->>'requestedFrom')::timestamptz;
  hi:=(proof->>'requestedUntil')::timestamptz;
  stamp:=sha256(convert_to(proof::text,'UTF8'));
  IF (lo<hi) IS NOT TRUE OR (proof#>>'{replyBinding,role}' IN ('DDQ','DGI')) IS NOT TRUE
    OR (replaying AND (saved.request_id,saved.sent_proof_hash) IS DISTINCT FROM (q.id,stamp))
    OR gridex_e66_intake.is_separate_peak_v1(src.raw_payload,src.application_reference,peak,energy) IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_separate_energy_request_changed' USING ERRCODE='55000'; END IF;

  IF EXISTS (SELECT FROM jsonb_array_elements(items) t
      WHERE t->>'meteringPointId' IS DISTINCT FROM q.metering_point_id::text)
  THEN RAISE EXCEPTION 'e66_separate_energy_point_changed' USING ERRCODE='22023'; END IF;
  SELECT t->'consumptionContract' INTO STRICT pc FROM jsonb_array_elements(items) t WHERE t->>'transactionId'=peak;
  SELECT t->'consumptionContract' INTO STRICT ec FROM jsonb_array_elements(items) t WHERE t->>'transactionId'=energy;
  obs:=ec#>'{observations,0}';
  unsupported := (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='QTY')<>2
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(tokens) t WHERE t->'elements'='[["DTM"],["735","+0100","406"]]'::jsonb)
    OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='324'
        AND t#>>'{elements,1,1}'=to_char(lo+interval '1 hour','YYYYMMDDHH24MI')||to_char(hi+interval '1 hour','YYYYMMDDHH24MI'))<>2;
  IF NOT unsupported THEN
    SELECT replace(t#>>'{elements,1,1}',',','.')::numeric INTO STRICT amount
      FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='QTY' AND t#>>'{elements,1,0}'='136';
  END IF;
  IF pc->'metering' IS DISTINCT FROM '{"capability":"skip","reason":"no_eligible_observations",
        "customerId":null,"siteId":null,"customerSiteId":null,"meteringPointId":null,"gridOwnerId":null,"sourceRequestId":null}'::jsonb
    OR pc->'observations' IS DISTINCT FROM '[]'::jsonb OR pc->'billingContributionOrdinals' IS DISTINCT FROM '[]'::jsonb
    OR pc->'billing' IS DISTINCT FROM ((ec->'billing')||'{"capability":"skip","reason":"e66_no_whole_requested_observation"}'::jsonb)
    OR ec->'metering' IS DISTINCT FROM jsonb_build_object('capability','write','reason',NULL,'customerId',q.customer_id,
      'siteId',q.site_id,'customerSiteId',q.site_id,'meteringPointId',q.metering_point_id,'gridOwnerId',q.grid_owner_id,'sourceRequestId',q.id)
    OR (ec->'billing' @> jsonb_build_object('sourceRequestId',q.id,'requestScope',q.request_scope,'customerId',q.customer_id,
        'siteId',q.site_id,'customerSiteId',q.site_id,'meteringPointId',q.metering_point_id,'gridOwnerId',q.grid_owner_id)) IS NOT TRUE
    OR jsonb_array_length(ec->'observations') IS DISTINCT FROM
      (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='QTY' AND t#>>'{elements,1,0}'='136')
    OR (NOT unsupported AND (
      (ec->'billing' @> jsonb_build_object(
        'capability',CASE WHEN q.request_scope='billing_underlay' THEN 'write' ELSE 'skip' END,
        'reason',CASE WHEN q.request_scope='billing_underlay' THEN NULL ELSE 'billing_not_applicable' END)) IS NOT TRUE
      OR ec->'billingContributionOrdinals' IS DISTINCT FROM (CASE WHEN q.request_scope='billing_underlay' THEN '[0]'::jsonb ELSE '[]'::jsonb END)
      OR (obs @> '{"ordinal":0,"sourceOrdinal":0,"unit":"kWh","productCode":"8716867000030"}') IS NOT TRUE
      OR ((obs->>'periodStart')::timestamptz,(obs->>'periodEnd')::timestamptz,(obs->>'quantity')::numeric)
        IS DISTINCT FROM (lo,hi,amount)))
    OR NOT EXISTS (SELECT FROM public.metering_points mp WHERE (mp.id,mp.company_id,mp.customer_id,mp.site_id,mp.grid_owner_id)
      =(q.metering_point_id,p_company,q.customer_id,q.site_id,q.grid_owner_id)
      AND mp.normalized_metering_point_id=obs->>'externalPoint'
      AND mp.normalized_metering_point_id=gridex_utilts_binding.supported_point_v1(tokens,energy))
  THEN RAISE EXCEPTION 'e66_separate_energy_contract_invalid' USING ERRCODE='22023'; END IF;

  -- Roll back both series as well as the application on a verified but
  -- unsupported wire profile, period or non-initial version. Only this local signal leaves the pure review in place.
  -- All authorization, malformed-contract and other errors abort the entire RPC.
  BEGIN
    IF NOT replaying THEN
      persisted:=gridex_e66_intake.persist_owned_utilts_v1(
        p_company,p_environment,p_source,'E66',src.raw_payload,items,p_actor);
      IF jsonb_array_length(persisted) IS DISTINCT FROM 2
        OR EXISTS (SELECT FROM jsonb_array_elements(persisted) t
          WHERE (t @> '{"persistenceStatus":"persisted","disposition":"accepted","responseType":"positive_aperak"}') IS NOT TRUE
            OR (t->>'versionState' IN ('current','late_older_history')) IS NOT TRUE)
      THEN RAISE EXCEPTION 'e66_separate_energy_unexpected_result' USING ERRCODE='55000'; END IF;
    END IF;
    IF NOT EXISTS (SELECT FROM gridex_utilts_binding.receipts r
        WHERE (r.source_message_id,r.company_id,r.environment,r.raw_hash,r.message_code)
          =(p_source,p_company,p_environment,w.payload_sha256,'E66')
          AND jsonb_array_length(r.membership)=2 AND r.membership @> jsonb_build_array(peak,energy))
      OR gridex_utilts_binding.stored_contract_v1(p_company,p_source,energy) IS DISTINCT FROM ec
      OR gridex_utilts_binding.stored_contract_v1(p_company,p_source,peak) IS DISTINCT FROM pc
      OR (SELECT count(*) FROM public.ediel_ack_transaction_results a WHERE a.source_message_id=p_source)<>2
      OR (SELECT count(*) FROM public.ediel_ack_transaction_results a
           JOIN public.meter_reading_series z ON (z.id,z.company_id,z.source_ediel_message_id,z.source_transaction_reference)
             =(a.persisted_series_id,p_company,p_source,a.source_transaction_id)
           WHERE (a.company_id,a.environment,a.source_message_id)=(p_company,p_environment,p_source)
             AND a.source_transaction_id IN (energy,peak) AND a.disposition='accepted'
             AND a.planned_response_type='positive_aperak' AND a.persistence_status='persisted'
             AND z.immutable_hash=encode(sha256(convert_to(z.raw_transaction::text,'UTF8')),'hex'))<>2
    THEN RAISE EXCEPTION 'e66_separate_energy_binding_changed' USING ERRCODE='55000'; END IF;

    IF gridex_utilts_binding.e66_sync_sources_match_v1(q,p_environment,p_actor,p_source,NULL,ARRAY[]::uuid[]) IS NOT TRUE
    THEN RAISE EXCEPTION 'e66_separate_energy_parties_changed' USING ERRCODE='55000'; END IF;
    IF unsupported OR EXISTS (SELECT FROM jsonb_array_elements(persisted) t WHERE t->>'versionState'='late_older_history')
      OR EXISTS (SELECT FROM public.meter_reading_series z WHERE z.source_ediel_message_id=p_source
         AND (z.is_current IS NOT TRUE OR z.version_no<>1 OR z.supersedes_series_id IS NOT NULL))
      OR EXISTS (SELECT FROM public.metering_values v WHERE v.company_id=p_company AND v.metering_point_id=q.metering_point_id
         AND v.period_start<hi AND v.period_end>lo AND v.id IS DISTINCT FROM saved.value_id)
    THEN RAISE EXCEPTION 'e66_separate_energy_existing_version' USING ERRCODE='P0A10'; END IF;

    IF replaying THEN
      SELECT * INTO STRICT m FROM public.metering_values v
        WHERE (v.company_id,v.id)=(p_company,saved.value_id) FOR SHARE;
    ELSE
      m:=gridex_e66_intake.consume_owned_e66_meter_v1(p_company,p_source,energy,0,p_actor,ec);
    END IF;
    IF (m.company_id,m.source_ediel_message_id,m.source_transaction_reference,m.source_request_id,
        m.metering_point_id,m.customer_id,m.site_id,m.grid_owner_id,m.period_start,m.period_end,m.value_kwh)
      IS DISTINCT FROM (p_company,p_source,energy,q.id,q.metering_point_id,q.customer_id,q.site_id,q.grid_owner_id,lo,hi,amount)
      OR m.is_current IS NOT TRUE OR m.revision_status IS DISTINCT FROM 'current' OR m.previous_value_id IS NOT NULL
      OR (SELECT count(*) FROM gridex_utilts_binding.metering_application_receipts r WHERE r.source_message_id=p_source)<>1
      OR (SELECT count(*) FROM public.metering_values v WHERE v.source_ediel_message_id=p_source)<>1
      OR gridex_utilts_binding.e66_sync_sources_match_v1(q,p_environment,p_actor,p_source,NULL,ARRAY[m.id]) IS NOT TRUE
    THEN RAISE EXCEPTION 'e66_separate_energy_value_invalid' USING ERRCODE='55000'; END IF;
    SELECT n.id INTO STRICT normalized FROM gridex_utilts_binding.metering_application_receipts r
      JOIN public.normalized_metering_values n ON (n.id,n.company_id,n.source_metering_value_id)=(r.normalized_id,p_company,m.id)
      JOIN public.metering_value_sources l ON (l.id,l.company_id,l.metering_value_id,l.normalized_metering_value_id,
        l.source_ediel_message_id,l.source_transaction_reference)=(r.source_link_id,p_company,m.id,n.id,p_source,energy)
      WHERE (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal,r.value_id)
        =(p_company,p_environment,p_source,energy,0,m.id)
        AND r.contract_hash=sha256(convert_to(ec::text,'UTF8'))
        AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(m)
        AND r.normalized_hash=gridex_utilts_binding.application_normalized_hash_v1(n)
        AND (n.source_message_id,n.source_transaction_reference,n.period_start,n.period_end,n.quantity_kwh)
          =(p_source,energy,lo,hi,amount) AND n.revision_status='current'
      FOR SHARE OF n,l,r;
    IF (replaying AND saved.normalized_id IS DISTINCT FROM normalized)
      OR gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'hold_qualification_unverified'
      OR EXISTS (SELECT FROM gridex_e66_intake.qualified WHERE source_id=p_source)
      OR EXISTS (SELECT FROM gridex_e66_metering_stage.jobs WHERE source_id=p_source)
      OR EXISTS (SELECT FROM gridex_e66_intake.completions WHERE source_id=p_source)
      OR EXISTS (SELECT FROM public.billing_underlays WHERE company_id=p_company AND payload->>'edielMessageId'=p_source::text)
      OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=p_company AND a.environment=p_environment
        AND a.related_message_id=p_source AND a.direction='outbound'
        AND (a.message_family IN ('APERAK','UTILTS_ERR')
          OR (a.message_family='UTILTS' AND a.message_code IN ('ERR','UTILTS_ERR'))))
    THEN RAISE EXCEPTION 'e66_separate_energy_review_changed' USING ERRCODE='55000'; END IF;
    IF NOT replaying THEN
      INSERT INTO gridex_e66_intake.separate_energy_receipts
        (source_id,company_id,environment,command_hash,request_id,sent_proof_hash,value_id,normalized_id)
      VALUES (p_source,p_company,p_environment,fingerprint,q.id,stamp,m.id,normalized);
    END IF;
  EXCEPTION WHEN SQLSTATE 'P0A10' THEN
    IF replaying OR SQLERRM<>'e66_separate_energy_existing_version' THEN RAISE; END IF;
    m:=NULL;
  END;
  IF NOT replaying AND (w.lease_until>clock_timestamp()) IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_separate_energy_stale_claim' USING ERRCODE='55000'; END IF;
  IF m.id IS NULL THEN
    INSERT INTO gridex_e66_intake.separate_energy_receipts(source_id,company_id,environment,command_hash)
      VALUES (p_source,p_company,p_environment,fingerprint);
    RETURN held;
  END IF;
  RETURN jsonb_build_object('kind','separate_energy_review','sourceId',p_source,'assessmentId',assessment,
    'transactionId',peak,'energyTransactionId',energy,'meterValueId',m.id,'replayed',replaying);
END
$energy$;
REVOKE ALL ON FUNCTION gridex_e66_intake.apply_separate_energy_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

DO $adapter$
DECLARE
  owner oid := 'public.gridex_commit_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
  before_metadata jsonb;
  body text;
  definition text;
  anchor text := $anchor$ IF p_transactions->>'operation'='hold_separate_peak_review' THEN$anchor$;
  addition text := $entry$ IF p_transactions->>'operation'='apply_separate_energy_review' THEN
  IF jsonb_typeof(p_transactions->'transactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'energyTransactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'assessmentId') IS DISTINCT FROM 'string'
    OR (p_transactions->>'assessmentId')::uuid::text IS DISTINCT FROM p_transactions->>'assessmentId'
    OR jsonb_typeof(p_transactions->'transactions') IS DISTINCT FROM 'array'
    OR p_transactions - ARRAY['operation','assessmentId','transactionId','energyTransactionId','transactions'] <> '{}'::jsonb
  THEN RAISE EXCEPTION 'e66_separate_energy_command_invalid' USING ERRCODE='22023'; END IF;
  RETURN gridex_e66_intake.apply_separate_energy_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_transactions);
 END IF;
$entry$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(owner),to_jsonb(p)-'prosrc'
    INTO STRICT body,definition,before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')
    IS DISTINCT FROM '280465a5fc5ce63f04ac6942aba7a24d761e65d5e39ea1c3192bd49508dc2838'
    OR cardinality(string_to_array(body,anchor))<>2 THEN
    RAISE EXCEPTION 'e66_separate_energy_adapter_owner_changed';
  END IF;
  EXECUTE replace(definition,body,replace(body,anchor,addition||anchor));
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM before_metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM replace(body,anchor,addition||anchor)
  THEN RAISE EXCEPTION 'e66_separate_energy_adapter_changed'; END IF;
END
$adapter$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
