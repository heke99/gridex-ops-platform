-- OPS-1711-54: a journal outcome for "transport verified (accepted receipt exists) but a local follow-up step failed". It is distinct
-- from delivery_uncertain (outcome unknown): the message HAS been accepted, so nothing is ever retried and the case needs reconciliation.
-- Only the allowed outcome list of the batch note owner is extended; the function is otherwise byte-identical to its current definition.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
CREATE OR REPLACE FUNCTION public.gridex_note_ediel_outbox_batch_v1(p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  rid uuid:=(p_event->>'runId')::uuid;
  batch gridex_ediel_outbox_batches.runs;
  kind text:=p_event->>'kind';
  oid uuid:=(p_event->>'outboxId')::uuid;
  aid uuid:=(p_event->>'attemptId')::uuid;
  count_ready bigint;
  recovered bigint;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role'
     OR jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR rid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='ediel_outbox_batch_service_required';
  END IF;
  IF kind='start' THEN
    INSERT INTO gridex_ediel_outbox_batches.runs(id,actor_user_id,company_id,environment,dispatch_fence_version)
    VALUES(rid,(p_event->>'actorUserId')::uuid,(p_event->>'companyId')::uuid,p_event->>'environment',
      CASE WHEN p_event->'dispatchFenceVersion'='1'::jsonb THEN 1 END);
    RETURN jsonb_build_object('runId',rid);
  END IF;
  SELECT * INTO STRICT batch FROM gridex_ediel_outbox_batches.runs WHERE id=rid FOR UPDATE;
  IF batch.finished_at IS NOT NULL THEN RAISE EXCEPTION 'ediel_outbox_batch_closed'; END IF;

  IF kind='recover_unstarted' THEN
    recovered:=gridex_ediel_outbox_batches.recover_unstarted_v1(rid);
    UPDATE gridex_ediel_outbox_batches.runs
    SET recovered_unstarted_count=recovered_unstarted_count+recovered
    WHERE id=rid;
  ELSIF kind IN ('release_prepared','requeue_prepared') THEN
    recovered:=gridex_ediel_outbox_batches.advance_prepared_v1(rid,kind);
  ELSIF kind='dispatch' THEN
    PERFORM 1 FROM public.ediel_outbox o
    JOIN gridex_ediel_outbox_batches.items a ON a.outbox_id=o.id AND a.attempt_id=o.current_send_attempt_id
    WHERE o.id=oid AND a.run_id=rid AND a.attempt_id=aid AND a.worker_id=p_event->>'workerId'
      AND o.company_id IS NOT DISTINCT FROM a.company_id AND o.environment=a.environment
      AND o.status='sending' AND o.locked_by=a.worker_id AND o.locked_at=a.started_at
      AND o.locked_at>clock_timestamp()-interval '10 minutes'
      AND o.sent_at IS NULL AND a.outcome IS NULL AND a.dispatch_started_at IS NULL
    FOR UPDATE OF o;
    IF batch.dispatch_fence_version IS DISTINCT FROM 1 OR NOT FOUND THEN
      RAISE EXCEPTION 'ediel_outbox_batch_dispatch_not_available' USING ERRCODE='55000';
    END IF;
    UPDATE gridex_ediel_outbox_batches.items
    SET dispatch_started_at=clock_timestamp()
    WHERE run_id=rid AND outbox_id=oid AND attempt_id=aid AND worker_id=p_event->>'workerId'
      AND dispatch_started_at IS NULL AND outcome IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_outbox_batch_dispatch_not_available' USING ERRCODE='55000'; END IF;
  ELSIF kind='outcome' THEN
    IF coalesce(p_event->>'status','') NOT IN('sent','failed','blocked','delivery_uncertain','dependency_held','local_projection_held','released_unstarted','transport_verified_local_followup_failed')
      OR (p_event ? 'delivery' AND coalesce(p_event->>'delivery','') NOT IN('new_acceptance','repaired_projection')) THEN
      RAISE EXCEPTION 'ediel_outbox_batch_bad_outcome';
    END IF;
    UPDATE gridex_ediel_outbox_batches.items SET outcome=p_event->>'status',delivery=p_event->>'delivery',finished_at=clock_timestamp()
    WHERE run_id=rid AND outbox_id=oid AND attempt_id=aid AND worker_id=p_event->>'workerId' AND outcome IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_outbox_batch_item_missing'; END IF;
  ELSIF kind='finish' THEN
    SELECT count(*) INTO count_ready FROM public.ediel_outbox
    WHERE status IN('queued','prepared')
      AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
      AND (batch.company_id IS NULL OR company_id=batch.company_id)
      AND (batch.environment IS NULL OR environment=batch.environment)
      AND NOT gridex_ediel_outbox_claim.actorless_reserved_v1(id);
    UPDATE gridex_ediel_outbox_batches.runs SET finished_at=clock_timestamp(),stop_code=p_event->>'reason',remaining_ready=count_ready WHERE id=rid;
  ELSE
    RAISE EXCEPTION 'ediel_outbox_batch_bad_event';
  END IF;
  RETURN jsonb_build_object('runId',rid,'remainingReady',count_ready,'recoveredUnstarted',recovered);
END
$function$;
