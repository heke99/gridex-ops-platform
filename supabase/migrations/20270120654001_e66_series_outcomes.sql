-- 25.12. Each series of an E66 is decided, stored and answered on its own. One
-- rejected series no longer stops the others. Replies that the qualification
-- only drafts are handed to the outbox by a transport step of their own.
BEGIN;
SET LOCAL lock_timeout='5s';

-- These functions are replaced whole. Stop if they are not the versions that this file was written from.
DO $guard$
DECLARE
  item record;
  found text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_commit_e66_point_delivery_v1','d6829f9a5dc2e54c13831942995cbe3e'),
    ('public.gridex_read_e66_point_delivery_v1','5f8102701cbf873ff95a92696c24e535'),
    ('public.gridex_finish_e66_point_delivery_v1','05eae485c52f08f05331cb16305c0323'),
    ('public.gridex_finish_e66_technical_rejection_v1','56f1d788544ff18d803205d83b6ec3f7'),
    ('gridex_unattributed_intake.repeats_file_v1','705f9a9273aac8ee737ae88c7f2672b1')
  ) AS predecessors(name,hash) LOOP
    SELECT string_agg(md5(p.prosrc),' ') INTO found FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname||'.'||p.proname=item.name;
    IF found IS DISTINCT FROM item.hash THEN RAISE EXCEPTION 'e66_series_predecessor_changed: % %',item.name,found; END IF;
  END LOOP;
END
$guard$;

-- The exact errors that the reply for a rejected series carries. With scope
-- message the header is wrong and one reply rejects every series.
CREATE TABLE gridex_e66_intake.point_rejections (
  source_id uuid NOT NULL REFERENCES gridex_e66_intake.point_deliveries(source_id),
  transaction_id text NOT NULL,
  rejection jsonb NOT NULL,
  PRIMARY KEY (source_id,transaction_id)
);
ALTER TABLE gridex_e66_intake.point_rejections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_rejections FROM PUBLIC,anon,authenticated,service_role;

