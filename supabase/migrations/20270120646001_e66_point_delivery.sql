-- 24.6. A periodic E66 with known deliveries and unknown objects. The worker
-- holds the source lease through reply creation. A crash resumes from the
-- immutable native transaction receipts, never from a reconstructed message.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_e66_intake.point_deliveries (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.mixed_qualification_receipts(source_id),
  source_sha256 text NOT NULL,
  normalized_at timestamptz,
  evaluated_count integer NOT NULL DEFAULT 0,
  finalized_count integer NOT NULL DEFAULT 0,
  completed_at timestamptz
);
ALTER TABLE gridex_e66_intake.point_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_deliveries FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_commit_e66_point_delivery_v1(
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
  IF m.grid_owner_data_request_id IS NOT NULL OR gridex_e66_intake.sg11_forbidden_timestamp_v2(m.raw_payload) IS NOT NULL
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
  IF unknown_count=0 OR unknown_count=jsonb_array_length(p_transactions)
  THEN RAISE EXCEPTION 'e66_point_delivery_mixed_required'; END IF;
  IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source) THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_qualification_receipts q
      JOIN gridex_e66_intake.point_deliveries d USING(source_id)
      WHERE (d.source_id,d.source_sha256,q.actor_id,q.command_hash)
        =(p_source,w.payload_sha256,p_actor,encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex'))
        AND d.completed_at IS NULL)
    THEN RAISE EXCEPTION 'e66_point_delivery_replay_changed'; END IF;
    RETURN p_source;
  END IF;

  -- The private storage owners have no environment switch. Their transient
  -- phase never commits or becomes eligible for the separate test worker.
  PERFORM gridex_e66_intake.commit_mixed_qualification_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_assessment,p_transactions);
  INSERT INTO gridex_e66_intake.point_deliveries(source_id,source_sha256) VALUES(p_source,w.payload_sha256);
  UPDATE gridex_e66_intake.work SET phase='qualification',lease_actor=p_actor,lease_token=p_lease,lease_until=clock_timestamp()+interval '60 seconds'
    WHERE source_id=p_source AND phase='mixed_qualified' AND w.lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
  RETURN p_source;
END $$;
REVOKE ALL ON FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)
 TO service_role;

-- A durable step consumes at most eight observations of one IDE. Only this
-- transaction can see mixed_qualified. The ordinary queue resumes under a
-- fresh claim at the next native ordinal, including after a lost RPC reply.
CREATE FUNCTION public.gridex_step_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  ide text;
  cursor_before integer;
  cursor_after integer;
  done boolean:=false;
  evaluated integer;
  replies integer;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT d.normalized_at IS NOT NULL INTO STRICT done
  FROM gridex_e66_intake.point_deliveries d
  JOIN gridex_e66_intake.mixed_qualification_receipts q USING(source_id)
  WHERE (d.source_id,d.source_sha256,q.actor_id)=(p_source,w.payload_sha256,p_actor)
    AND d.completed_at IS NULL FOR UPDATE OF d;
  IF done THEN
    -- Billing and response creation run in separate transactions too. Replaying
    -- the step without new work cannot keep a stalled claim alive.
    SELECT count(v.billing_gate_evaluated_at) INTO evaluated FROM public.normalized_metering_values v
      WHERE (v.company_id,v.source_message_id,v.revision_status)=(p_company,p_source,'current');
    SELECT count(*) INTO replies FROM public.ediel_ack_transaction_results a
      WHERE (a.company_id,a.environment,a.source_message_id)=(p_company,p_environment,p_source)
        AND a.finalized_at IS NOT NULL;
    UPDATE gridex_e66_intake.point_deliveries d
      SET evaluated_count=greatest(d.evaluated_count,evaluated), finalized_count=greatest(d.finalized_count,replies)
      WHERE d.source_id=p_source AND (evaluated>d.evaluated_count OR replies>d.finalized_count);
    IF FOUND THEN
      UPDATE gridex_e66_intake.work SET lease_until=clock_timestamp()+interval '60 seconds'
        WHERE source_id=p_source AND lease_until>clock_timestamp();
      IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
    END IF;
    RETURN true;
  END IF;

  SELECT a.transaction_id,coalesce(j.next_ordinal,0) INTO STRICT ide,cursor_before
  FROM gridex_e66_intake.mixed_accepted_transactions a
  LEFT JOIN gridex_e66_metering_stage.mixed_jobs j USING(source_id,transaction_id)
  LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
  WHERE a.source_id=p_source AND n.source_id IS NULL ORDER BY a.transaction_index LIMIT 1;

  UPDATE gridex_e66_intake.work SET phase='mixed_qualified',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  cursor_after:=(gridex_e66_metering_stage.consume_mixed_chunk_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,ide,cursor_before,8)->>'nextOrdinal')::integer;
  IF cursor_after IS NULL OR cursor_after<=cursor_before OR cursor_after>cursor_before+8
  THEN RAISE EXCEPTION 'e66_point_cursor_invalid'; END IF;
  IF EXISTS(SELECT FROM gridex_e66_metering_stage.mixed_jobs j
            WHERE (j.source_id,j.transaction_id)=(p_source,ide) AND j.observation_count=cursor_after) THEN
    PERFORM gridex_e66_metering_stage.seal_mixed_normalization_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,ide);
    UPDATE gridex_e66_intake.point_deliveries SET normalized_at=clock_timestamp()
      WHERE source_id=p_source AND NOT EXISTS(
        SELECT FROM gridex_e66_intake.mixed_accepted_transactions a
        LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
        WHERE a.source_id=p_source AND n.source_id IS NULL);
    done:=FOUND;
  END IF;

  UPDATE gridex_e66_intake.work SET phase='qualification',lease_actor=p_actor,lease_token=p_lease,
      lease_until=clock_timestamp()+interval '60 seconds'
    WHERE source_id=p_source AND phase='mixed_qualified' AND w.lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
  RETURN done;
