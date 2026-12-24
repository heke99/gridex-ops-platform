-- r4456: 13.1, NY.48, NY.49, NY.52, KQ7
-- A short worker reservation is independent of the acknowledgement timer.
BEGIN;
CREATE TABLE gridex_received_sources.area_reply_attempts (
  company_id uuid NOT NULL,
  review_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  token uuid,
  tried_at timestamptz NOT NULL,
  FOREIGN KEY(company_id,review_id) REFERENCES public.ediel_rule_reviews(company_id,id) ON DELETE CASCADE
);
ALTER TABLE gridex_received_sources.area_reply_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.area_reply_attempts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.area_reply_attempts FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX ediel_open_area_reply_idx ON public.ediel_rule_reviews (due_at,id)
  WHERE rule_id='KQ7' AND subject_type='held_reply' AND status IN ('action_required','late')
    AND outcome->>'result'='held_area_reply';

CREATE FUNCTION public.gridex_claim_area_replies_v1(p_actor_user_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  WITH candidates AS MATERIALIZED (
    SELECT r.id,r.company_id,r.environment,r.due_at,m.id AS message_id,s.payload_hash,
      EXISTS(SELECT FROM public.ediel_messages a WHERE a.company_id=m.company_id AND a.environment=m.environment
        AND a.related_message_id=m.id AND a.direction='outbound' AND a.message_family='APERAK') AS answered
    FROM public.ediel_rule_reviews r
    JOIN public.ediel_messages m ON m.company_id=r.company_id AND m.environment=r.environment
      AND m.id=CASE WHEN r.input_refs->>'edielMessageId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        THEN (r.input_refs->>'edielMessageId')::uuid END AND r.subject_key=m.id::text||':area'
    JOIN gridex_received_sources.sources s ON s.company_id=m.company_id AND s.environment=m.environment
      AND s.source_message_id=m.id AND s.message_code='Z04' AND s.origin='database_insert'
      AND s.source_received_at=m.message_received_at AND s.raw_payload=m.raw_payload
    LEFT JOIN gridex_received_sources.area_reply_attempts w ON w.company_id=r.company_id AND w.review_id=r.id
    WHERE r.rule_id='KQ7' AND r.subject_type='held_reply' AND r.status IN ('action_required','late')
      AND r.outcome->>'result'='held_area_reply' AND r.input_refs->>'heldReason'='last_resort_area_undecided'
      AND m.direction='inbound' AND m.message_standard='edifact' AND m.message_family='PRODAT'
      AND m.message_code='Z04' AND m.status<>'cancelled'
      AND (w.token IS NULL OR w.tried_at<now()-interval '1 minute')
      AND public.gridex_actor_has_company_permission(p_actor_user_id,r.company_id,'communication.write')
      AND public.gridex_actor_has_company_permission(p_actor_user_id,r.company_id,'metering.write')
    ORDER BY w.tried_at NULLS FIRST,r.due_at,r.id LIMIT 10 FOR UPDATE OF r SKIP LOCKED
  ), reserved AS (
    INSERT INTO gridex_received_sources.area_reply_attempts AS w(company_id,review_id,actor_id,token,tried_at)
      SELECT company_id,id,p_actor_user_id,gen_random_uuid(),now() FROM candidates
    ON CONFLICT(review_id) DO UPDATE SET actor_id=excluded.actor_id,token=excluded.token,tried_at=excluded.tried_at
      WHERE w.company_id=excluded.company_id AND (w.token IS NULL OR w.tried_at<now()-interval '1 minute')
    RETURNING *
  )
  SELECT coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('token',w.token) ORDER BY c.due_at,c.id),'[]'::jsonb)
  FROM candidates c JOIN reserved w ON (w.company_id,w.review_id)=(c.company_id,c.id)
$fn$;