-- A delivery opened before this migration can only hold unknown points.
CREATE FUNCTION gridex_e66_intake.point_rejection_v1(p_source uuid,p_transaction text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce((SELECT r.rejection FROM gridex_e66_intake.point_rejections r
    WHERE (r.source_id,r.transaction_id)=(p_source,p_transaction)),'{"scope":"transaction","codes":["E10"]}'::jsonb)
$$;

-- Compares the prepared reply errors with the saved assessment of the original.
CREATE FUNCTION gridex_e66_intake.require_point_rejection_v1(
  p_company uuid,p_source uuid,p_transaction jsonb,p_transactions jsonb
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  r jsonb:=p_transaction->'rejection';
  errors jsonb:=r->'applicationErrors';
  codes jsonb:=r->'codes';
  expected jsonb;
  guide jsonb;
BEGIN
  IF (p_transaction->>'disposition',p_transaction->>'responseType')=('guide_rejected','negative_aperak') THEN
    -- The codes and the text of a positive reply come from the installed APERAK guide.
    -- 100 is the code of an approved object (U 5.5), so it is never an error.
    SELECT e.projection->'constraints' INTO STRICT guide FROM gridex_ediel_ack_guide.editions e
      WHERE e.projection#>'{constraints,UTILTS}'=gridex_ediel_ack_guide.utilts_reference_constraints_v1()
      ORDER BY e.installed_at DESC,e.source_version LIMIT 1;
    IF jsonb_typeof(errors) IS DISTINCT FROM 'array' OR jsonb_array_length(errors)=0 OR r ? 'codes'
      OR EXISTS(SELECT FROM jsonb_array_elements(errors) e
        WHERE ((guide#>'{UTILTS,allowedErc}')-'100' ? (e->>'ercCode') AND e->>'text'<>guide#>>'{common,positiveText}'
          AND jsonb_typeof(e->'text')='string') IS NOT TRUE)
    THEN RAISE EXCEPTION 'e66_point_rejection_required'; END IF;
    IF r->>'scope'='message' THEN
      IF EXISTS(SELECT FROM jsonb_array_elements(p_transactions) t
          WHERE t->>'disposition' IS DISTINCT FROM 'guide_rejected' OR t->'rejection' IS DISTINCT FROM r)
        OR (SELECT jsonb_agg(DISTINCT jsonb_build_array(e->>'ercCode',e->>'fieldCode')) FROM jsonb_array_elements(errors) e)
          IS DISTINCT FROM (SELECT jsonb_agg(DISTINCT jsonb_build_array(e->>'ercCode',e->>'fieldCode'))
            FROM jsonb_array_elements(gridex_received_sources.require_utilts_header_v1(p_company,p_source)->'applicationErrors') e)
      THEN RAISE EXCEPTION 'e66_point_rejection_header_mismatch'; END IF;
    ELSIF r->>'scope' IS DISTINCT FROM 'transaction' THEN RAISE EXCEPTION 'e66_point_rejection_required'; END IF;
  ELSIF (p_transaction->>'disposition',p_transaction->>'responseType')=('processability_rejected','utilts_err') THEN
    IF r->>'scope' IS DISTINCT FROM 'transaction' OR r ? 'applicationErrors'
      OR jsonb_typeof(codes) IS DISTINCT FROM 'array' OR jsonb_array_length(codes)=0
    THEN RAISE EXCEPTION 'e66_point_rejection_required'; END IF;
    IF p_transaction->'issueCodes'='["UTILTS_E66_UNKNOWN_METERING_POINT"]'::jsonb THEN expected:='["E10"]';
    ELSE
      SELECT t->'errorCodes' INTO expected FROM jsonb_array_elements(
          gridex_received_sources.require_utilts_functional_responses_v1(p_company,p_source)->'transactions') t
        WHERE t->>'transactionId'=p_transaction->>'transactionId';
    END IF;
    IF expected IS NULL OR NOT (codes @> expected AND expected @> codes)
    THEN RAISE EXCEPTION 'e66_point_rejection_functional_mismatch'; END IF;
  ELSE RAISE EXCEPTION 'e66_point_rejection_required'; END IF;
END $$;

-- The reply names this series, or the whole message, and exactly the saved errors.
CREATE FUNCTION gridex_e66_intake.point_rejection_answered_v1(
  p_source uuid,p_transaction text,a public.ediel_ack_transaction_results,ack public.ediel_messages
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT ack.ack_outcome='negative' AND CASE
    WHEN r ? 'codes' THEN
      (a.disposition,a.final_response_type,ack.message_family)=('processability_rejected','utilts_err','UTILTS_ERR')
      AND wire#>'{refs,TN}'=jsonb_build_array(p_transaction) AND sent @> (r->'codes') AND (r->'codes') @> sent
    ELSE (a.disposition,a.final_response_type,ack.message_family)=('guide_rejected','negative_aperak','APERAK')
      AND CASE r->>'scope' WHEN 'message' THEN NOT coalesce(wire->'refs','{}') ? 'ACW'
        ELSE (SELECT bool_and(x=p_transaction) FROM jsonb_array_elements_text(wire#>'{refs,ACW}') x) END
      AND (SELECT jsonb_agg(DISTINCT e->>'ercCode' ORDER BY e->>'ercCode') FROM jsonb_array_elements(r->'applicationErrors') e)
        =(SELECT jsonb_agg(DISTINCT x ORDER BY x) FROM jsonb_array_elements_text(wire->'erc') x) END
  FROM (SELECT gridex_e66_intake.point_rejection_v1(p_source,p_transaction) r,gridex_ack_authority.wire_v1(ack.raw_payload) wire,
    (SELECT jsonb_agg(t#>>'{elements,3,0}') FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(ack.raw_payload)) t
      WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01') sent) saved
$$;

-- The request stays open for the hours that were not approved.
CREATE FUNCTION gridex_e66_intake.report_rejected_reply_series_v1(w gridex_e66_intake.work) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  request uuid:=gridex_e66_intake.point_request_v1(w.source_id);
  rejected text[];
  stored text[];
BEGIN
  SELECT array_agg(r.transaction_id ORDER BY r.transaction_id) INTO rejected
    FROM gridex_e66_intake.point_rejections r WHERE r.source_id=w.source_id;
  IF request IS NULL OR rejected IS NULL THEN RETURN; END IF;
  SELECT coalesce(array_agg(n.transaction_id ORDER BY n.transaction_id),'{}') INTO stored
    FROM gridex_e66_metering_stage.mixed_normalization_receipts n WHERE n.source_id=w.source_id;
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    'En eller flera serier i svaret på begäran kunde inte godkännas. '||CASE cardinality(stored)
      WHEN 0 THEN 'Inga mätvärden är inlästa.' ELSE 'Inlästa serier: '||array_to_string(stored,', ')||'.' END
      ||' Avvisade serier: '||array_to_string(rejected,', ')
      ||'. Avvisningarna är besvarade. Kontrollera om de saknade mätvärdena behöver begäras igen.',
    jsonb_build_object('reason','e66_request_series_rejected','dataRequestId',request,'rejectedSeries',to_jsonb(rejected),
      'storedSeries',to_jsonb(stored)),'open'
  WHERE NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(w.company_id,w.source_id)
    AND i.extracted_identifiers->>'reason'='e66_request_series_rejected');
END $$;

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
  decided jsonb;
  accepted_count integer;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  -- The reply errors are kept apart: the storage owners get the same command as before.
  SELECT jsonb_agg(t-ARRAY['rejection','dataRequestId'] ORDER BY ord),count(*) FILTER (WHERE t->>'disposition'='accepted')
    INTO decided,accepted_count
    FROM jsonb_array_elements(CASE jsonb_typeof(p_transactions) WHEN 'array' THEN p_transactions END) WITH ORDINALITY a(t,ord);
  IF accepted_count>0 AND gridex_e66_intake.sg11_forbidden_timestamp_v2(m.raw_payload) IS NOT NULL
    OR NOT EXISTS(SELECT FROM public.ediel_rule_packs p
      WHERE p.id=(gridex_ediel_source_rules.require_v1(p_company,p_source)->>'rulePackId')::uuid
        AND p.family='UTILTS' AND p.guide_version='25-A-5')
    OR accepted_count>0 AND NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='MKS' AND t#>>'{elements,2,0}' IN ('E02','E03'))
    OR jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<2
    OR gridex_ack_authority.wire_v1(m.raw_payload)->'ide' IS DISTINCT FROM
      (SELECT jsonb_agg(txn->>'transactionId' ORDER BY ord) FROM jsonb_array_elements(p_transactions) WITH ORDINALITY a(txn,ord))
  THEN RAISE EXCEPTION 'e66_point_delivery_original_required'; END IF;

  FOR tx IN SELECT value FROM jsonb_array_elements(p_transactions) LOOP
    IF tx->>'disposition'='accepted' THEN CONTINUE; END IF;
    PERFORM gridex_e66_intake.require_point_rejection_v1(p_company,p_source,tx,p_transactions);
    IF NOT tx->'issueCodes' ? 'UTILTS_E66_UNKNOWN_METERING_POINT' THEN CONTINUE; END IF;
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
  END LOOP;
  IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source) THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_qualification_receipts q
      JOIN gridex_e66_intake.point_deliveries d USING(source_id)
      WHERE (d.source_id,d.source_sha256,q.command_hash)
        =(p_source,w.payload_sha256,encode(sha256(convert_to(decided::text,'UTF8')),'hex'))
        AND d.completed_at IS NULL)
    THEN RAISE EXCEPTION 'e66_point_delivery_replay_changed'; END IF;
    RETURN p_source;
  END IF;

  -- The private storage owners have no environment switch. Their transient
  -- phase never commits or becomes eligible for the separate test worker.
  INSERT INTO gridex_e66_intake.point_deliveries(source_id,source_sha256) VALUES(p_source,w.payload_sha256);
  PERFORM gridex_e66_intake.bind_point_request_v1(w,m,p_actor,p_transactions);
  PERFORM gridex_e66_intake.commit_mixed_qualification_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_assessment,decided);
  INSERT INTO gridex_e66_intake.point_rejections(source_id,transaction_id,rejection)
    SELECT p_source,t->>'transactionId',t->'rejection' FROM jsonb_array_elements(p_transactions) t WHERE t->>'disposition'<>'accepted';
  -- Nothing is left to store when every series is rejected.
  IF accepted_count=0 THEN UPDATE gridex_e66_intake.point_deliveries SET normalized_at=clock_timestamp() WHERE source_id=p_source; END IF;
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

CREATE OR REPLACE FUNCTION public.gridex_read_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved jsonb;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256) AND d.completed_at IS NULL)
  THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('sourceId',p_source,
      'observations',coalesce(sum(jsonb_array_length(c.contract->'observations')),0),
      'transactions',jsonb_agg(jsonb_strip_nulls(jsonb_build_object('rejection',
          CASE WHEN a.disposition<>'accepted' THEN gridex_e66_intake.point_rejection_v1(p_source,i.ide) END))||jsonb_build_object('transactionId',a.source_transaction_id,'disposition',a.disposition,
        'finalized',a.finalized_at IS NOT NULL,
        'stored',n.source_id IS NOT NULL AND h.source_id IS NULL) ORDER BY i.ord)) INTO saved
    FROM jsonb_array_elements_text((SELECT gridex_ack_authority.wire_v1(m.raw_payload)->'ide' FROM public.ediel_messages m
      WHERE (m.company_id,m.id)=(p_company,p_source))) WITH ORDINALITY i(ide,ord)
    JOIN public.ediel_ack_transaction_results a
      ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(p_company,p_environment,p_source,i.ide)
    LEFT JOIN gridex_e66_intake.mixed_accepted_transactions t ON (t.source_id,t.transaction_id)=(p_source,i.ide)
    LEFT JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(p_company,t.series_id)
    LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n ON (n.source_id,n.transaction_id)=(p_source,i.ide)
    LEFT JOIN gridex_e66_intake.point_delivery_holds h ON (h.source_id,h.transaction_id)=(p_source,i.ide) AND h.resolved_at IS NULL;
  RETURN saved;
END $$;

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
    -- A person has closed this IDE with a reason. It gets no positive reply.
    IF a.disposition='accepted' AND a.response_message_id IS NULL AND EXISTS(
        SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,ide) AND h.closed_at IS NOT NULL)
    THEN CONTINUE; END IF;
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
    ELSIF a.persisted_series_id IS NOT NULL OR gridex_e66_intake.point_rejection_answered_v1(p_source,ide,a,ack) IS NOT TRUE
    THEN RAISE EXCEPTION 'e66_point_delivery_rejection_reply_required'; END IF;
  END LOOP;
  -- Also when an unrequested IDE is set aside: it says nothing about the request.
  -- A request that cannot be updated now is tried again every hour, until it
  -- succeeds or a person closes it with a reason.
  -- The link is taken away while the point belongs to another company.
  UPDATE public.ediel_messages x SET metering_point_id=p.id
    FROM public.grid_owner_data_requests r JOIN public.metering_points p ON (p.company_id,p.id)=(r.company_id,r.metering_point_id)
    WHERE (x.company_id,x.id)=(p_company,p_source) AND x.metering_point_id IS NULL
      AND (r.company_id,r.id)=(p_company,gridex_e66_intake.point_request_v1(p_source));
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions n
      WHERE n.source_id=p_source AND n.transaction_id IS NULL AND n.decision='close') THEN
    PERFORM gridex_e66_intake.sync_point_request_v1(w,p_actor);
    held:=held OR EXISTS(SELECT FROM gridex_e66_intake.point_request_basis b WHERE b.source_id=p_source AND b.outcome='held');
  END IF;
  IF held THEN
    UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,
        ready_at=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
          WHERE h.source_id=p_source AND h.resolved_at IS NULL AND h.closed_at IS NULL AND h.reason='e66_newer_file_pending')
          THEN interval '5 minutes' ELSE interval '1 hour' END
      WHERE source_id=p_source;
    RETURN NULL;
  END IF;
  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256)
      AND d.normalized_at IS NOT NULL AND d.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;
  PERFORM gridex_e66_intake.report_rejected_reply_series_v1(w);
  UPDATE gridex_e66_intake.work SET phase='points_complete',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  RETURN p_source;
