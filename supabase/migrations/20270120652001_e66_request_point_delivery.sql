-- 25.8. An E66 that answers our own E73 with several IDEs uses the stepwise
-- point delivery. Each IDE is compared with the request on its own. Only an IDE
-- for the requested point and period is counted towards the request, which is
-- received only when every requested hour has arrived. A source with one IDE
-- keeps its existing path.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_e66_intake.point_request_basis (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.point_deliveries(source_id),
  company_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  request_id uuid NOT NULL REFERENCES public.grid_owner_data_requests(id),
  requested_from timestamptz NOT NULL,
  requested_until timestamptz NOT NULL,
  actor_id uuid NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text,
  synced_at timestamptz,
  CHECK (requested_from<requested_until)
);
CREATE INDEX point_request_basis_request_idx ON gridex_e66_intake.point_request_basis(company_id,request_id);
ALTER TABLE gridex_e66_intake.point_request_basis ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_request_basis FROM PUBLIC, anon, authenticated, service_role;

-- The request that this stepwise source answers, or null.
CREATE FUNCTION gridex_e66_intake.point_request_v1(p_source uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT b.request_id FROM gridex_e66_intake.point_request_basis b WHERE b.source_id=p_source
$$;

-- Verifies the prepared attribution against the sent original and the request.
CREATE FUNCTION gridex_e66_intake.bind_point_request_v1(
  w gridex_e66_intake.work,m public.ediel_messages,p_actor uuid,p_transactions jsonb
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  ids uuid[];
  q public.grid_owner_data_requests;
  sent jsonb;
  reference text;
  requested tstzrange;
  tx jsonb;
  inside boolean;
BEGIN
  SELECT array_agg(DISTINCT (t#>>'{consumptionContract,metering,sourceRequestId}')::uuid) INTO ids
    FROM jsonb_array_elements(p_transactions) t WHERE t#>>'{consumptionContract,metering,sourceRequestId}' IS NOT NULL;
  IF ids IS NULL THEN
    IF m.grid_owner_data_request_id IS NOT NULL THEN RAISE EXCEPTION 'e66_point_delivery_original_required'; END IF;
    RETURN;
  END IF;
  IF cardinality(ids)<>1 OR (m.grid_owner_data_request_id<>ids[1]) IS TRUE
  THEN RAISE EXCEPTION 'e66_point_request_scope_invalid'; END IF;
  SELECT * INTO q FROM public.grid_owner_data_requests r
    WHERE (r.company_id,r.id)=(w.company_id,ids[1]) AND r.request_scope IN ('meter_values','billing_underlay')
      AND r.status IN ('sent','received') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_request_scope_invalid'; END IF;
  sent:=public.gridex_read_sent_e73_period_v1(w.company_id,q.id,w.environment,p_actor);
  reference:=gridex_utilts_binding.e66_reply_reference_v1(m.raw_payload,w.environment,sent->'replyBinding');
  IF sent IS NULL OR reference IS NULL OR public.gridex_match_e66_to_sent_e73_reference_v1(
      w.company_id,w.environment,p_actor,reference) IS DISTINCT FROM ids
  THEN RAISE EXCEPTION 'e66_point_request_reference_invalid'; END IF;
  requested:=tstzrange((sent->>'requestedFrom')::timestamptz,(sent->>'requestedUntil')::timestamptz,'[)');

  FOR tx IN SELECT value FROM jsonb_array_elements(p_transactions) WHERE value->>'disposition'='accepted' LOOP
    inside:=tx#>>'{consumptionContract,metering,meteringPointId}'=q.metering_point_id::text AND EXISTS(
      SELECT FROM jsonb_array_elements(tx#>'{consumptionContract,observations}') o
      WHERE tstzrange((o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz,'[)') && requested);
    IF inside IS DISTINCT FROM (tx#>>'{consumptionContract,metering,sourceRequestId}' IS NOT NULL)
      OR tx#>>'{consumptionContract,billing,sourceRequestId}' IS DISTINCT FROM tx#>>'{consumptionContract,metering,sourceRequestId}'
      OR (inside AND (tx#>>'{consumptionContract,metering,customerId}',tx#>>'{consumptionContract,metering,siteId}',
            tx#>>'{consumptionContract,metering,gridOwnerId}')
          IS DISTINCT FROM (q.customer_id::text,q.site_id::text,q.grid_owner_id::text))
    THEN RAISE EXCEPTION 'e66_point_request_attribution_invalid'; END IF;
    IF NOT inside THEN
      -- Stored for its own customer at most, and never counted as an answer.
      INSERT INTO public.ediel_unresolved_items
        (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
      VALUES(w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
        'Svaret på begäran innehåller en serie för en mätpunkt eller period som inte är begärd. Kontrollera med nätägaren.',
        jsonb_build_object('reason','e66_series_not_requested','dataRequestId',q.id,'seriesReference',tx->>'transactionId',
          'externalMeteringPointId',tx#>>'{consumptionContract,observations,0,externalPoint}',
          'meteringPointId',tx#>>'{consumptionContract,metering,meteringPointId}'),'open');
    END IF;
  END LOOP;
  INSERT INTO gridex_e66_intake.point_request_basis
    (source_id,company_id,environment,request_id,requested_from,requested_until,actor_id)
    VALUES(w.source_id,w.company_id,w.environment,q.id,lower(requested),upper(requested),p_actor);
  UPDATE public.ediel_messages x SET grid_owner_data_request_id=q.id,customer_id=q.customer_id,site_id=q.site_id,
      metering_point_id=q.metering_point_id,grid_owner_id=q.grid_owner_id
    WHERE (x.company_id,x.id)=(w.company_id,w.source_id);
END $$;

-- True when every IDE for the request is stored and none of them waits for a person.
CREATE FUNCTION gridex_e66_intake.point_request_stored_v1(p_source uuid,p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(bool_and(n.source_id IS NOT NULL AND h.source_id IS NULL),false)
  FROM gridex_e66_intake.point_request_basis b
  JOIN gridex_e66_intake.mixed_accepted_transactions t ON t.source_id=b.source_id
  JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id,c.contract_hash)=(b.company_id,t.series_id,t.contract_hash)
  LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n
    ON (n.source_id,n.transaction_id,n.contract_hash)=(t.source_id,t.transaction_id,t.contract_hash)
  LEFT JOIN gridex_e66_intake.point_delivery_holds h
    ON (h.source_id,h.transaction_id)=(t.source_id,t.transaction_id) AND h.resolved_at IS NULL
  WHERE (b.source_id,b.request_id)=(p_source,p_request) AND c.contract#>>'{metering,sourceRequestId}'=p_request::text
$$;

-- The ordinary request owner measures what has arrived and decides the status.
CREATE FUNCTION gridex_e66_intake.sync_point_request_v1(w gridex_e66_intake.work,p_actor uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  request uuid:=gridex_e66_intake.point_request_v1(w.source_id);
  ids uuid[];
  result text;
  cause text;
BEGIN
  IF request IS NULL OR NOT gridex_e66_intake.point_request_stored_v1(w.source_id,request) THEN RETURN; END IF;
  SELECT array_agg(v.id ORDER BY v.period_start,v.id) INTO ids
    FROM gridex_e66_intake.mixed_accepted_transactions t
    JOIN public.meter_reading_series h ON (h.company_id,h.id)=(w.company_id,t.series_id) AND h.is_current
    JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(h.company_id,h.id)
      AND c.contract#>>'{metering,sourceRequestId}'=request::text
    JOIN gridex_e66_metering_stage.mixed_effects e ON (e.source_id,e.transaction_id)=(t.source_id,t.transaction_id)
    JOIN public.metering_values v ON (v.company_id,v.id)=(w.company_id,e.metering_id) AND v.is_current AND v.revision_status='current'
    WHERE t.source_id=w.source_id;
  IF ids IS NULL THEN
    result:='replaced';
  ELSE
    BEGIN
      result:=public.gridex_sync_current_e66_request_v1(w.company_id,request,p_actor,w.source_id,ids,
        jsonb_build_object('edielMessageId',w.source_id,'ingestedMeterValueId',ids[1],'ingestedMeterValueIds',to_jsonb(ids)))->>'status';
    EXCEPTION WHEN insufficient_privilege OR check_violation OR object_not_in_prerequisite_state THEN
      -- The values are stored and answered. Only the request needs a person.
      result:='held'; cause:=SQLERRM;
    END;
  END IF;
  UPDATE gridex_e66_intake.point_request_basis SET outcome=result,synced_at=clock_timestamp() WHERE source_id=w.source_id;
  IF result='held' THEN
    INSERT INTO public.ediel_unresolved_items
      (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
    SELECT w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
      'Mätvärdena är inlästa men begäran kunde inte uppdateras. Kontrollera begäran.',
      jsonb_build_object('reason','e66_request_not_updated','cause',cause,'dataRequestId',request),'open'
    WHERE NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(w.company_id,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_request_not_updated' AND i.status IN ('open','manual_review','in_review'));
  ELSE
    UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
        resolved_by=p_actor,resolution_status='request_updated'
      WHERE (i.company_id,i.source_message_id)=(w.company_id,w.source_id)
        AND i.extracted_identifiers->>'reason'='e66_request_not_updated' AND i.status IN ('open','manual_review','in_review');
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.point_request_v1(uuid),
  gridex_e66_intake.bind_point_request_v1(gridex_e66_intake.work,public.ediel_messages,uuid,jsonb),
  gridex_e66_intake.point_request_stored_v1(uuid,uuid),
  gridex_e66_intake.sync_point_request_v1(gridex_e66_intake.work,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_commit_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,
  p_assessment uuid,p_transactions jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  m public.ediel_messages;
  tx jsonb;
  tokens jsonb;
  point text;
  ide integer;
  boundary integer;
  unknown_count integer:=0;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  IF gridex_e66_intake.sg11_forbidden_timestamp_v2(m.raw_payload) IS NOT NULL
    OR NOT EXISTS(SELECT FROM public.ediel_rule_packs p
      WHERE p.id=(gridex_ediel_source_rules.require_v1(p_company,p_source)->>'rulePackId')::uuid
        AND p.family='UTILTS' AND p.guide_version='25-A-5')
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='MKS' AND t#>>'{elements,2,0}' IN ('E02','E03'))
    OR jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<2
    OR gridex_ack_authority.wire_v1(m.raw_payload)->'ide' IS DISTINCT FROM
      (SELECT jsonb_agg(txn->>'transactionId' ORDER BY ord) FROM jsonb_array_elements(p_transactions) WITH ORDINALITY a(txn,ord))
  THEN RAISE EXCEPTION 'e66_point_delivery_original_required'; END IF;

  FOR tx IN SELECT value FROM jsonb_array_elements(p_transactions) LOOP
    IF tx->>'disposition'='accepted' THEN CONTINUE; END IF;
    IF (tx->>'disposition',tx->>'responseType',tx->'issueCodes') IS DISTINCT FROM
      ('processability_rejected'::text,'utilts_err'::text,'["UTILTS_E66_UNKNOWN_METERING_POINT"]'::jsonb)
    THEN RAISE EXCEPTION 'e66_point_delivery_e10_required'; END IF;
    SELECT (t->>'index')::integer INTO STRICT ide FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='IDE' AND t#>>'{elements,2,0}'=tx->>'transactionId';
    SELECT min((t->>'index')::integer) INTO boundary FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag' IN ('SEQ','IDE','UNT') AND (t->>'index')::integer>ide;
    SELECT t#>>'{elements,2,0}' INTO STRICT point FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='LOC' AND t#>>'{elements,1,0}'='172'
        AND (t->>'index')::integer>ide AND (t->>'index')::integer<boundary;
    IF point IS NULL OR point !~ '^[0-9]{18}$' OR EXISTS(
        SELECT FROM public.metering_points p WHERE p.company_id=p_company
          AND (point IN (p.meter_point_id,p.metering_point_id,p.ediel_reference,p.ediel_metering_point_id,p.site_facility_id)
            OR p.normalized_metering_point_id=public.gridex_normalize_metering_point_id(point)))
    THEN RAISE EXCEPTION 'e66_point_delivery_unknown_required'; END IF;
    PERFORM gridex_e66_intake.record_point_review_v1(w,point,true);
    unknown_count:=unknown_count+1;
  END LOOP;
  IF unknown_count=jsonb_array_length(p_transactions)
  THEN RAISE EXCEPTION 'e66_point_delivery_mixed_required'; END IF;
  IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source) THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_qualification_receipts q
      JOIN gridex_e66_intake.point_deliveries d USING(source_id)
      WHERE (d.source_id,d.source_sha256,q.command_hash)
        =(p_source,w.payload_sha256,encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex'))
        AND d.completed_at IS NULL)
    THEN RAISE EXCEPTION 'e66_point_delivery_replay_changed'; END IF;
    RETURN p_source;
  END IF;

  -- The private storage owners have no environment switch. Their transient
  -- phase never commits or becomes eligible for the separate test worker.
  INSERT INTO gridex_e66_intake.point_deliveries(source_id,source_sha256) VALUES(p_source,w.payload_sha256);
  PERFORM gridex_e66_intake.bind_point_request_v1(w,m,p_actor,p_transactions);
  PERFORM gridex_e66_intake.commit_mixed_qualification_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_assessment,p_transactions);
  -- The file does not refer to these requests. The values are stored, but only
  -- a person can tell whether it also answers an open request for a point.
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT p_company,p_source,'business_match_or_authorization','warning',p_environment,
    'Kontrollera om filen även besvarar den öppna begäran om mätvärden för punkten.',
    jsonb_build_object('reason','e66_open_request_not_referenced','dataRequestId',r.id,'meteringPointId',r.metering_point_id),'open'
  FROM public.grid_owner_data_requests r
  WHERE r.company_id=p_company AND r.request_scope IN ('meter_values','billing_underlay') AND r.status IN ('pending','sent')
    AND r.id IS DISTINCT FROM gridex_e66_intake.point_request_v1(p_source)
    AND EXISTS(SELECT FROM jsonb_array_elements(p_transactions) t WHERE t->>'disposition'='accepted'
      AND t#>>'{consumptionContract,metering,meteringPointId}'=r.metering_point_id::text)
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=p_company
      AND i.extracted_identifiers->>'dataRequestId'=r.id::text AND i.status IN ('open','manual_review','in_review'));
  UPDATE gridex_e66_intake.work SET phase='qualification',lease_actor=p_actor,lease_token=p_lease,lease_until=clock_timestamp()+interval '60 seconds'
    WHERE source_id=p_source AND phase='mixed_qualified' AND w.lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
  RETURN p_source;
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.point_delivery_stored_v1(
  p_company uuid,p_environment text,p_source uuid,p_ide text,p_hash text,p_contract_hash text
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
   SELECT FROM gridex_e66_intake.work w
   JOIN gridex_e66_intake.point_deliveries d ON (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256)
   JOIN gridex_e66_intake.mixed_accepted_transactions a ON a.source_id=d.source_id
   JOIN gridex_e66_metering_stage.mixed_normalization_receipts n
     ON (n.source_id,n.transaction_id,n.contract_hash)=(a.source_id,a.transaction_id,a.contract_hash)
   JOIN gridex_utilts_binding.contracts c
     ON (c.source_message_id,c.company_id,c.environment,c.transaction_id,c.series_id,c.contract_hash)
       =(a.source_id,w.company_id,w.environment,a.transaction_id,a.series_id,a.contract_hash)
   WHERE (w.company_id,w.environment,w.source_id,w.payload_sha256,a.transaction_id,a.contract_hash)
     =(p_company,p_environment,p_source,p_hash,p_ide,p_contract_hash)
     AND ((d.completed_at IS NOT NULL AND d.normalized_at IS NOT NULL AND w.phase='points_complete') OR
       (d.completed_at IS NULL AND w.phase='qualification' AND w.lease_token IS NOT NULL AND w.lease_until>statement_timestamp()))
     AND c.contract#>>'{billing,capability}'='skip' AND (c.contract#>>'{metering,sourceRequestId}' IS NULL
       OR c.contract#>>'{metering,sourceRequestId}'=gridex_e66_intake.point_request_v1(a.source_id)::text)
     AND jsonb_array_length(c.contract->'observations')=jsonb_array_length(n.ordered_effects)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(n.ordered_effects) WITH ORDINALITY AS e(item,ord)
       WHERE NOT EXISTS(SELECT FROM gridex_e66_intake.point_replaced_hours x
           WHERE (x.source_id,x.transaction_id,x.ordinal,x.contract_hash)=(a.source_id,a.transaction_id,ord::int-1,a.contract_hash))
         AND gridex_e66_metering_stage.current_mixed_application_v1(p_company,p_environment,p_source,
           p_ide,ord::int-1,(item->>'meteringId')::uuid,c.contract) IS DISTINCT FROM (item->>'normalizedId')::uuid
         -- The finished delivery proved every hour. A later file may since
         -- have replaced a value before the reply was sent.
         AND NOT (d.completed_at IS NOT NULL AND EXISTS(
           SELECT FROM gridex_utilts_binding.metering_application_receipts r
           JOIN public.metering_values m ON (m.company_id,m.id)=(r.company_id,r.value_id)
           WHERE (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal,r.value_id)
               =(p_company,p_environment,p_source,p_ide,ord::int-1,(item->>'meteringId')::uuid)
             AND r.contract_hash=sha256(convert_to(c.contract::text,'UTF8'))
             AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(m)
             AND NOT m.is_current AND m.revision_status='replaced' AND m.replaced_by_value_id IS NOT NULL)))
 )
$$;

CREATE OR REPLACE FUNCTION public.gridex_finish_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  m public.ediel_messages;
  ack public.ediel_messages;
  a public.ediel_ack_transaction_results;
  ide text;
  requested boolean;
  held boolean:=false;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  SELECT EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
    WHERE t->>'tag'='BGM' AND t#>>'{elements,4,0}'='AB') INTO requested;
  FOR ide IN SELECT jsonb_array_elements_text(gridex_ack_authority.wire_v1(m.raw_payload)->'ide') LOOP
    SELECT * INTO STRICT a FROM public.ediel_ack_transaction_results
      WHERE (company_id,environment,source_message_id,source_transaction_id)=(p_company,p_environment,p_source,ide)
      FOR SHARE;
    IF a.disposition='accepted' AND a.response_message_id IS NULL AND EXISTS(
        SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,ide) AND h.resolved_at IS NULL)
    THEN held:=true; CONTINUE; END IF;
    IF a.disposition='accepted' AND NOT requested AND a.response_message_id IS NULL THEN CONTINUE; END IF;
    SELECT * INTO STRICT ack FROM public.ediel_messages
      WHERE (company_id,environment,related_message_id,id,direction)=(p_company,p_environment,p_source,a.response_message_id,'outbound')
      FOR SHARE;
    IF a.finalized_at IS NULL OR a.final_response_type IS DISTINCT FROM a.planned_response_type
      OR ack.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(ack.raw_payload,'UTF8')),'hex')
    THEN RAISE EXCEPTION 'e66_point_delivery_response_required'; END IF;
    IF a.disposition='accepted' THEN
      PERFORM gridex_utilts_binding.require_positive_storage_authority_v1(p_company,p_environment,p_source,ide,ack.id,ack.raw_payload);
    ELSIF (a.disposition,a.final_response_type,ack.message_family,ack.ack_outcome)
          IS DISTINCT FROM ('processability_rejected'::text,'utilts_err'::text,'UTILTS_ERR'::text,'negative'::text)
      OR a.persisted_series_id IS NOT NULL
      OR gridex_ack_authority.wire_v1(ack.raw_payload)#>'{refs,TN}' IS DISTINCT FROM jsonb_build_array(ide)
      OR (SELECT jsonb_agg(t#>>'{elements,3,0}') FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(ack.raw_payload)) t
          WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01') IS DISTINCT FROM '["E10"]'::jsonb
    THEN RAISE EXCEPTION 'e66_point_delivery_e10_reply_required'; END IF;
  END LOOP;
  -- Also when an unrequested IDE is set aside: it says nothing about the request.
  PERFORM gridex_e66_intake.sync_point_request_v1(w,p_actor);
  IF held THEN
    UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,
        ready_at=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
          WHERE h.source_id=p_source AND h.resolved_at IS NULL AND h.reason='e66_newer_file_pending')
          THEN interval '5 minutes' ELSE interval '1 hour' END
      WHERE source_id=p_source;
    RETURN NULL;
  END IF;
  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256)
      AND d.normalized_at IS NOT NULL AND d.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;
  UPDATE gridex_e66_intake.work SET phase='points_complete',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  RETURN p_source;
END $$;

-- The private owners accept the one request that the source is bound to. For a
-- source without such a basis every check is the same as before.
DO $patch$
DECLARE
  item record;
  def text;
  body text;
  pair integer;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_e66_intake.commit_mixed_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)','b6f3d5f8813aca9a6c8b61e049a6d16d',ARRAY[
      ['source.grid_owner_data_request_id IS NOT NULL',
       'source.grid_owner_data_request_id IS DISTINCT FROM gridex_e66_intake.point_request_v1(p_source)'],
      ['item#>>''{consumptionContract,metering,sourceRequestId}'' IS NOT NULL',
       'coalesce(item#>>''{consumptionContract,metering,sourceRequestId}''<>gridex_e66_intake.point_request_v1(p_source)::text,item#>>''{consumptionContract,metering,sourceRequestId}'' IS NOT NULL)'],
      ['item#>>''{consumptionContract,billing,sourceRequestId}'' IS NOT NULL',
       'coalesce(item#>>''{consumptionContract,billing,sourceRequestId}''<>gridex_e66_intake.point_request_v1(p_source)::text,item#>>''{consumptionContract,billing,sourceRequestId}'' IS NOT NULL)']]),
    ('gridex_e66_metering_stage.consume_mixed_chunk_v1(uuid,text,uuid,uuid,uuid,text,integer,integer)','b64b9a958c11132ce59c389d6b39856c',ARRAY[
      ['m.grid_owner_data_request_id IS NULL',
       'm.grid_owner_data_request_id IS NOT DISTINCT FROM gridex_e66_intake.point_request_v1(p_source)'],
      ['c.contract#>>''{metering,sourceRequestId}'' IS NULL',
       'coalesce(c.contract#>>''{metering,sourceRequestId}''=gridex_e66_intake.point_request_v1(p_source)::text,c.contract#>>''{metering,sourceRequestId}'' IS NULL)'],
      ['c.contract#>>''{billing,sourceRequestId}'' IS NULL',
       'coalesce(c.contract#>>''{billing,sourceRequestId}''=gridex_e66_intake.point_request_v1(p_source)::text,c.contract#>>''{billing,sourceRequestId}'' IS NULL)']]),
    ('gridex_e66_metering_stage.seal_mixed_normalization_v1(uuid,text,uuid,uuid,uuid,text)','d464eadfe1634508816d8b1a64693ccc',ARRAY[
      ['m.grid_owner_data_request_id IS NULL',
       'm.grid_owner_data_request_id IS NOT DISTINCT FROM gridex_e66_intake.point_request_v1(p_source)'],
      ['c.contract#>>''{metering,sourceRequestId}'' IS NULL',
       'coalesce(c.contract#>>''{metering,sourceRequestId}''=gridex_e66_intake.point_request_v1(p_source)::text,c.contract#>>''{metering,sourceRequestId}'' IS NULL)'],
      ['c.contract#>>''{billing,sourceRequestId}'' IS NULL',
       'coalesce(c.contract#>>''{billing,sourceRequestId}''=gridex_e66_intake.point_request_v1(p_source)::text,c.contract#>>''{billing,sourceRequestId}'' IS NULL)']]),
    ('public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)','ccfe273cce7754184a88a20afa230014',ARRAY[
      ['IF gridex_e66_intake.request_upgrade_state_v1(p_source_message_id) NOT IN (''outside'',''matched_basis'',''unmatched'')',
       'IF NOT gridex_e66_intake.point_request_stored_v1(p_source_message_id,p_request_id)
    AND gridex_e66_intake.request_upgrade_state_v1(p_source_message_id) NOT IN (''outside'',''matched_basis'',''unmatched'')']])
  ) AS patches(target,predecessor,pairs) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF md5(body)<>item.predecessor THEN RAISE EXCEPTION 'e66_point_request_predecessor_changed: % %',item.target,md5(body); END IF;
    FOR pair IN 1..array_length(item.pairs,1) LOOP
      IF array_length(string_to_array(body,item.pairs[pair][1]),1)<>2
      THEN RAISE EXCEPTION 'e66_point_request_anchor_changed: % %',item.target,pair; END IF;
      def:=replace(def,item.pairs[pair][1],item.pairs[pair][2]);
    END LOOP;
    EXECUTE def;
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