END $$;
REVOKE ALL ON FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 TO service_role;

-- A positive acknowledgement can use only its own stored observations.
CREATE FUNCTION gridex_e66_intake.point_delivery_stored_v1(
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
     AND d.normalized_at IS NOT NULL
     AND ((d.completed_at IS NOT NULL AND w.phase='points_complete') OR
       (d.completed_at IS NULL AND w.phase='qualification' AND w.lease_actor=n.actor_id AND w.lease_until>statement_timestamp()))
     AND c.contract#>>'{billing,capability}'='skip' AND c.contract#>>'{metering,sourceRequestId}' IS NULL
     AND jsonb_array_length(c.contract->'observations')=jsonb_array_length(n.ordered_effects)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(n.ordered_effects) WITH ORDINALITY AS e(item,ord)
       WHERE gridex_e66_metering_stage.current_mixed_application_v1(p_company,p_environment,p_source,
         p_ide,ord::int-1,(item->>'meteringId')::uuid,c.contract) IS DISTINCT FROM (item->>'normalizedId')::uuid)
 )
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
  target regprocedure;
  body text;
  def text;
  anchor text;
  extra text;
BEGIN
  target:='gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='AND NOT gridex_e66_intake.has_mixed_positive_create_context_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,p_ack_message_id)';
  IF md5(body)<>'a8f292738190f1c81ca13f80ae645cea' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_positive_predecessor_changed: %',md5(body);
  END IF;
  extra:=' AND NOT gridex_e66_intake.point_delivery_stored_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash)';
  EXECUTE replace(def,body,replace(body,anchor,anchor||extra));

  target:='gridex_e66_intake.request_upgrade_state_v1(uuid)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='IF w.phase=''qualification'' THEN';
  IF md5(body)<>'70c028342c47b1858ca0e469d604ec86' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_resume_predecessor_changed: %',md5(body);
  END IF;
  extra:=$resume$
   IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
     WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NULL)
   THEN RETURN 'qualify_normally'; END IF;
$resume$;
  EXECUTE replace(def,body,replace(body,anchor,anchor||extra));

  target:='public.gridex_can_acknowledge_verified_imap_source_v1(uuid,text,timestamptz,uuid,text,text,bigint,bigint,text)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='IF work.phase=''mixed_qualified'' THEN';
  IF md5(body)<>'8be7df65fd07b2bcc9916b0bc3c581ec' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_seen_predecessor_changed: %',md5(body);
  END IF;
  extra:=$seen$
   IF work.phase='points_complete' THEN
     RETURN EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
       WHERE (d.source_id,d.source_sha256)=(work.source_id,work.payload_sha256) AND d.completed_at IS NOT NULL);
   END IF;
$seen$;
  EXECUTE replace(def,body,replace(body,anchor,extra||anchor));
END
$patch$;

CREATE FUNCTION public.gridex_finish_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  m public.ediel_messages;
  ack public.ediel_messages;
  a public.ediel_ack_transaction_results;
  ide text;
  requested boolean;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  SELECT EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
    WHERE t->>'tag'='BGM' AND t#>>'{elements,4,0}'='AB') INTO requested;
  FOR ide IN SELECT jsonb_array_elements_text(gridex_ack_authority.wire_v1(m.raw_payload)->'ide') LOOP
    SELECT * INTO STRICT a FROM public.ediel_ack_transaction_results
      WHERE (company_id,environment,source_message_id,source_transaction_id)=(p_company,p_environment,p_source,ide)
      FOR SHARE;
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
  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp()
    FROM gridex_e66_intake.mixed_qualification_receipts q
    WHERE d.source_id=q.source_id AND (d.source_id,d.source_sha256,q.actor_id)=(p_source,w.payload_sha256,p_actor)
      AND d.normalized_at IS NOT NULL AND d.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;
  UPDATE gridex_e66_intake.work SET phase='points_complete',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  RETURN p_source;
END $$;
REVOKE ALL ON FUNCTION public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 TO service_role;
COMMIT;