END $$;

-- Every syntax error, and a reused interchange reference, ends in one negative CONTRL.
CREATE OR REPLACE FUNCTION public.gridex_finish_e66_technical_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_ack uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $finish$
DECLARE w gridex_e66_intake.work; prior gridex_e66_intake.technical_rejections;
  owned jsonb; source_wire text; tokens jsonb; unt_value text; reasons jsonb; own_unh integer; own_unt integer; owned_ack_hash text;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_lease IS NULL OR p_ack IS NULL THEN
    RAISE EXCEPTION 'e66_technical_rejection_scope_required' USING ERRCODE='42501';
  END IF;

  -- Acquire the existing technical read owner's locks before the durable
  -- graph, and require a protected reply for the exact current actor.
  owned:=gridex_ediel_technical_ack.read_persisted_contrl_v2(p_company,p_environment,p_ack,p_actor,'prepare');
  owned_ack_hash:=owned#>>'{ackMessage,immutable_payload_hash}';
  IF owned#>>'{technicalSyntaxAckEvidence,syntaxDecision}' IS DISTINCT FROM 'rejected'
    OR owned#>>'{technicalSyntaxAckEvidence,sourceMessageId}' IS DISTINCT FROM p_source::text
    OR owned#>>'{ackMessage,id}' IS DISTINCT FROM p_ack::text
    OR owned#>>'{ackMessage,related_message_id}' IS DISTINCT FROM p_source::text
    OR owned_ack_hash IS DISTINCT FROM encode(sha256(convert_to(owned#>>'{ackMessage,raw_payload}','UTF8')),'hex')
    OR NOT coalesce(owned_ack_hash ~ '^[0-9a-f]{64}$',false)
  THEN RAISE EXCEPTION 'e66_technical_rejection_ack_required' USING ERRCODE='55000'; END IF;

  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO w FROM gridex_e66_intake.work WHERE source_id=p_source FOR UPDATE;
  IF w.source_id IS NULL OR (w.company_id,w.environment,w.mailbox_id) IS DISTINCT FROM (p_company,p_environment,p_mailbox)
    OR w.payload_sha256 IS DISTINCT FROM owned#>>'{technicalSyntaxAckEvidence,sourceHash}'
  THEN RAISE EXCEPTION 'e66_technical_rejection_scope_changed' USING ERRCODE='42501'; END IF;

  SELECT * INTO prior FROM gridex_e66_intake.technical_rejections WHERE source_id=p_source;
  IF FOUND THEN
    IF w.phase IS DISTINCT FROM 'technical_rejected'
      OR (prior.reception_id,prior.company_id,prior.environment,prior.mailbox_id,prior.payload_sha256,
        prior.actor_id,prior.lease_token,prior.ack_id,prior.ack_sha256) IS DISTINCT FROM
        (w.reception_id,p_company,p_environment,p_mailbox,w.payload_sha256,p_actor,p_lease,p_ack,owned_ack_hash)
    THEN RAISE EXCEPTION 'e66_technical_rejection_replay_conflict' USING ERRCODE='55000'; END IF;
    RETURN p_ack;
  END IF;
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT raw_payload INTO STRICT source_wire FROM public.ediel_messages WHERE id=p_source;
  SELECT f.facts_text::jsonb->'reasonCodes' INTO reasons
    FROM gridex_ediel_technical_ack.syntax_facets f WHERE f.source_message_id=w.source_id
      AND f.company_id=w.company_id AND f.environment=w.environment AND f.payload_sha256=w.payload_sha256
      AND f.facts_text::jsonb->>'syntaxDecision'='rejected'
      AND jsonb_typeof(f.facts_text::jsonb->'reasonCodes')='array' AND jsonb_array_length(f.facts_text::jsonb->'reasonCodes')>0;
  IF reasons IS NULL THEN RAISE EXCEPTION 'e66_technical_rejection_syntax_receipt_required' USING ERRCODE='55000'; END IF;

  -- The counters and leading zeros are proven again here. The other syntax rules
  -- are decided against the message catalogue, and the protected decision above is the proof.
  IF reasons <@ '["unt_count_mismatch","unt_count_leading_zero","unz_count_leading_zero","numeric_field_leading_zero"]'::jsonb THEN
  tokens:=gridex_utilts_binding.wire_tokens_v1(source_wire);
  IF (SELECT count(*) FROM jsonb_array_elements(tokens) s WHERE s->>'tag'='UNH')<>1
    OR (SELECT count(*) FROM jsonb_array_elements(tokens) s WHERE s->>'tag'='UNT')<>1
  THEN RAISE EXCEPTION 'e66_technical_rejection_own_message_required' USING ERRCODE='55000'; END IF;
  SELECT ordinal INTO own_unh FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal)
  WHERE token->>'tag'='UNH' AND token#>>'{elements,2,0}'='UTILTS';
  SELECT ordinal,token#>>'{elements,1,0}' INTO own_unt,unt_value
  FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal) WHERE token->>'tag'='UNT';
  IF own_unh IS NULL OR own_unt<=own_unh OR NOT coalesce(unt_value ~ '^[0-9]{1,6}$',false)

  THEN RAISE EXCEPTION 'e66_technical_rejection_unt_mismatch_required' USING ERRCODE='55000'; END IF;

  -- TR.31 and TR.37: at least one recorded reason must be visible in the retained bytes.
  IF NOT ((reasons ? 'unt_count_mismatch' AND own_unt-own_unh+1<>unt_value::integer)
    OR (reasons ? 'unt_count_leading_zero' AND unt_value ~ '^0[0-9]')
    OR (reasons ? 'unz_count_leading_zero' AND EXISTS (SELECT FROM jsonb_array_elements(tokens) s
      WHERE s->>'tag'='UNZ' AND s#>>'{elements,1,0}' ~ '^0[0-9]'))
    OR (reasons ? 'numeric_field_leading_zero' AND EXISTS (SELECT FROM jsonb_array_elements(tokens) WITH ORDINALITY AS s(token,ordinal),
      jsonb_array_elements(s.token->'elements') e, jsonb_array_elements_text(e) c
      WHERE s.ordinal>own_unh AND s.ordinal<own_unt AND c ~ '^-?0[0-9]'))) THEN
    RAISE EXCEPTION 'e66_technical_rejection_unt_mismatch_required' USING ERRCODE='55000';
  END IF;

  END IF;

  INSERT INTO gridex_e66_intake.technical_rejections(source_id,reception_id,company_id,environment,mailbox_id,
    payload_sha256,actor_id,lease_token,ack_id,ack_sha256)
  VALUES(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256,p_actor,p_lease,p_ack,owned_ack_hash);
  UPDATE gridex_e66_intake.work SET phase='technical_rejected',lease_actor=NULL,lease_token=NULL,lease_until=NULL
  WHERE source_id=w.source_id;
  RETURN p_ack;
END
$finish$;

-- A file with one message is rejected for a reused reference like a file with several.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.repeats_file_v1(p_match_payload jsonb, p_raw_payload text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(plan->>'status'='planned' AND plan->>'outcome'='negative' AND plan->'rejectingDefectIds' ? 'A-UNB-DUBBLETT'
  AND EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(p_raw_payload))t WHERE t->>'tag'='UNH'),false)
 FROM (SELECT p_match_payload#>'{interchangeService,ombudContrl}' plan)x
$$;

-- Replies drafted for a file received before this moment are never sent by the
-- system. They are only counted.
CREATE TABLE gridex_e66_intake.reply_transport_start (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO gridex_e66_intake.reply_transport_start DEFAULT VALUES;
CREATE TABLE gridex_e66_intake.reply_transport_stops (
  reply_id uuid PRIMARY KEY REFERENCES public.ediel_messages(id),
  company_id uuid NOT NULL,
  reason text NOT NULL,
  attempts integer NOT NULL DEFAULT 1,
  retry_at timestamptz NOT NULL
);
CREATE INDEX reply_transport_stops_company_idx ON gridex_e66_intake.reply_transport_stops(company_id);
ALTER TABLE gridex_e66_intake.reply_transport_start ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_e66_intake.reply_transport_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.reply_transport_start,gridex_e66_intake.reply_transport_stops FROM PUBLIC,anon,authenticated,service_role;

-- Received after the start by every clock that exists for the file.
CREATE FUNCTION gridex_e66_intake.reply_transport_covers_v1(m public.ediel_messages) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT least(m.message_received_at,m.created_at,(SELECT w.created_at FROM gridex_e66_intake.work w WHERE w.source_id=m.id))
    >=(SELECT s.started_at FROM gridex_e66_intake.reply_transport_start s)
$$;

-- A drafted reply without a row in the outbox. An APERAK or UTILTS-ERR also
-- needs its finalized reservation.
CREATE FUNCTION gridex_e66_intake.reply_transport_drafts_v1(p_environment text) RETURNS TABLE(
  reply_id uuid,source_id uuid,company_id uuid,mailbox_id uuid,family text,covered boolean
) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT a.id,m.id,w.company_id,w.mailbox_id,a.message_family,gridex_e66_intake.reply_transport_covers_v1(m)
  FROM gridex_e66_intake.work w
  JOIN public.ediel_messages m ON (m.id,m.company_id,m.environment)=(w.source_id,w.company_id,w.environment)
  JOIN public.ediel_messages a ON (a.related_message_id,a.company_id,a.environment)=(m.id,w.company_id,w.environment)
  WHERE w.environment=p_environment AND m.direction='inbound' AND a.direction='outbound' AND a.status='draft'
    AND a.message_family IN ('CONTRL','APERAK','UTILTS_ERR')
    AND NOT EXISTS(SELECT FROM public.ediel_outbox o WHERE o.ediel_message_id=a.id)
    AND (a.message_family='CONTRL' OR EXISTS(SELECT FROM public.ediel_ack_transaction_results r
      WHERE (r.company_id,r.environment,r.source_message_id,r.response_message_id)=(w.company_id,w.environment,m.id,a.id)
        AND r.finalized_at IS NOT NULL AND r.final_response_type=r.planned_response_type))
$$;

CREATE FUNCTION public.gridex_pending_e66_replies_v1(
  p_environment text,p_mailboxes uuid[],p_company uuid,p_actor uuid,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL OR p_mailboxes IS NULL
    OR cardinality(p_mailboxes)>100 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'e66_reply_transport_scope_required' USING ERRCODE='22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('replyId',x.reply_id,'sourceId',x.source_id,'companyId',x.company_id,'family',x.family,
        'contrlMissing',x.contrl_missing)
      ORDER BY x.later,x.due,x.source_id,x.reply_id),'[]') FROM (
    SELECT d.*,d.family<>'CONTRL' later,coalesce(s.retry_at,'-infinity') due,
      d.family<>'CONTRL' AND NOT EXISTS(SELECT FROM public.ediel_messages c
        WHERE (c.company_id,c.related_message_id,c.direction,c.message_family)=(d.company_id,d.source_id,'outbound','CONTRL')) contrl_missing
    FROM gridex_e66_intake.reply_transport_drafts_v1(p_environment) d
    LEFT JOIN gridex_e66_intake.reply_transport_stops s USING(reply_id)
    WHERE d.covered AND d.mailbox_id=ANY(p_mailboxes) AND (p_company IS NULL OR d.company_id=p_company)
      AND coalesce(s.retry_at,'-infinity')<=clock_timestamp()
      AND public.gridex_actor_has_company_permission(p_actor,d.company_id,'communication.write')
      -- CONTRL first, in this answer or already in the outbox. A stopped or old
      -- CONTRL draft keeps the other replies of its file waiting.
      AND (d.family='CONTRL' OR NOT EXISTS(SELECT FROM gridex_e66_intake.reply_transport_drafts_v1(p_environment) c
        LEFT JOIN gridex_e66_intake.reply_transport_stops x ON x.reply_id=c.reply_id
        WHERE (c.source_id,c.family)=(d.source_id,'CONTRL') AND x.retry_at>clock_timestamp()))
    ORDER BY later,due,d.source_id,d.reply_id LIMIT p_limit) x);
END $$;

-- The file could not be tied to a request. The series are received as an
-- ordinary delivery and the request stays open. The case never tells whose
-- reference it is.
CREATE FUNCTION public.gridex_note_e66_request_deviation_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_actor uuid,p_source uuid,p_lease uuid,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  detail text:=CASE p_reason
    WHEN 'unknown_reference' THEN 'Filen anger en okänd referens till en begäran om mätvärden.'
    WHEN 'ambiguous_reference' THEN 'Filen anger flera referenser till begäran om mätvärden.'
    WHEN 'point_mismatch' THEN 'Filen anger en begäran om mätvärden som gäller en annan mätpunkt eller kund.'
    WHEN 'inactive_request' THEN 'Filen anger en begäran om mätvärden som inte är öppen.'
    WHEN 'disjoint_period' THEN 'Filen anger en begäran om mätvärden som gäller en annan period.'
    WHEN 'unverified_period' THEN 'Perioden i den begäran som filen anger gick inte att kontrollera.' END;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF detail IS NULL THEN RAISE EXCEPTION 'e66_request_deviation_invalid' USING ERRCODE='22023'; END IF;
  UPDATE public.ediel_messages SET grid_owner_data_request_id=NULL
    WHERE (id,company_id,environment)=(w.source_id,w.company_id,w.environment) AND grid_owner_data_request_id IS NOT NULL;
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    detail||' Mätvärdena behandlas som en vanlig leverans och ingen begäran är besvarad. Kontrollera om filen gäller en öppen begäran.',
    jsonb_build_object('reason','e66_request_not_matched','cause',p_reason),'open'
  WHERE NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(w.company_id,w.source_id)
    AND i.extracted_identifiers->>'reason'='e66_request_not_matched');
  RETURN w.source_id;
