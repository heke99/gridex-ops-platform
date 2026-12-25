-- 21.1. F-E10. Keep the existing single-IDE processability decision
-- through both steps of the worker. There is no metering or billing result.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

ALTER TABLE gridex_e66_intake.registration_rejections
  DROP CONSTRAINT e66_rejection_reason_supported,
  ADD CONSTRAINT e66_rejection_reason_supported CHECK (rejection_reason IN (
    'UTILTS_E66_REGISTRATION_DATE_INVALID','UTILTS_TIMEZONE_INVALID',
    'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','UTILTS_E66_UNKNOWN_METERING_POINT'));

-- An unresolved point belongs to its recipient. A pending switch can explain
-- the absence of a local identifier but cannot supply a customer for billing.
CREATE FUNCTION gridex_e66_intake.record_point_review_v1(w gridex_e66_intake.work, point text, unknown_point boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  link uuid;
  evidence jsonb;
  existing uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('e66-point:'||w.company_id::text||':'||w.environment||':'||point,0));
  SELECT CASE WHEN count(*)=1 THEN (array_agg(sw.id))[1] END INTO link
  FROM public.supplier_switch_requests sw
  JOIN public.ediel_messages sent ON sent.company_id=sw.company_id AND sent.id=sw.outbound_z03_message_id
    AND sent.environment=w.environment AND sent.direction='outbound' AND sent.message_code='Z03'
  LEFT JOIN gridex_received_sources.switch_originals o ON o.company_id=sw.company_id AND o.switch_id=sw.id AND o.message_id=sent.id
  LEFT JOIN public.customer_sites s ON (s.company_id,s.id,s.customer_id)=(sw.company_id,sw.site_id,sw.customer_id)
  WHERE sw.company_id=w.company_id AND sw.inbound_z04_message_id IS NULL
    AND sw.request_type IN ('switch','move_in')
    AND sw.status IN ('draft','queued','submitted','accepted','cancellation_requested','cancellation_sent','manual_followup_required','prepared')
    AND CASE WHEN o.message_id IS NOT NULL THEN
        public.gridex_normalize_metering_point_id(o.original_object->>'point')=public.gridex_normalize_metering_point_id(point)
      ELSE s.normalized_facility_id=public.gridex_normalize_facility_id(point) END;
  evidence:=jsonb_strip_nulls(jsonb_build_object('reason',CASE WHEN unknown_point THEN 'UTILTS_E66_UNKNOWN_METERING_POINT'
    ELSE 'metering_point_not_matched_within_tenant' END,'externalMeteringPointId',point,'switchRequestId',link));
  SELECT id INTO existing FROM public.ediel_unresolved_items
    WHERE company_id=w.company_id AND environment=w.environment AND issue_type='business_match_or_authorization'
      AND extracted_identifiers->>'externalMeteringPointId'=point
      AND extracted_identifiers->>'reason' IN ('UTILTS_E66_UNKNOWN_METERING_POINT','metering_point_not_matched_within_tenant')
      AND status IN ('open','manual_review','in_review')
    ORDER BY created_at,id LIMIT 1 FOR UPDATE;
  IF existing IS NOT NULL THEN
    UPDATE public.ediel_unresolved_items SET extracted_identifiers=evidence,updated_at=clock_timestamp()
      WHERE company_id=w.company_id AND environment=w.environment AND id=existing AND extracted_identifiers IS DISTINCT FROM evidence;
  ELSE
    INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
      VALUES(w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
        'Kontrollera anläggningen i E66 och eventuell pågående inflyttning eller byte.',evidence,'open');
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.record_point_review_v1(gridex_e66_intake.work,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

-- The ordinary lookup can return no unique result. Re-read the identifiers
-- on the received message before choosing between review and a possible E10.
CREATE FUNCTION public.gridex_review_e66_points_v1(p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,
  p_actor uuid,p_lease uuid,p_missing text[],p_read_errors text[],p_hold_mixed boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  w gridex_e66_intake.work;
  tokens jsonb;
  point text;
  must_wait boolean:=false;
  absent boolean;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT gridex_utilts_binding.wire_tokens_v1(m.raw_payload) INTO STRICT tokens
    FROM public.ediel_messages m WHERE m.company_id=w.company_id AND m.id=w.source_id;
  IF cardinality(p_missing) IS NULL OR cardinality(p_missing)=0 OR p_read_errors IS NULL
    OR NOT p_read_errors <@ p_missing OR p_hold_mixed IS NULL
  THEN RAISE EXCEPTION 'e66_point_scope_required'; END IF;
  must_wait:=p_hold_mixed AND (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='IDE')>1;
  FOR point IN SELECT DISTINCT id FROM unnest(p_missing) id ORDER BY id LOOP
    IF point IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t
        WHERE t->>'tag'='LOC' AND t#>>'{elements,1,0}'='172' AND t#>>'{elements,2,0}'=point)
    THEN RAISE EXCEPTION 'e66_point_scope_required'; END IF;
    absent:=false;
    IF NOT point=ANY(p_read_errors) AND point ~ '^[0-9]{18}$' THEN
      SELECT NOT EXISTS(SELECT FROM public.metering_points m WHERE m.company_id=w.company_id AND
        (point IN (m.meter_point_id,m.metering_point_id,m.ediel_reference,m.ediel_metering_point_id,m.site_facility_id)
          OR m.normalized_metering_point_id=public.gridex_normalize_metering_point_id(point))) INTO absent;
    END IF;
    IF NOT absent THEN must_wait:=true; END IF;
    PERFORM gridex_e66_intake.record_point_review_v1(w,point,absent);
  END LOOP;
  IF must_wait THEN
    UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp()+interval '1 hour',lease_actor=NULL,lease_token=NULL,lease_until=NULL
      WHERE (company_id,environment,mailbox_id,source_id,lease_actor,lease_token)=(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  END IF;
  RETURN must_wait;
END $$;
REVOKE ALL ON FUNCTION public.gridex_review_e66_points_v1(uuid,text,uuid,uuid,uuid,uuid,text[],text[],boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_review_e66_points_v1(uuid,text,uuid,uuid,uuid,uuid,text[],text[],boolean) TO service_role;

CREATE FUNCTION gridex_e66_intake.require_e10_original_v1(p_company uuid,p_source uuid,p_raw text,p_transaction text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $proof$
DECLARE
  tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(p_raw);
  wire jsonb:=gridex_ack_authority.wire_v1(p_raw);
  guide jsonb:=gridex_ediel_source_rules.require_v1(p_company,p_source);
  point text;
  ide integer;
  boundary integer;
BEGIN
  IF NOT EXISTS(SELECT FROM public.ediel_rule_packs p WHERE p.id=(guide->>'rulePackId')::uuid
      AND p.family='UTILTS' AND p.guide_version='25-A-5')
    OR wire->>'family' IS DISTINCT FROM 'UTILTS' OR wire->>'code' IS DISTINCT FROM 'E66'
    OR wire->'ide' IS DISTINCT FROM jsonb_build_array(p_transaction)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='MKS' AND t#>>'{elements,2,0}' IN ('E02','E03'))
  THEN RAISE EXCEPTION 'e66_e10_original_required' USING ERRCODE='55000'; END IF;
  SELECT (t->>'index')::int INTO STRICT ide FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='IDE';
  SELECT min((t->>'index')::int) INTO boundary FROM jsonb_array_elements(tokens) t
    WHERE t->>'tag' IN ('SEQ','UNT') AND (t->>'index')::int>ide;
  SELECT t#>>'{elements,2,0}' INTO STRICT point FROM jsonb_array_elements(tokens) t
    WHERE t->>'tag'='LOC' AND t#>>'{elements,1,0}'='172'
      AND (t->>'index')::int>ide AND (t->>'index')::int<boundary;
  -- Ambiguous identities, a new assignment, and a linked original cannot
  -- be used as evidence that the point is absent from the recipient.
  IF point IS NULL OR point !~ '^[0-9]{18}$' OR EXISTS(
      SELECT FROM public.metering_points m WHERE m.company_id=p_company
        AND (point IN (m.meter_point_id,m.metering_point_id,m.ediel_reference,m.ediel_metering_point_id,m.site_facility_id)
          OR m.normalized_metering_point_id=public.gridex_normalize_metering_point_id(point)))
    OR EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company AND m.id=p_source
        AND (m.metering_point_id IS NOT NULL OR m.grid_owner_data_request_id IS NOT NULL))
  THEN RAISE EXCEPTION 'e66_e10_unknown_point_required' USING ERRCODE='55000'; END IF;
END
$proof$;
REVOKE ALL ON FUNCTION gridex_e66_intake.require_e10_original_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- The two processability cases share all lease, hash, transaction, receipt
-- and final ERR checks. Leave the established E50 commands unchanged.
CREATE FUNCTION public.gridex_commit_e66_e10_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_transactions jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $commit$
DECLARE w gridex_e66_intake.work; saved gridex_e66_intake.registration_rejections; tx jsonb; answer jsonb; digest text; raw text;
DECLARE reason constant text:='UTILTS_E66_UNKNOWN_METERING_POINT';
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<>1 THEN
    RAISE EXCEPTION 'e66_e10_command_required' USING ERRCODE='22023';
  END IF;
  tx:=p_transactions->0;
  IF nullif(tx->>'transactionId','') IS NULL OR tx->>'disposition' IS DISTINCT FROM 'processability_rejected'
    OR tx->>'responseType' IS DISTINCT FROM 'utilts_err' OR tx->'issueCodes' IS DISTINCT FROM jsonb_build_array(reason)
    OR tx#>'{consumptionContract,observations}' IS DISTINCT FROM '[]'::jsonb
    OR tx#>>'{consumptionContract,metering,capability}' IS DISTINCT FROM 'skip'
    OR tx#>>'{consumptionContract,billing,capability}' IS DISTINCT FROM 'skip'
  THEN RAISE EXCEPTION 'e66_e10_command_required' USING ERRCODE='22023'; END IF;
  digest:=encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex');
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections WHERE source_id=p_source;
  IF FOUND THEN
    IF (saved.company_id,saved.environment,saved.mailbox_id,saved.reception_id,saved.payload_sha256,saved.command_sha256,saved.transaction_id,saved.rejection_reason)
      IS DISTINCT FROM (w.company_id,w.environment,w.mailbox_id,w.reception_id,w.payload_sha256,digest,tx->>'transactionId',reason)
      OR saved.completed_at IS NOT NULL THEN RAISE EXCEPTION 'e66_e10_replay_changed' USING ERRCODE='55000'; END IF;
  ELSIF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally' THEN
    RAISE EXCEPTION 'e66_e10_conflicting_authority' USING ERRCODE='55000';
  END IF;
  SELECT raw_payload INTO STRICT raw FROM public.ediel_messages WHERE id=w.source_id;
  PERFORM gridex_e66_intake.require_e10_original_v1(w.company_id,w.source_id,raw,tx->>'transactionId');
  answer:=gridex_e66_intake.persist_owned_utilts_v1(p_company,p_environment,p_source,'E66',raw,p_transactions,p_actor);
  IF NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a
    WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(w.company_id,w.environment,w.source_id,tx->>'transactionId')
      AND a.disposition='processability_rejected' AND a.planned_response_type='utilts_err' AND a.persisted_series_id IS NULL
      AND (a.final_response_type IS NULL OR a.final_response_type='utilts_err'))
  THEN RAISE EXCEPTION 'e66_e10_proof_required' USING ERRCODE='55000'; END IF;
  INSERT INTO gridex_e66_intake.registration_rejections
    (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256,command_sha256,transaction_id,rejection_reason)
  VALUES(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256,digest,tx->>'transactionId',reason)
  ON CONFLICT(source_id) DO NOTHING;
  RETURN answer;
END
$commit$;

CREATE FUNCTION public.gridex_finish_e66_e10_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $finish$
DECLARE w gridex_e66_intake.work; saved gridex_e66_intake.registration_rejections; ack public.ediel_messages; tokens jsonb;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections
  WHERE (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256)
    =(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256)
    AND rejection_reason='UTILTS_E66_UNKNOWN_METERING_POINT' AND completed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_e10_proof_required' USING ERRCODE='55000'; END IF;
  SELECT m.* INTO ack FROM public.ediel_ack_transaction_results a JOIN public.ediel_messages m
    ON (m.company_id,m.environment,m.id)=(a.company_id,a.environment,a.response_message_id)
  WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(saved.company_id,saved.environment,saved.source_id,saved.transaction_id)
    AND a.disposition='processability_rejected' AND a.planned_response_type='utilts_err' AND a.final_response_type='utilts_err'
    AND a.finalized_at IS NOT NULL AND a.persisted_series_id IS NULL
    AND (m.direction,m.message_standard,m.message_family,m.related_message_id)=('outbound','edifact','UTILTS_ERR',saved.source_id)
    AND m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  FOR SHARE OF a,m;
  tokens:=gridex_utilts_binding.wire_tokens_v1(ack.raw_payload);
  IF ack.id IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}'='ERR')
    OR (SELECT jsonb_agg(jsonb_build_array(t#>'{elements,1}',t#>'{elements,2}',t#>'{elements,3}'))
      FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01')
      IS DISTINCT FROM '[[["E01","","260"],["41"],["E10","","260"]]]'::jsonb
    OR (SELECT jsonb_agg(t#>>'{elements,1,1}') FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='TN') IS DISTINCT FROM jsonb_build_array(saved.transaction_id)
  THEN RAISE EXCEPTION 'e66_e10_canonical_err_required' USING ERRCODE='55000'; END IF;
  UPDATE gridex_e66_intake.registration_rejections SET response_message_id=ack.id,
    response_sha256=ack.immutable_payload_hash,completed_at=clock_timestamp() WHERE source_id=saved.source_id;
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
  VALUES(w.company_id,w.source_id,'validated','warning','Anläggningen i E66 kunde inte identifieras i mottagande bolag.',
    jsonb_build_object('reason',saved.rejection_reason,'responseMessageId',ack.id),p_actor);
  UPDATE gridex_e66_intake.work SET phase='registration_rejected',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=w.source_id;
  RETURN ack.id;
END
$finish$;

REVOKE ALL ON FUNCTION public.gridex_commit_e66_e10_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_e10_rejection_v1(uuid,text,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_e10_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_e10_rejection_v1(uuid,text,uuid,uuid,uuid,uuid) TO service_role;
-- A crash can happen between the durable decision and the receipt of the ERR.
-- Resume only the matching pending lease with no persisted series.
-- Keep this replacement static. The other functions in this migration only
-- call the wire parser and do not change the namespace ledger's keys.
DO $resume$
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='gridex_e66_intake.request_upgrade_state_v1(uuid)'::regprocedure)
      IS DISTINCT FROM 'd399004a333850076a103d0acda12a4cbc5e8b1ff4c4292e5471718c8b724a79' THEN
    RAISE EXCEPTION 'e66_e10_resume_predecessor_changed' USING ERRCODE='55000';
  END IF;
END
$resume$;
CREATE OR REPLACE FUNCTION gridex_e66_intake.request_upgrade_state_v1(p_source uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 w gridex_e66_intake.work%rowtype;
 m public.ediel_messages%rowtype;
 q gridex_e66_intake.qualified%rowtype;
 r gridex_utilts_binding.receipts%rowtype;
 c gridex_utilts_binding.contracts%rowtype;
 b gridex_e66_intake.matched_request_basis%rowtype;
 bound_request text;
BEGIN
 SELECT * INTO w FROM gridex_e66_intake.work x WHERE x.source_id=p_source;
 IF NOT FOUND THEN RETURN 'outside'; END IF;
 SELECT * INTO m FROM public.ediel_messages x
  WHERE x.id=p_source AND x.company_id=w.company_id AND x.environment=w.environment
   AND x.direction='inbound' AND x.message_family='UTILTS' AND x.message_code='E66';
 IF NOT FOUND OR m.raw_payload IS NULL OR
  w.payload_sha256 IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') OR NOT EXISTS (
   SELECT FROM gridex_ediel_inbound_receptions.receptions rr
    WHERE rr.id=w.reception_id AND rr.source_message_id=w.source_id AND rr.company_id=w.company_id
     AND rr.environment=w.environment AND rr.inbound_email_message_id=w.mail_id
     AND m.inbound_email_message_id=w.mail_id AND rr.classification='first_reception'
     AND rr.canonical_payload_hash=w.payload_sha256 AND rr.received_payload_hash=w.payload_sha256
  ) THEN RETURN 'hold_source_unverified'; END IF;
 SELECT * INTO q FROM gridex_e66_intake.qualified x WHERE x.source_id=p_source;
 SELECT * INTO r FROM gridex_utilts_binding.receipts x WHERE x.source_message_id=p_source;
 IF w.phase='qualification' THEN
   IF EXISTS(
     SELECT FROM gridex_e66_intake.registration_rejections pending
     JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
       =(pending.company_id,pending.environment,pending.source_id,pending.transaction_id)
     WHERE (pending.source_id,pending.reception_id,pending.company_id,pending.environment,pending.mailbox_id,pending.payload_sha256)
         =(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256)
       AND pending.completed_at IS NULL
       AND a.persisted_series_id IS NULL AND ((a.disposition,a.planned_response_type)=('guide_rejected','negative_aperak')
         OR (pending.rejection_reason,a.disposition,a.planned_response_type)=
           ('UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','processability_rejected','utilts_err')
         OR (pending.rejection_reason,a.disposition,a.planned_response_type)=
           ('UTILTS_E66_UNKNOWN_METERING_POINT','processability_rejected','utilts_err'))
   ) THEN RETURN 'qualify_normally'; END IF;
  IF q.source_id IS NULL AND r.source_message_id IS NULL AND NOT EXISTS (
    SELECT FROM gridex_e66_metering_stage.jobs j WHERE j.source_id=p_source
   ) AND NOT EXISTS (
    SELECT FROM gridex_e66_intake.completions d WHERE d.source_id=p_source
   ) AND NOT EXISTS (
    SELECT FROM public.ediel_ack_transaction_results a WHERE a.source_message_id=p_source
   ) AND NOT EXISTS (
    SELECT FROM gridex_e66_request_retry.commands x WHERE x.source_id=p_source
   ) THEN RETURN 'qualify_normally'; END IF;
  RETURN 'hold_preexisting_qualification_effect';
 END IF;
 IF w.phase NOT IN ('normalization','readiness','complete') OR q.source_id IS NULL
  OR (r.company_id,r.environment,r.raw_hash,r.membership) IS DISTINCT FROM
     (w.company_id,w.environment,w.payload_sha256,jsonb_build_array(q.transaction_id))
 THEN RETURN 'hold_qualification_unverified'; END IF;
 SELECT * INTO c FROM gridex_utilts_binding.contracts x
  WHERE x.source_message_id=p_source AND x.company_id=w.company_id AND x.environment=w.environment
    AND x.transaction_id=q.transaction_id AND x.contract_hash=q.contract_hash AND x.series_id=q.series_id;
 IF NOT FOUND OR c.contract_hash IS DISTINCT FROM encode(sha256(convert_to(c.contract::text,'UTF8')),'hex')
 THEN RETURN 'hold_qualification_unverified'; END IF;
 bound_request:=c.contract#>>'{metering,sourceRequestId}';
 IF bound_request IS DISTINCT FROM m.grid_owner_data_request_id::text
 THEN RETURN 'hold_request_scope_changed'; END IF;
 SELECT * INTO b FROM gridex_e66_intake.matched_request_basis x WHERE x.source_id=p_source;
 IF NOT FOUND THEN
   IF bound_request IS NULL AND c.contract#>>'{billing,sourceRequestId}' IS NULL THEN RETURN 'unmatched'; END IF;
   RETURN 'hold_missing_reply_basis';
 END IF;
 IF bound_request IS NULL OR (b.company_id,b.environment,b.source_sha256,b.transaction_id,b.contract_hash,b.request_id::text)
  IS DISTINCT FROM (w.company_id,w.environment,w.payload_sha256,q.transaction_id,q.contract_hash,bound_request)
 THEN RETURN 'hold_request_scope_changed'; END IF;
 IF (w.phase='complete') IS DISTINCT FROM (b.response_base IS NULL)
 THEN RETURN 'hold_qualification_unverified'; END IF;
 RETURN 'matched_basis';
END $function$;
COMMIT;
