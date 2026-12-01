-- OPS-1811-16 (RFC 5321): an explicit, durably observed SMTP 4xx is a transient refusal. The
-- server did not take the message, so the outbox may safely try again after a backoff. 5xx stays
-- a permanent refusal (failed in the worker); only an unknown outcome is delivery_uncertain.
--  * observe: a worker-owned attempt whose journal holds a 4xx reply (and no accepted/rejected
--    recipients) is scheduled: one immutable row per attempt, not_before = observed_at +
--    1 min * 2^(n-1) (max 1 h); the outbox lease is released to 'queued' in the same transaction.
--    After 5 transient refusals the receipt says transientRefusalExhausted (worker: failed).
--  * claim fence: a queued row with an unconsumed, not yet due refusal is not moved to 'sending'.
--  * prepare: only a due refusal of the observed reservation, the same claimed outbox lease and an
--    identical sealed binding releases the old reservation, in one transaction with the new
--    prepare; the refusal is consumed only when the canonical owner lets that prepare proceed.
-- Messages under the owner-qualified LOCAL wait policy keep their own path unchanged.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $transient_prerequisites$
BEGIN
  IF to_regprocedure('gridex_ediel_transport.mutate_v1(jsonb)') IS NULL
     OR to_regprocedure('gridex_ediel_local_wait.delegate_transport_v1(jsonb)') IS NULL
     OR to_regclass('gridex_ediel_transport.attempts') IS NULL
     OR to_regclass('gridex_ediel_transport.reservations') IS NULL THEN
    RAISE EXCEPTION 'ediel_transient_refusal_prerequisites_missing';
  END IF;
END
$transient_prerequisites$;

CREATE TABLE gridex_ediel_transport.transient_refusals_v1(
  attempt_id uuid PRIMARY KEY REFERENCES gridex_ediel_transport.attempts(id) ON DELETE RESTRICT,
  message_id uuid NOT NULL REFERENCES public.ediel_messages(id) ON DELETE RESTRICT,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  outbox_id uuid NOT NULL REFERENCES public.ediel_outbox(id) ON DELETE RESTRICT,
  smtp_code integer NOT NULL CHECK (smtp_code BETWEEN 400 AND 499),
  retry_number integer NOT NULL CHECK (retry_number BETWEEN 1 AND 5),
  observed_at timestamptz NOT NULL,
  not_before timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (not_before > observed_at),
  UNIQUE (message_id, retry_number)
);
CREATE INDEX transient_refusals_v1_outbox_open_idx ON gridex_ediel_transport.transient_refusals_v1(outbox_id) WHERE consumed_at IS NULL;
ALTER TABLE gridex_ediel_transport.transient_refusals_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_transport.transient_refusals_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_transport.transient_refusal_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'transient_refusal_history_delete_denied' USING ERRCODE='55000'; END IF;
  IF (to_jsonb(NEW)-'consumed_at') IS DISTINCT FROM (to_jsonb(OLD)-'consumed_at')
     OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'transient_refusal_observation_immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER transient_refusal_immutable BEFORE UPDATE OR DELETE ON gridex_ediel_transport.transient_refusals_v1
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_transport.transient_refusal_immutable_v1();

-- Backoff: 1 min, 2, 4, 8, 16 min ... never above 1 h.
CREATE FUNCTION gridex_ediel_transport.transient_refusal_due_v1(p_observed timestamptz, p_retry integer) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT p_observed + least(make_interval(mins=>power(2,greatest(p_retry,1)-1)::integer), interval '1 hour')
$$;