END $$;

-- Received files whose CONTRL is not drafted yet, oldest first. Old files are left out.
CREATE FUNCTION public.gridex_e66_without_contrl_v1(
  p_environment text,p_mailboxes uuid[],p_company uuid,p_actor uuid,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL OR p_mailboxes IS NULL
    OR cardinality(p_mailboxes)>100 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'e66_contrl_scope_required' USING ERRCODE='22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',x.source_id,'companyId',x.company_id) ORDER BY x.created_at,x.source_id),'[]') FROM (
    SELECT w.source_id,w.company_id,w.created_at FROM gridex_e66_intake.work w
    JOIN public.ediel_messages m ON (m.id,m.company_id,m.environment)=(w.source_id,w.company_id,w.environment)
    WHERE w.environment=p_environment AND w.mailbox_id=ANY(p_mailboxes) AND (p_company IS NULL OR w.company_id=p_company)
      AND w.phase='qualification' AND coalesce(w.lease_until,'-infinity')<=clock_timestamp()
      AND gridex_e66_intake.reply_transport_covers_v1(m)
      AND public.gridex_actor_has_company_permission(p_actor,w.company_id,'communication.write')
      AND NOT EXISTS(SELECT FROM public.ediel_messages c
        WHERE (c.company_id,c.related_message_id,c.direction,c.message_family)=(w.company_id,w.source_id,'outbound','CONTRL'))
    ORDER BY w.created_at,w.source_id LIMIT p_limit) x);
