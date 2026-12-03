-- Complete the exact U5 LOC239/260a guide rejection through the existing TEST owner.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE gridex_e66_intake.mixed_grid_area_replies (
  source_id uuid NOT NULL REFERENCES gridex_e66_intake.mixed_qualification_receipts(source_id),
  transaction_id text NOT NULL,
  lease_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz NOT NULL,
  finalizing_tx xid8,
  response_id uuid UNIQUE REFERENCES public.ediel_messages(id),
  PRIMARY KEY (source_id,transaction_id),
  CHECK ((lease_token IS NULL)=(lease_expires_at IS NULL)),
  CHECK (finalizing_tx IS NULL OR (lease_token IS NOT NULL AND response_id IS NOT NULL))
);
ALTER TABLE gridex_e66_intake.mixed_grid_area_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.mixed_grid_area_replies FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.mixed_grid_area_reply_basis_v1(w gridex_e66_intake.work,p_actor uuid)
RETURNS TABLE(transaction_id text,transaction_index integer,invalid_value text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $basis$
  WITH original AS MATERIALIZED (
    SELECT m.raw_payload, facet.transaction_facts_text::jsonb->'transactions' facts,binding.membership
    FROM gridex_e66_intake.mixed_qualification_receipts q
    JOIN gridex_received_sources.validation_assessments a
      ON (a.id,a.source_message_id,a.company_id,a.environment,a.source_payload_hash)
        =(q.assessment_id,w.source_id,w.company_id,w.environment,w.payload_sha256)
    JOIN public.ediel_rule_packs pack ON pack.id::text=a.facts_text::jsonb#>>'{rulePackEvidence,rulePackId}'
    JOIN gridex_received_sources.utilts_transaction_validations facet
      ON (facet.assessment_id,facet.source_message_id,facet.company_id,facet.environment,facet.source_payload_hash)
        =(a.id,w.source_id,w.company_id,w.environment,w.payload_sha256)
    JOIN gridex_utilts_binding.receipts binding
      ON (binding.source_message_id,binding.company_id,binding.environment,binding.raw_hash,binding.message_code)
        =(w.source_id,w.company_id,w.environment,w.payload_sha256,'E66')
    JOIN public.ediel_messages m
      ON (m.id,m.company_id,m.environment,m.immutable_payload_hash,m.message_family,m.message_code,m.direction)
        =(w.source_id,w.company_id,w.environment,w.payload_sha256,'UTILTS','E66','inbound')
    WHERE (q.source_id,q.actor_id)=(w.source_id,p_actor)
      AND w.environment='test' AND w.phase='mixed_qualified' AND w.lease_token IS NULL
      AND pack.family='UTILTS' AND pack.guide_version='25-A-5'
      AND m.grid_owner_data_request_id IS NULL AND m.application_reference='23-DDQ-E66-T'
      AND encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')=w.payload_sha256
      AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments later WHERE later.previous_assessment_id=a.id)
      AND binding.membership=gridex_ack_authority.wire_v1(m.raw_payload)->'ide'
  ), candidates AS MATERIALIZED (
    SELECT member.id,(member.ord-1)::integer AS idx,o.raw_payload
    FROM original o
    CROSS JOIN LATERAL jsonb_array_elements_text(o.membership) WITH ORDINALITY member(id,ord)
    CROSS JOIN LATERAL (SELECT o.facts->(member.ord-1)::integer AS fact) authority
    JOIN public.ediel_ack_transaction_results a
      ON (a.source_message_id,a.company_id,a.environment,a.source_transaction_id)
        =(w.source_id,w.company_id,w.environment,member.id)
    WHERE (a.disposition,a.planned_response_type,a.persistence_status)
        =('guide_rejected','negative_aperak','not_applicable')
      AND a.issue_codes=ARRAY['UTILTS_GRID_AREA_COMPONENT_INVALID']::text[]
      AND a.persisted_series_id IS NULL
      AND a.finalized_at IS NULL AND a.final_response_type IS NULL AND a.response_message_id IS NULL
      AND (authority.fact->>'transactionId',authority.fact->>'transactionIndex',
           authority.fact->>'disposition',authority.fact->>'responseType',authority.fact->'issueCodes')
         =(member.id,(member.ord-1)::text,'guide_rejected','negative_aperak',to_jsonb(a.issue_codes))
      AND NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_accepted_transactions child
        WHERE (child.source_id,child.transaction_id)=(w.source_id,member.id))
  )
  SELECT c.id,c.idx,area.parts->>0
  FROM candidates c
  CROSS JOIN LATERAL (
    WITH tokens AS MATERIALIZED (
      SELECT (t->>'index')::integer AS ordinal,t AS token
      FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(c.raw_payload)) t
    ), own AS (
      SELECT ordinal FROM tokens WHERE token->>'tag'='IDE' ORDER BY ordinal OFFSET c.idx LIMIT 1
    ), stop AS (
      SELECT min(t.ordinal) AS ordinal FROM tokens t,own
      WHERE t.ordinal>own.ordinal AND t.token->>'tag' IN ('IDE','SEQ','UNT')
    )
    SELECT (jsonb_agg(t.token#>'{elements,2}'))->0 AS parts
    FROM tokens t,own,stop
    WHERE t.ordinal>own.ordinal AND t.ordinal<stop.ordinal
      AND t.token->>'tag'='LOC' AND t.token#>>'{elements,1,0}'='239'
    HAVING count(*)=1
  ) area
  WHERE jsonb_array_length(area.parts)=3 AND (area.parts->>1,area.parts->>2)=('SVK','260')
    AND area.parts->>0 ~ '^[A-Z0-9]{1,17}$' AND length(area.parts->>0)<>3
$basis$;
REVOKE ALL ON FUNCTION gridex_e66_intake.mixed_grid_area_reply_basis_v1(gridex_e66_intake.work,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.step_mixed_grid_area_reply_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_actor uuid,p_action text,
  p_source uuid,p_ide text,p_lease uuid,p_draft jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $step$
DECLARE
  w gridex_e66_intake.work;
  bad_value text;
  raw text;
  reply jsonb;
  response uuid;
  finished jsonb;
BEGIN
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  SELECT c.* INTO w FROM gridex_e66_intake.work c
  JOIN gridex_e66_intake.mixed_qualification_receipts q ON q.source_id=c.source_id AND q.actor_id=p_actor
  WHERE (c.source_id,c.company_id,c.environment,c.mailbox_id)=(p_source,p_company,p_environment,p_mailbox)
    AND c.phase='mixed_qualified' AND c.lease_token IS NULL AND c.environment='test' FOR UPDATE OF c;
  PERFORM 1 FROM gridex_e66_intake.mixed_grid_area_replies a
  WHERE (a.source_id,a.transaction_id,a.lease_token)=(w.source_id,p_ide,p_lease)
    AND a.response_id IS NULL AND a.finalizing_tx IS NULL AND a.lease_expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','held','reason','mixed_grid_area_lease_unavailable'); END IF;

  IF p_action='defer' THEN
    UPDATE gridex_e66_intake.mixed_grid_area_replies SET lease_token=NULL,lease_expires_at=NULL,
      next_attempt_at=clock_timestamp()+interval '60 seconds'
    WHERE (source_id,transaction_id)=(p_source,p_ide);
    RETURN jsonb_build_object('kind','yielded');
  END IF;
  SELECT evidence.invalid_value INTO STRICT bad_value
  FROM gridex_e66_intake.mixed_grid_area_reply_basis_v1(w,p_actor) evidence WHERE evidence.transaction_id=p_ide;
  IF p_action='advance' THEN
    RETURN jsonb_build_object('kind','render_grid_area_reply','sourceHash',w.payload_sha256,'invalidValue',bad_value);
  END IF;
  IF p_action<>'store' THEN RAISE EXCEPTION 'mixed_grid_area_invalid_action' USING ERRCODE='22023'; END IF;
  raw:=p_draft->>'rawPayload';
  IF raw IS NULL OR (gridex_ack_authority.wire_v1(raw)#>'{refs,ACW}') IS DISTINCT FROM jsonb_build_array(p_ide)
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(raw)) t
       WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}'='313')
     OR (SELECT jsonb_agg(t#>>'{elements,1,0}') FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(raw)) t
       WHERE t->>'tag'='ERC') IS DISTINCT FROM '["42"]'::jsonb
     OR (SELECT jsonb_agg(jsonb_build_array(t#>>'{elements,1,0}',t#>>'{elements,3,0}',t#>>'{elements,4,0}'))
       FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(raw)) t WHERE t->>'tag'='FTX')
       IS DISTINCT FROM jsonb_build_array(jsonb_build_array('AAO','260a','INCORRECT DATA '||bad_value))
  THEN RAISE EXCEPTION 'mixed_grid_area_canonical_aperak_required' USING ERRCODE='55000'; END IF;
  IF p_draft ? 'routeProfileId' THEN
    reply:=gridex_ediel_ack_replay.create_v1(p_company,p_environment,p_source,w.payload_sha256,
      p_actor,'APERAK','relatedTransactionReference',p_ide,'negative',p_draft,NULL);
  ELSE
    reply:=gridex_ediel_ack_replay.read_v1(p_company,p_environment,p_source,p_actor,
      'APERAK','relatedTransactionReference',p_ide);
  END IF;
  response:=(reply#>>'{ackMessage,id}')::uuid;
  IF response IS NULL OR reply#>>'{ackMessage,status}' IS DISTINCT FROM 'draft'
    OR reply#>>'{ackMessage,message_sent_at}' IS NOT NULL OR reply#>>'{ackMessage,raw_payload}' IS DISTINCT FROM raw
    OR NOT EXISTS(SELECT FROM gridex_ediel_ack_replay.creation_receipts r
      WHERE (r.ack_message_id,r.source_message_id,r.company_id,r.environment,r.actor_user_id,
             r.source_payload_hash,r.ack_payload_hash,r.family,r.sequence_field,r.sequence_value,r.outcome)
        =(response,p_source,p_company,p_environment,p_actor,w.payload_sha256,encode(sha256(convert_to(raw,'UTF8')),'hex'),
          'APERAK','relatedTransactionReference',p_ide,'negative'))
  THEN RAISE EXCEPTION 'mixed_grid_area_protected_reply_required' USING ERRCODE='55000'; END IF;

  -- The protected original is immutable. Current route qualification still
  -- governs entering this previously unfinished finalization.
  LOCK TABLE public.communication_routes,public.ediel_route_profiles,public.ediel_transport_profiles IN SHARE MODE;
  IF NOT EXISTS(SELECT FROM public.communication_routes r
    JOIN public.ediel_route_profiles profile ON profile.communication_route_id=r.id AND profile.company_id=r.company_id
    WHERE r.id=(reply#>>'{ackMessage,communication_route_id}')::uuid
      AND r.company_id=p_company AND r.route_scope='ediel_ack' AND r.is_active
      AND r.environment_type IN ('tgt_test','agt_test','bilateral_test')
      AND profile.environment=p_environment AND profile.application_reference='23-DDQ-E66-T'
      AND profile.is_enabled AND profile.is_active IS DISTINCT FROM false
      AND (profile.message_family IS NULL OR profile.message_family='APERAK')
      AND (profile.business_code IS NULL OR profile.business_code='APERAK')
    HAVING count(*)=1 AND bool_and(profile.id=(reply#>>'{ackMessage,route_profile_id}')::uuid))
  THEN RAISE EXCEPTION 'mixed_grid_area_route_profile_required' USING ERRCODE='55000'; END IF;

  UPDATE gridex_e66_intake.mixed_grid_area_replies SET finalizing_tx=pg_current_xact_id(),response_id=response
  WHERE (source_id,transaction_id)=(p_source,p_ide);
  finished:=public.gridex_finalize_utilts_transaction_ack_v1(p_company,p_environment,p_source,p_ide,
    'negative_aperak',response,p_actor,p_mailbox);
  IF finished->>'status' IS DISTINCT FROM 'finalized' OR finished->>'responseMessageId' IS DISTINCT FROM response::text
  THEN RAISE EXCEPTION 'mixed_grid_area_finalization_conflict' USING ERRCODE='55000'; END IF;
  UPDATE gridex_e66_intake.mixed_grid_area_replies SET finalizing_tx=NULL,lease_token=NULL,lease_expires_at=NULL
  WHERE (source_id,transaction_id)=(p_source,p_ide);
  RETURN jsonb_build_object('kind','grid_area_finalized','responseId',response);
END
$step$;
REVOKE ALL ON FUNCTION gridex_e66_intake.step_mixed_grid_area_reply_v1(uuid,text,uuid,uuid,text,uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

DO $owners$
DECLARE
  owner regprocedure;
  pin text;
  original text;
  definition text;
  candidate text;
  metadata jsonb;
  due CONSTANT text:=$due$
  UNION ALL
  SELECT rejected.transaction_id,rejected.transaction_index,coalesce(attempt.next_attempt_at,w.created_at)
  FROM gridex_e66_intake.mixed_grid_area_reply_basis_v1(w,p_actor) rejected
  LEFT JOIN gridex_e66_intake.mixed_grid_area_replies attempt
    ON (attempt.source_id,attempt.transaction_id)=(w.source_id,rejected.transaction_id)
  WHERE attempt.response_id IS NULL AND coalesce(attempt.next_attempt_at,w.created_at)<=p_now
    AND (attempt.lease_expires_at IS NULL OR attempt.lease_expires_at<=p_now)
$due$;
  claim CONSTANT text:=$claim$
    IF candidate.rejected AND EXISTS(SELECT FROM public.ediel_ack_transaction_results a
      WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
        =(p_company,p_environment,candidate.source_id,candidate.transaction_id)
        AND (a.disposition,a.planned_response_type)=('guide_rejected','negative_aperak')) THEN
      INSERT INTO gridex_e66_intake.mixed_grid_area_replies AS prior
        (source_id,transaction_id,lease_token,lease_expires_at,next_attempt_at)
      VALUES(candidate.source_id,candidate.transaction_id,worker_lease,clock_timestamp()+interval '75 seconds',clock_timestamp())
      ON CONFLICT(source_id,transaction_id) DO UPDATE SET lease_token=excluded.lease_token,
        lease_expires_at=excluded.lease_expires_at,next_attempt_at=excluded.next_attempt_at
      WHERE prior.response_id IS NULL AND (prior.lease_expires_at IS NULL OR prior.lease_expires_at<=clock_timestamp())
        AND prior.next_attempt_at<=clock_timestamp();
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','idle'); END IF;
      RETURN jsonb_build_object('kind','claimed','sourceId',candidate.source_id,'transactionId',candidate.transaction_id,'lease',worker_lease);
    END IF;
$claim$;
  delegate CONSTANT text:=$delegate$
  IF EXISTS(SELECT FROM gridex_e66_intake.mixed_grid_area_replies a
    WHERE (a.source_id,a.transaction_id,a.lease_token)=(p_source,p_ide,p_worker_lease)) THEN
    RETURN gridex_e66_intake.step_mixed_grid_area_reply_v1(p_company,p_environment,p_mailbox,p_actor,p_action,
      p_source,p_ide,p_worker_lease,p_draft);
  END IF;
$delegate$;
  finalize CONSTANT text:=$finalize$
    ELSIF p_response_type='negative_aperak' THEN
      IF NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_grid_area_replies ctx
        JOIN gridex_e66_intake.work w ON w.source_id=ctx.source_id
        JOIN gridex_e66_intake.mixed_qualification_receipts q ON q.source_id=ctx.source_id
        WHERE (ctx.finalizing_tx,ctx.source_id,ctx.transaction_id,ctx.response_id,w.company_id,w.environment,w.mailbox_id,q.actor_id)
          =(pg_current_xact_id_if_assigned(),p_source_message_id,p_transaction_id,p_response_message_id,
            p_company_id,p_environment,p_mailbox_id,p_actor_user_id)
          AND w.environment='test')
      THEN RAISE EXCEPTION 'mixed_grid_area_finalizer_context_required' USING ERRCODE='42501'; END IF;
$finalize$;
BEGIN
  FOR owner,pin IN VALUES
    ('gridex_e66_intake.due_mixed_worker_members_v1(gridex_e66_intake.work,uuid,timestamptz)'::regprocedure,
      '8806f8642f491495e320dea2393896b1f48b5419354cc1fe9db7a8813ef7bb5d'),
    ('public.gridex_step_mixed_e66_worker_v1(uuid,text,uuid,uuid,text,uuid,text,uuid,uuid,jsonb)'::regprocedure,
      '61e9017e7beb5fca7d80554b91601e04fe1b497e4fc40c8429917e7a9a9a88bd'),
    ('public.gridex_finalize_utilts_transaction_ack_v1(uuid,text,uuid,text,text,uuid,uuid,uuid)'::regprocedure,
      '9546b69c6b6e01aa7f94a649f3bffcaccb6ece1c3bd916b33a5ebf803c70450b')
  LOOP
    SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'
      INTO STRICT original,definition,metadata FROM pg_proc p WHERE p.oid=owner;
    IF encode(sha256(convert_to(original,'UTF8')),'hex')<>pin
    THEN RAISE EXCEPTION 'mixed_grid_area_owner_source_changed: %',owner; END IF;

    CASE owner::oid
      WHEN 'gridex_e66_intake.due_mixed_worker_members_v1(gridex_e66_intake.work,uuid,timestamptz)'::regprocedure::oid THEN
        candidate:=original||due;
      WHEN 'public.gridex_step_mixed_e66_worker_v1(uuid,text,uuid,uuid,text,uuid,text,uuid,uuid,jsonb)'::regprocedure::oid THEN
        candidate:=replace(original,'    IF candidate.rejected THEN',claim||'    IF candidate.rejected THEN');
        candidate:=replace(candidate,'  IF EXISTS (SELECT FROM gridex_e66_intake.mixed_e50_attempts a',
          delegate||'  IF EXISTS (SELECT FROM gridex_e66_intake.mixed_e50_attempts a');
      ELSE
        candidate:=replace(original,$old$ OR p_response_type NOT IN ('positive_aperak','utilts_err')$old$,'');
        candidate:=replace(candidate,E'    ELSE\n    recovery:=',finalize||E'    ELSE\n    recovery:=');
    END CASE;
    EXECUTE replace(definition,original,candidate);
    IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=owner AND to_jsonb(p)-'prosrc'=metadata AND p.prosrc=candidate)
    THEN RAISE EXCEPTION 'mixed_grid_area_owner_metadata_changed: %',owner; END IF;
  END LOOP;
END
$owners$;
COMMIT;