-- Observe side: schedule a durably observed 4xx of a worker-owned attempt. Returns the receipt
-- fragment ({} when the attempt is not an eligible transient refusal).
CREATE FUNCTION gridex_ediel_transport.schedule_transient_refusal_v1(p_attempt_id uuid, p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_ediel_transport.attempts%rowtype; o public.ediel_outbox%rowtype;
  t gridex_ediel_transport.transient_refusals_v1%rowtype; n integer; code integer;
BEGIN
  SELECT * INTO a FROM gridex_ediel_transport.attempts WHERE id=p_attempt_id AND message_id=p_message_id FOR SHARE;
  IF NOT FOUND OR a.classification IS DISTINCT FROM 'explicit_negative' OR a.entered_at IS NULL OR a.observed_at IS NULL
     OR jsonb_typeof(a.provider_result#>'{error,responseCode}') IS DISTINCT FROM 'number'
     OR (a.provider_result#>>'{error,responseCode}') !~ '^4[0-9][0-9]$'
     OR a.provider_result ? 'accepted' OR a.provider_result ? 'rejected'
     OR a.owner->>'kind' IS DISTINCT FROM 'worker' THEN
    RETURN '{}'::jsonb;
  END IF;
  code := (a.provider_result#>>'{error,responseCode}')::integer;
  SELECT * INTO t FROM gridex_ediel_transport.transient_refusals_v1 WHERE attempt_id=a.id;
  IF FOUND THEN
    -- Idempotent replay of the same observation.
    RETURN jsonb_build_object('transientRefusal', jsonb_build_object('version',1,'attemptId',a.id,'messageId',a.message_id,
      'outboxId',t.outbox_id,'smtpCode',t.smtp_code,'retryNumber',t.retry_number,'observedAt',t.observed_at,'notBefore',t.not_before));
  END IF;
  SELECT * INTO o FROM public.ediel_outbox
   WHERE id=(a.owner->>'outboxId')::uuid AND company_id=a.company_id AND environment=a.environment AND ediel_message_id=a.message_id
   FOR UPDATE;
  IF NOT FOUND OR o.status<>'sending' OR o.sent_at IS NOT NULL
     OR o.current_send_attempt_id::text IS DISTINCT FROM a.owner->>'sendAttemptId' OR o.locked_by IS DISTINCT FROM a.owner->>'workerId' THEN
    RETURN '{}'::jsonb;
  END IF;
  SELECT count(*)+1 INTO n FROM gridex_ediel_transport.transient_refusals_v1 WHERE message_id=a.message_id;
  IF n > 5 THEN
    RETURN jsonb_build_object('transientRefusalExhausted', jsonb_build_object('version',1,'attemptId',a.id,'messageId',a.message_id,'smtpCode',code));
  END IF;
  INSERT INTO gridex_ediel_transport.transient_refusals_v1(attempt_id,message_id,company_id,environment,outbox_id,smtp_code,retry_number,observed_at,not_before)
  VALUES(a.id,a.message_id,a.company_id,a.environment,o.id,code,n,a.observed_at,gridex_ediel_transport.transient_refusal_due_v1(a.observed_at,n))
  RETURNING * INTO t;
  UPDATE public.ediel_outbox SET status='queued', locked_at=NULL, locked_by=NULL,
         last_error='ediel_smtp_transient_refusal_retry_wait', updated_at=clock_timestamp()
   WHERE id=o.id AND status='sending' AND current_send_attempt_id=o.current_send_attempt_id AND locked_by=o.locked_by;
  IF NOT FOUND THEN RAISE EXCEPTION 'transient_refusal_lease_lost' USING ERRCODE='55000'; END IF;
  RETURN jsonb_build_object('transientRefusal', jsonb_build_object('version',1,'attemptId',a.id,'messageId',a.message_id,
    'outboxId',o.id,'smtpCode',code,'retryNumber',n,'observedAt',t.observed_at,'notBefore',t.not_before));
END $$;

-- Prepare side: release the observed reservation only for a due, unconsumed transient refusal of
-- the same message, the currently claimed lease of the same outbox and an identical sealed binding.
-- Returns the released attempt id, or NULL when nothing is released.
CREATE FUNCTION gridex_ediel_transport.release_transient_refusal_v1(p_input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE mid uuid := (p_input->>'messageId')::uuid; r gridex_ediel_transport.reservations%rowtype;
  t gridex_ediel_transport.transient_refusals_v1%rowtype; a gridex_ediel_transport.attempts%rowtype; o public.ediel_outbox%rowtype;
  keys constant text[] := ARRAY['originalHash','payloadHash','payloadLength','routeId','from','to','encoding','mimeMode'];
BEGIN
  SELECT * INTO r FROM gridex_ediel_transport.reservations WHERE message_id=mid FOR UPDATE;
  IF NOT FOUND OR r.state<>'observed' THEN RETURN NULL; END IF;
  SELECT * INTO t FROM gridex_ediel_transport.transient_refusals_v1 WHERE attempt_id=r.attempt_id AND message_id=mid FOR UPDATE;
  IF NOT FOUND OR t.consumed_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT a FROM gridex_ediel_transport.attempts WHERE id=t.attempt_id FOR SHARE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id=t.outbox_id FOR SHARE;
  IF clock_timestamp() < t.not_before
     OR p_input->>'companyId' IS DISTINCT FROM t.company_id::text OR p_input->>'environment' IS DISTINCT FROM t.environment
     OR p_input#>>'{owner,kind}' IS DISTINCT FROM 'worker' OR p_input#>>'{owner,outboxId}' IS DISTINCT FROM t.outbox_id::text
     OR o.status IS DISTINCT FROM 'sending' OR o.sent_at IS NOT NULL
     OR p_input#>>'{owner,sendAttemptId}' IS DISTINCT FROM o.current_send_attempt_id::text
     OR p_input#>>'{owner,workerId}' IS DISTINCT FROM o.locked_by
     OR o.current_send_attempt_id::text IS NOT DISTINCT FROM a.owner->>'sendAttemptId'
     OR a.classification IS DISTINCT FROM 'explicit_negative' OR a.provider_result#>>'{error,responseCode}' IS DISTINCT FROM t.smtp_code::text
     OR (SELECT jsonb_object_agg(k, a.binding->k) FROM unnest(keys) k)
        IS DISTINCT FROM (SELECT jsonb_object_agg(k, (p_input->'binding')->k) FROM unnest(keys) k) THEN
    RAISE EXCEPTION 'transient_refusal_retry_not_authorized' USING ERRCODE='55000';
  END IF;
  UPDATE gridex_ediel_transport.reservations SET state='released' WHERE message_id=mid AND attempt_id=t.attempt_id AND state='observed';
  RETURN t.attempt_id;
END $$;

CREATE FUNCTION gridex_ediel_transport.transient_refusal_mutate_v1(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE action text := p_input->>'action'; mid uuid := (p_input->>'messageId')::uuid;
  aid uuid := (p_input->>'attemptId')::uuid; released uuid; result jsonb;
BEGIN
  IF action='prepare' THEN released := gridex_ediel_transport.release_transient_refusal_v1(p_input); END IF;
  result := gridex_ediel_local_wait.delegate_transport_v1(p_input);
  IF released IS NOT NULL THEN
    -- The new prepare must be admitted by the canonical owner; otherwise everything rolls back.
    IF result->>'proceed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'transient_refusal_retry_prepare_denied' USING ERRCODE='55000'; END IF;
    UPDATE gridex_ediel_transport.transient_refusals_v1 SET consumed_at=clock_timestamp() WHERE attempt_id=released AND consumed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'transient_refusal_retry_already_consumed' USING ERRCODE='55000'; END IF;
  END IF;
  IF action='observe' AND result->>'classification'='explicit_negative' THEN
    result := result || gridex_ediel_transport.schedule_transient_refusal_v1(aid, mid);
  END IF;
  RETURN result;
END $$;

-- Claim fence: a not yet due transient refusal keeps its queued row out of 'sending'.
CREATE FUNCTION gridex_ediel_transport.transient_refusal_outbox_fence_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.status='sending' AND OLD.status IS DISTINCT FROM 'sending' AND EXISTS(
       SELECT FROM gridex_ediel_transport.transient_refusals_v1 t
        WHERE t.outbox_id=OLD.id AND t.consumed_at IS NULL AND clock_timestamp() < t.not_before) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ediel_transient_refusal_outbox_fence BEFORE UPDATE ON public.ediel_outbox
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_transport.transient_refusal_outbox_fence_v1();

REVOKE ALL ON FUNCTION gridex_ediel_transport.transient_refusal_immutable_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_ediel_transport.transient_refusal_due_v1(timestamptz,integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_ediel_transport.schedule_transient_refusal_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_ediel_transport.release_transient_refusal_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_ediel_transport.transient_refusal_mutate_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_ediel_transport.transient_refusal_outbox_fence_v1() FROM PUBLIC, anon, authenticated, service_role;

-- Wire the non-LOCAL branch of the existing wrapper through the transient-refusal owner.
-- Exactly one occurrence of the delegate line is replaced; signature, owner, ACL and the LOCAL
-- policy branch are untouched.
DO $wire$
DECLARE def text; old constant text := 'RETURN gridex_ediel_local_wait.delegate_transport_v1(p_input);
 END IF;';
  new constant text := 'RETURN gridex_ediel_transport.transient_refusal_mutate_v1(p_input);
 END IF;';
  acl_before aclitem[]; acl_after aclitem[];
BEGIN
  SELECT pg_get_functiondef(p.oid), p.proacl INTO def, acl_before FROM pg_proc p WHERE p.oid='gridex_ediel_transport.mutate_v1(jsonb)'::regprocedure;
  IF (length(def)-length(replace(def,old,'')))/length(old) <> 1 THEN
    RAISE EXCEPTION 'ediel_transient_refusal_wrapper_predecessor_changed';
  END IF;
  EXECUTE replace(def,old,new);
  SELECT p.proacl INTO acl_after FROM pg_proc p WHERE p.oid='gridex_ediel_transport.mutate_v1(jsonb)'::regprocedure;
  IF acl_after IS DISTINCT FROM acl_before THEN RAISE EXCEPTION 'ediel_transient_refusal_wrapper_acl_changed'; END IF;
END
$wire$;