END $$;

-- Null means that the reply is in the outbox.
CREATE FUNCTION public.gridex_record_e66_reply_transport_v1(p_company uuid,p_reply uuid,p_actor uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  a public.ediel_messages;
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF NOT public.gridex_actor_has_company_permission(p_actor,p_company,'communication.write')
  THEN RAISE EXCEPTION 'e66_reply_transport_scope_required' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM public.ediel_messages x WHERE (x.company_id,x.id,x.direction)=(p_company,p_reply,'outbound')
    AND EXISTS(SELECT FROM gridex_e66_intake.work w WHERE (w.source_id,w.company_id,w.environment)=(x.related_message_id,x.company_id,x.environment));
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_reply_transport_scope_required' USING ERRCODE='42501'; END IF;
  -- One case for each file, also when two workers report at the same time.
  PERFORM pg_advisory_xact_lock(hashtextextended('e66_reply_transport:'||a.related_message_id,0));
  IF p_reason IS NULL OR EXISTS(SELECT FROM public.ediel_outbox o WHERE o.ediel_message_id=p_reply) THEN
    DELETE FROM gridex_e66_intake.reply_transport_stops s WHERE s.reply_id=p_reply;
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.reply_transport_stops s JOIN public.ediel_messages x ON x.id=s.reply_id
        WHERE x.related_message_id=a.related_message_id) THEN
      UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
          resolved_by=p_actor,resolution_status='reply_queued'
        WHERE (i.company_id,i.source_message_id)=(p_company,a.related_message_id)
          AND i.extracted_identifiers->>'reason'='e66_reply_not_queued' AND i.status IN ('open','manual_review','in_review');
    END IF;
    RETURN;
  END IF;
  INSERT INTO gridex_e66_intake.reply_transport_stops AS s(reply_id,company_id,reason,retry_at)
    VALUES(p_reply,p_company,left(p_reason,200),clock_timestamp()+interval '5 minutes')
    ON CONFLICT (reply_id) DO UPDATE SET reason=excluded.reason,retry_at=excluded.retry_at,attempts=s.attempts+1;
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT p_company,a.related_message_id,'business_match_or_authorization','warning',a.environment,
    'Svaret på E66-filen är skapat men inte skickat. '||CASE split_part(p_reason,':',1)
      WHEN 'send_not_allowed' THEN 'Bolaget får inte skicka svar just nu. Svaret skickas automatiskt när hindret är borta.'
      WHEN 'contrl_missing' THEN 'Filens CONTRL saknas. Kontrollera filens referens.'
      ELSE 'Det kunde inte läggas i utkorgen. Ett nytt försök görs automatiskt.' END,
    jsonb_build_object('reason','e66_reply_not_queued','cause',left(p_reason,200)),'open'
  WHERE NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(p_company,a.related_message_id)
    AND i.extracted_identifiers->>'reason'='e66_reply_not_queued' AND i.status IN ('open','manual_review','in_review'));