-- Close only the area review. The handover task and transport clock have their own completion conditions.
CREATE FUNCTION public.gridex_finish_area_reply_v1(p_company_id uuid,p_actor_user_id uuid,p_review_id uuid,p_token uuid,p_message_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE reply uuid; rejection jsonb;
BEGIN
  PERFORM FROM public.ediel_rule_reviews r WHERE r.company_id=p_company_id AND r.id=p_review_id
    AND r.rule_id='KQ7' AND r.subject_type='held_reply' AND r.subject_key=p_message_id::text||':area'
    AND r.input_refs->>'edielMessageId'=p_message_id::text AND r.outcome->>'result'='held_area_reply'
    AND r.input_refs->>'heldReason'='last_resort_area_undecided' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE gridex_received_sources.area_reply_attempts SET token=NULL WHERE company_id=p_company_id AND review_id=p_review_id
    AND actor_id=p_actor_user_id AND token=p_token;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT a.id, CASE WHEN a.ack_outcome='negative' THEN gridex_utilts_binding.wire_tokens_v1(a.raw_payload) END
  INTO reply,rejection
  FROM public.ediel_rule_reviews r
  JOIN gridex_received_sources.sources s ON s.company_id=r.company_id AND s.environment=r.environment
    AND s.source_message_id=p_message_id AND s.message_code='Z04'
  JOIN gridex_ediel_ack_replay.creation_receipts c ON c.company_id=s.company_id AND c.environment=s.environment
    AND c.source_message_id=s.source_message_id AND c.source_payload_hash=s.payload_hash AND c.family='APERAK'
  JOIN public.ediel_messages a ON a.id=c.ack_message_id AND a.related_message_id=s.source_message_id
    AND a.company_id=c.company_id AND a.environment=c.environment AND a.message_family=c.family AND a.direction='outbound'
    AND a.source_operation_id=c.source_operation_id AND a.status<>'cancelled' AND a.ack_outcome=c.outcome AND c.ack_payload_hash=encode(sha256(convert_to(a.raw_payload,'UTF8')),'hex')
  WHERE r.id=p_review_id AND r.company_id=p_company_id AND r.status IN ('action_required','late')
    AND (a.message_sent_at IS NOT NULL OR EXISTS (SELECT FROM public.ediel_outbox o WHERE o.company_id=a.company_id
      AND o.environment=a.environment AND o.ediel_message_id=a.id AND o.status IN ('queued','sending')))
    AND NOT EXISTS (SELECT FROM public.ediel_messages other WHERE other.company_id=a.company_id AND other.environment=a.environment
      AND other.related_message_id=p_message_id AND other.message_family='APERAK' AND other.direction='outbound' AND other.id<>a.id)
  FOR SHARE OF a;
  IF reply IS NULL THEN RETURN false; END IF;
  PERFORM public.gridex_ediel_rule_review_act_v1(p_company_id,p_actor_user_id,p_review_id,'resolve',
    jsonb_build_object('note','Områdesfrågan är avgjord. APERAK är köat eller sänt.','reference',reply));
  -- A wholly rejected notice leaves no supply to register. Preserve a partly
  -- accepted handover and any task that the operator has already changed.
  IF EXISTS (SELECT FROM jsonb_array_elements(rejection) x WHERE x->>'tag'='ERC')
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(rejection) x WHERE x->>'tag'='ERC'
      AND coalesce(x#>>'{elements,1,0}','') IN ('','100')) THEN
    UPDATE public.customer_operation_tasks t
       SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id
     WHERE t.company_id=p_company_id AND t.task_type='last_resort_notice' AND t.status='open'
       AND t.metadata->>'lastResortTaskKey'='notice:'||p_message_id AND t.metadata->>'lastResortMessageId'=p_message_id::text
       AND t.metadata->>'createdBy'='last_resort_supply'
       AND t.title=t.metadata#>>'{receptionWritten,title}' AND t.description=t.metadata#>>'{receptionWritten,description}';
  END IF;
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_claim_area_replies_v1(uuid),public.gridex_finish_area_reply_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_area_replies_v1(uuid),public.gridex_finish_area_reply_v1(uuid,uuid,uuid,uuid,uuid) TO service_role;
COMMIT;
