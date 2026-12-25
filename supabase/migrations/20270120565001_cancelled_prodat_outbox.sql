-- r4456: 12.6
-- Both transport journals call this guard inside prepare and enter, only for a
-- new handoff. Observation, release and reading an existing receipt stay open.
CREATE OR REPLACE FUNCTION gridex_ediel_transport.require_prodat_not_cancelled_v1(c uuid, mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
DECLARE current_status text;
BEGIN
  SELECT m.status INTO current_status FROM public.ediel_messages m
    WHERE m.company_id=c AND m.id=mid AND m.direction='outbound' AND m.message_family='PRODAT'
      AND m.message_code NOT IN ('Z13','Z18') FOR SHARE;
  IF current_status='cancelled' THEN
    RAISE EXCEPTION 'ediel_transport_prodat_cancelled' USING ERRCODE='23514';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.require_prodat_not_cancelled_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the existing readiness decision, including the disabled state.
DO $patch$
DECLARE
  target regprocedure := 'gridex_ediel_readiness.require_new_business_v1(uuid,uuid,text)'::regprocedure;
  before_hash text := '974180b7032757e1b737d3206a5b997bbc82629070f8eb2d2e2de629288f5a6a';
  after_hash text := '2eb635305414e21abf870fd856ba829a37cd48eb0c45cff623843a9f3a47f7e9';
  actual text;
BEGIN
  SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') INTO STRICT actual FROM pg_proc WHERE oid=target;
  IF actual=after_hash THEN RETURN; END IF;
  IF actual<>before_hash THEN RAISE EXCEPTION 'Unexpected transport guard before cancellation check'; END IF;
  EXECUTE replace(pg_get_functiondef(target),E'BEGIN\n IF NOT gridex_ediel_readiness.',
    E'BEGIN\n PERFORM gridex_ediel_transport.require_prodat_not_cancelled_v1(p_company_id,p_message_id);\n IF NOT gridex_ediel_readiness.');
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM after_hash
    THEN RAISE EXCEPTION 'Unexpected transport guard after cancellation check'; END IF;
END $patch$;

-- Serialize on the same message row as the handoff. Never turn a started,
-- uncertain or already delivered message into an unsent cancellation.
CREATE OR REPLACE FUNCTION gridex_ediel_transport.cancel_prodat_outbox_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'ediel_prodat_cancellation_read_committed_required' USING ERRCODE='25000';
  END IF;
  -- A worker can already hold its row when it tries to enter. Do not wait
  -- for it while holding the message lock in the reverse order.
  PERFORM FROM public.ediel_outbox o WHERE o.company_id=OLD.company_id AND o.environment=OLD.environment
    AND o.ediel_message_id=OLD.id ORDER BY o.id FOR UPDATE NOWAIT;
  IF OLD.status IN ('provider_accepted','sent','delivered','acknowledged','validated','delivery_uncertain','dispatching')
    OR OLD.message_sent_at IS NOT NULL OR gridex_service_permission.message_may_have_left_v1(OLD.company_id,OLD.id)
    OR gridex_ediel_transport.uncertain_delivery_at_v1(OLD.company_id,OLD.id) IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_prodat_cancellation_transport_started' USING ERRCODE='23514';
  END IF;
  UPDATE public.ediel_outbox SET status='superseded',locked_at=NULL,locked_by=NULL,
    last_error='ediel_transport_prodat_cancelled',updated_at=clock_timestamp(),updated_by=NEW.updated_by
    WHERE company_id=OLD.company_id AND ediel_message_id=OLD.id AND environment=OLD.environment
      AND sent_at IS NULL AND status IN ('draft','prepared','queued','sending','failed','blocked','blocked_tenant_state');
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.cancel_prodat_outbox_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER cancel_prodat_outbox AFTER UPDATE OF status ON public.ediel_messages
FOR EACH ROW WHEN (OLD.direction='outbound' AND OLD.message_family='PRODAT' AND OLD.message_code NOT IN ('Z13','Z18')
  AND OLD.status IS DISTINCT FROM 'cancelled' AND NEW.status='cancelled')
EXECUTE FUNCTION gridex_ediel_transport.cancel_prodat_outbox_v1();

-- Check late enqueues and worker closure. Never rewrite a batch claim's RETURNING row.
CREATE OR REPLACE FUNCTION gridex_ediel_transport.guard_cancelled_prodat_outbox_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
DECLARE current_status text;
BEGIN
  SELECT m.status INTO current_status FROM public.ediel_messages m
    WHERE m.id=NEW.ediel_message_id AND m.company_id=NEW.company_id AND m.environment=NEW.environment
      AND m.direction='outbound' AND m.message_family='PRODAT' AND m.message_code NOT IN ('Z13','Z18') FOR SHARE;
  IF current_status='cancelled' THEN
    IF NEW.sent_at IS NOT NULL OR gridex_service_permission.message_may_have_left_v1(NEW.company_id,NEW.ediel_message_id)
      OR gridex_ediel_transport.uncertain_delivery_at_v1(NEW.company_id,NEW.ediel_message_id) IS NOT NULL THEN
      RAISE EXCEPTION 'ediel_prodat_cancellation_transport_started' USING ERRCODE='23514';
    END IF;
    NEW.status:='superseded';
    NEW.last_error:='ediel_transport_prodat_cancelled';
    NEW.locked_at:=NULL;
    NEW.locked_by:=NULL;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.guard_cancelled_prodat_outbox_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_cancelled_prodat_outbox BEFORE INSERT OR UPDATE OF status, ediel_message_id ON public.ediel_outbox
FOR EACH ROW WHEN (NEW.status IN ('draft','prepared','queued') OR
  (NEW.status='superseded' AND NEW.last_error='ediel_transport_prodat_cancelled'))
EXECUTE FUNCTION gridex_ediel_transport.guard_cancelled_prodat_outbox_v1();
