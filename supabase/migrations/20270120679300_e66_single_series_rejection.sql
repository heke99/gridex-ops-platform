-- SIM-04. A file with ONE series was only answered for four kinds of errors.
-- Every other rejection (E87, E51, E50, E55, a guide error or a header error)
-- got CONTRL and then stopped for good, while the same error in a file with
-- several series was answered. The single series now has the same proof as a
-- series of a larger file: the codes are compared with the recorded decision
-- before anything is saved, and with the reply before the file is finished.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE gridex_e66_intake.registration_rejections
  ADD COLUMN rejection jsonb,
  DROP CONSTRAINT e66_rejection_reason_supported,
  ADD CONSTRAINT e66_rejection_reason_supported CHECK (rejection_reason IN (
    'UTILTS_E66_REGISTRATION_DATE_INVALID','UTILTS_TIMEZONE_INVALID',
    'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','UTILTS_E66_UNKNOWN_METERING_POINT',
    'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE',
    'UTILTS_DGI_OBJECT_NOT_ASSIGNED','UTILTS_DGI_PRODUCT_NOT_ASSIGNED','UTILTS_DGI_PERIOD_NOT_ASSIGNED',
    'UTILTS_E66_SERIES_REJECTED')),
  ADD CONSTRAINT e66_series_rejection_shape CHECK ((rejection_reason='UTILTS_E66_SERIES_REJECTED')=(rejection IS NOT NULL));