END $$;

-- False for a draft whose file was received before the transport step existed.
CREATE FUNCTION public.gridex_e66_reply_may_queue_v1(p_company uuid,p_source uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT coalesce((SELECT gridex_e66_intake.reply_transport_covers_v1(m) FROM public.ediel_messages m
    WHERE (m.company_id,m.id)=(p_company,p_source)),false)
$$;

CREATE FUNCTION public.gridex_count_old_e66_reply_drafts_v1(p_company uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT count(*) FROM (VALUES('test'),('production')) e(name)
    CROSS JOIN LATERAL gridex_e66_intake.reply_transport_drafts_v1(e.name) d
    WHERE NOT d.covered AND (p_company IS NULL OR d.company_id=p_company)
$$;

-- The emergency stop. A waiting file is never silent: it has a case until the
-- processing is on again.
CREATE TABLE gridex_e66_intake.stopped_sources (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.work(source_id),
  company_id uuid NOT NULL,
  case_id uuid NOT NULL
);
CREATE INDEX stopped_sources_company_idx ON gridex_e66_intake.stopped_sources(company_id);
ALTER TABLE gridex_e66_intake.stopped_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.stopped_sources FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_set_e66_stop_v1(
  p_environment text,p_mailboxes uuid[],p_company uuid,p_actor uuid,p_stopped boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  opened uuid;
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL OR p_mailboxes IS NULL
    OR cardinality(p_mailboxes)>100 OR p_stopped IS NULL
  THEN RAISE EXCEPTION 'e66_stop_scope_required' USING ERRCODE='22023'; END IF;
  -- One worker at a time: otherwise two could open a case for the same file.
  PERFORM pg_advisory_xact_lock(hashtextextended('e66_processing_stop',0));
  IF NOT p_stopped THEN
    WITH gone AS (
      DELETE FROM gridex_e66_intake.stopped_sources s USING gridex_e66_intake.work x
        WHERE x.source_id=s.source_id AND x.environment=p_environment AND x.mailbox_id=ANY(p_mailboxes)
          AND (p_company IS NULL OR s.company_id=p_company)
          AND public.gridex_actor_has_company_permission(p_actor,s.company_id,'metering.write')
        RETURNING s.company_id,s.case_id)
    UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
        resolved_by=p_actor,resolution_status='processing_resumed'
      FROM gone WHERE (i.id,i.company_id)=(gone.case_id,gone.company_id) AND i.status IN ('open','manual_review','in_review');
    RETURN;
  END IF;
  FOR w IN SELECT x.* FROM gridex_e66_intake.work x
    WHERE x.environment=p_environment AND x.mailbox_id=ANY(p_mailboxes) AND (p_company IS NULL OR x.company_id=p_company)
      AND x.phase IN ('qualification','mixed_qualified','normalization','readiness')
      AND public.gridex_actor_has_company_permission(p_actor,x.company_id,'metering.write')
      AND NOT EXISTS(SELECT FROM gridex_e66_intake.stopped_sources s WHERE s.source_id=x.source_id)
    ORDER BY x.created_at,x.source_id LIMIT 200
  LOOP
    INSERT INTO public.ediel_unresolved_items
      (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
    VALUES(w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
      'Behandlingen av E66-filer är stoppad. Filen är mottagen men inte färdigbehandlad. Den fortsätter automatiskt när stoppet tas bort. Kontrollera svarstiden.',
      jsonb_build_object('reason','e66_processing_stopped'),'open') RETURNING id INTO opened;
    INSERT INTO gridex_e66_intake.stopped_sources(source_id,company_id,case_id) VALUES(w.source_id,w.company_id,opened);
  END LOOP;
END $$;

-- An E66 with several series outside the steps is held: true. A file with one
-- series is not held, and a file that the steps own already has its own case.
CREATE FUNCTION public.gridex_hold_e66_outside_steps_v1(p_company uuid,p_source uuid,p_actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  m public.ediel_messages;
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF NOT public.gridex_actor_has_company_permission(p_actor,p_company,'metering.write')
  THEN RAISE EXCEPTION 'e66_hold_scope_required' USING ERRCODE='42501'; END IF;
  SELECT * INTO m FROM public.ediel_messages x WHERE (x.id,x.company_id,x.direction,x.message_family,x.message_code)
    =(p_source,p_company,'inbound','UTILTS','E66') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_hold_scope_required' USING ERRCODE='42501'; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t WHERE t->>'tag'='IDE')<2
  THEN RETURN false; END IF;
  INSERT INTO public.ediel_unresolved_items
    (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT p_company,p_source,'business_match_or_authorization','warning',m.environment,
    'Filen innehåller flera serier och kunde inte behandlas serie för serie. Inga mätvärden är inlästa. Kontrollera filen och vilka svar som är skickade.',
    jsonb_build_object('reason','e66_several_series_held'),'open'
  WHERE NOT EXISTS(SELECT FROM gridex_e66_intake.work w WHERE w.source_id=p_source)
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE (i.company_id,i.source_message_id)=(p_company,p_source)
      AND i.extracted_identifiers->>'reason'='e66_several_series_held');
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION gridex_e66_intake.point_rejection_v1(uuid,text),
  gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb),
  gridex_e66_intake.point_rejection_answered_v1(uuid,text,public.ediel_ack_transaction_results,public.ediel_messages),
  gridex_e66_intake.report_rejected_reply_series_v1(gridex_e66_intake.work),
  gridex_e66_intake.reply_transport_covers_v1(public.ediel_messages),
  gridex_e66_intake.reply_transport_drafts_v1(text)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_pending_e66_replies_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_note_e66_request_deviation_v1(uuid,text,uuid,uuid,uuid,uuid,text),
  public.gridex_e66_without_contrl_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_record_e66_reply_transport_v1(uuid,uuid,uuid,text),
  public.gridex_e66_reply_may_queue_v1(uuid,uuid),
  public.gridex_count_old_e66_reply_drafts_v1(uuid),
  public.gridex_set_e66_stop_v1(text,uuid[],uuid,uuid,boolean),
  public.gridex_hold_e66_outside_steps_v1(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_pending_e66_replies_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_note_e66_request_deviation_v1(uuid,text,uuid,uuid,uuid,uuid,text),
  public.gridex_e66_without_contrl_v1(text,uuid[],uuid,uuid,integer),
  public.gridex_record_e66_reply_transport_v1(uuid,uuid,uuid,text),
  public.gridex_e66_reply_may_queue_v1(uuid,uuid),
  public.gridex_count_old_e66_reply_drafts_v1(uuid),
  public.gridex_set_e66_stop_v1(text,uuid[],uuid,uuid,boolean),
  public.gridex_hold_e66_outside_steps_v1(uuid,uuid,uuid)
 TO service_role;

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_e66_intake.commit_mixed_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)','2f7f396f3b8389c8a318a5f1eac3fe17',
     'IF accepted_count=0 OR (',
     'IF (accepted_count=0 AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source AND d.completed_at IS NULL)) OR ('),
    -- A rejected series can be the one that was requested.
    ('gridex_e66_intake.bind_point_request_v1(gridex_e66_intake.work,public.ediel_messages,uuid,jsonb)','c3445d46337862799e0eaaac62a3f7b9',
     'SELECT array_agg(DISTINCT (t#>>''{consumptionContract,metering,sourceRequestId}'')::uuid) INTO ids
    FROM jsonb_array_elements(p_transactions) t WHERE t#>>''{consumptionContract,metering,sourceRequestId}'' IS NOT NULL;',
     'SELECT array_agg(DISTINCT x::uuid) INTO ids FROM jsonb_array_elements(p_transactions) t
    CROSS JOIN LATERAL unnest(ARRAY[t#>>''{consumptionContract,metering,sourceRequestId}'',t->>''dataRequestId'']) x WHERE x IS NOT NULL;'),
    ('gridex_e66_intake.delivery_case_text_v1(text,boolean)','d84a41b581024291efcee486af91b7c9',
     'Filen besvarar en begäran men innehåller flera serier. Kontrollera begäran och hantera filen manuellt.',
     'Filen innehåller flera serier och kunde inte knytas säkert till en begäran. Inga mätvärden är inlästa. Kontrollera begäran.'),
    ('public.gridex_hold_e66_request_correlation_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)','6f81cb60b8adee10a90fc26272bcd419',
     'Kontrollera vilket E73 som E66-svaret gäller.','Kontrollera vilken begäran (E73) som E66-svaret gäller.')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_series_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_series_anchor_changed: %',item.target; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