-- The reply says exactly what was decided for the series, or for the whole file.
CREATE FUNCTION gridex_e66_intake.series_rejection_answered_v1(
  r jsonb,p_transaction text,a public.ediel_ack_transaction_results,ack public.ediel_messages) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(ack.ack_outcome='negative' AND CASE
    WHEN r ? 'codes' THEN
      (a.disposition,a.final_response_type,ack.message_family)=('processability_rejected','utilts_err','UTILTS_ERR')
      AND wire#>'{refs,TN}'=jsonb_build_array(p_transaction) AND sent @> (r->'codes') AND (r->'codes') @> sent
    ELSE (a.disposition,a.final_response_type,ack.message_family)=('guide_rejected','negative_aperak','APERAK')
      AND CASE r->>'scope' WHEN 'message' THEN NOT coalesce(wire->'refs','{}') ? 'ACW'
        ELSE (SELECT bool_and(x=p_transaction) FROM jsonb_array_elements_text(wire#>'{refs,ACW}') x) END
      AND (SELECT jsonb_agg(DISTINCT e->>'ercCode' ORDER BY e->>'ercCode') FROM jsonb_array_elements(r->'applicationErrors') e)
        =(SELECT jsonb_agg(DISTINCT x ORDER BY x) FROM jsonb_array_elements_text(wire->'erc') x) END,false)
  FROM (SELECT gridex_ack_authority.wire_v1(ack.raw_payload) wire,
    (SELECT jsonb_agg(t#>>'{elements,3,0}') FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(ack.raw_payload)) t
      WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01') sent) answer
$$;

CREATE FUNCTION public.gridex_commit_e66_series_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_transactions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved gridex_e66_intake.registration_rejections;
  tx jsonb;
  answer jsonb;
  digest text;
  raw text;
  reason constant text:='UTILTS_E66_SERIES_REJECTED';
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<>1 THEN
    RAISE EXCEPTION 'e66_series_rejection_command_required' USING ERRCODE='22023';
  END IF;
  tx:=p_transactions->0;
  IF nullif(tx->>'transactionId','') IS NULL
    OR tx#>'{consumptionContract,observations}' IS DISTINCT FROM '[]'::jsonb
    OR tx#>>'{consumptionContract,metering,capability}' IS DISTINCT FROM 'skip'
    OR tx#>>'{consumptionContract,billing,capability}' IS DISTINCT FROM 'skip'
  THEN RAISE EXCEPTION 'e66_series_rejection_command_required' USING ERRCODE='22023'; END IF;
  digest:=encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex');
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections WHERE source_id=p_source;
  IF FOUND THEN
    IF (saved.company_id,saved.environment,saved.mailbox_id,saved.reception_id,saved.payload_sha256,saved.command_sha256,saved.transaction_id,saved.rejection_reason)
      IS DISTINCT FROM (w.company_id,w.environment,w.mailbox_id,w.reception_id,w.payload_sha256,digest,tx->>'transactionId',reason)
      OR saved.completed_at IS NOT NULL THEN RAISE EXCEPTION 'e66_series_rejection_replay_changed' USING ERRCODE='55000'; END IF;
  ELSIF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally' THEN
    RAISE EXCEPTION 'e66_series_rejection_conflicting_authority' USING ERRCODE='55000';
  END IF;
  SELECT raw_payload INTO STRICT raw FROM public.ediel_messages WHERE id=w.source_id;
  IF gridex_ack_authority.wire_v1(raw)->'ide' IS DISTINCT FROM jsonb_build_array(tx->>'transactionId') THEN
    RAISE EXCEPTION 'e66_series_rejection_original_required' USING ERRCODE='55000';
  END IF;
  PERFORM gridex_e66_intake.require_point_rejection_v1(p_company,p_source,tx,p_transactions);
  -- The storage owner gets the same command as before. The reply errors are saved here.
  answer:=gridex_e66_intake.persist_owned_utilts_v1(p_company,p_environment,p_source,'E66',raw,jsonb_build_array(tx-'rejection'),p_actor);
  IF NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a
    WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(w.company_id,w.environment,w.source_id,tx->>'transactionId')
      AND (a.disposition,a.planned_response_type)=(tx->>'disposition',tx->>'responseType') AND a.persisted_series_id IS NULL
      AND (a.final_response_type IS NULL OR a.final_response_type=a.planned_response_type))
  THEN RAISE EXCEPTION 'e66_series_rejection_proof_required' USING ERRCODE='55000'; END IF;
  INSERT INTO gridex_e66_intake.registration_rejections
    (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256,command_sha256,transaction_id,rejection_reason,rejection)
  VALUES(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256,digest,tx->>'transactionId',reason,tx->'rejection')
  ON CONFLICT(source_id) DO NOTHING;
  RETURN answer;
END $$;

CREATE FUNCTION public.gridex_finish_e66_series_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved gridex_e66_intake.registration_rejections;
  outcome public.ediel_ack_transaction_results;
  ack public.ediel_messages;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections
  WHERE (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256)
    =(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256)
    AND rejection_reason='UTILTS_E66_SERIES_REJECTED' AND completed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_series_rejection_proof_required' USING ERRCODE='55000'; END IF;
  SELECT * INTO outcome FROM public.ediel_ack_transaction_results a
  WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(saved.company_id,saved.environment,saved.source_id,saved.transaction_id)
    AND a.planned_response_type=a.final_response_type AND a.finalized_at IS NOT NULL AND a.persisted_series_id IS NULL
  FOR SHARE;
  SELECT * INTO ack FROM public.ediel_messages m
  WHERE (m.company_id,m.environment,m.id)=(saved.company_id,saved.environment,outcome.response_message_id)
    AND (m.direction,m.message_standard,m.related_message_id)=('outbound','edifact',saved.source_id)
    AND m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  FOR SHARE;
  IF ack.id IS NULL OR NOT gridex_e66_intake.series_rejection_answered_v1(saved.rejection,saved.transaction_id,outcome,ack)
  THEN RAISE EXCEPTION 'e66_series_rejection_ack_required' USING ERRCODE='55000'; END IF;
  UPDATE gridex_e66_intake.registration_rejections SET response_message_id=ack.id,
    response_sha256=ack.immutable_payload_hash,completed_at=clock_timestamp() WHERE source_id=saved.source_id;
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
  VALUES(w.company_id,w.source_id,'validated','warning','Mätvärdena avvisades. Nätägaren har fått svar och inget har sparats.',
    jsonb_build_object('reason',saved.rejection_reason,'rejection',saved.rejection,'responseMessageId',ack.id),p_actor);
  UPDATE gridex_e66_intake.work SET phase='registration_rejected',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=w.source_id;
  RETURN ack.id;
END $$;

-- An interrupted reply continues from the saved decision, as for the other rejections.
DO $patch$
DECLARE
  body text:=pg_get_functiondef('gridex_e66_intake.request_upgrade_state_v1(uuid)'::regprocedure);
  before constant text:=$q$           ('UTILTS_E66_UNKNOWN_METERING_POINT','processability_rejected','utilts_err'))$q$;
BEGIN
  IF length(body)-length(replace(body,before,''))<>length(before) THEN RAISE EXCEPTION 'e66_upgrade_state_changed'; END IF;
  EXECUTE replace(body,before,$q$           ('UTILTS_E66_UNKNOWN_METERING_POINT','processability_rejected','utilts_err')
         OR (pending.rejection_reason,a.disposition,a.planned_response_type)=
           ('UTILTS_E66_SERIES_REJECTED','processability_rejected','utilts_err'))$q$);
END $patch$;

REVOKE ALL ON FUNCTION gridex_e66_intake.series_rejection_answered_v1(jsonb,text,public.ediel_ack_transaction_results,public.ediel_messages)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_commit_e66_series_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_series_rejection_v1(uuid,text,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_series_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_series_rejection_v1(uuid,text,uuid,uuid,uuid,uuid) TO service_role;

-- Only functions that read the keys are changed. The ledger is rebuilt as the guard for the keys requires.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
