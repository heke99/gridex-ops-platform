-- Keep the existing technical ACK owner, ACL, mailbox lineage and route locks.
-- A stale or inward-only candidate cannot compete with a current return path.
BEGIN;
DO $upgrade$
DECLARE
  target regprocedure := 'gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)'::regprocedure;
  original text;
  replacement text;
BEGIN
  SELECT prosrc INTO STRICT original FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM
    'e5ded00091d4cf50ff80ef6cc92ca1d352b2b19c7795e9491dcef874950a5fd1' THEN
    RAISE EXCEPTION 'Unexpected technical ACK route selector before profile validity upgrade';
  END IF;
  replacement := replace(original,'common_basis jsonb;', 'common_basis jsonb;checked_at timestamptz;');
  replacement := replace(replacement,' SELECT array_agg(r.id)',E' checked_at:=clock_timestamp();\n SELECT array_agg(r.id)');
  replacement := replace(replacement,' AND p.environment=env AND p.is_enabled',
    $predicate$ AND (p.direction IS NULL OR p.direction='outbound')
  AND (p.valid_from IS NULL OR p.valid_from<=checked_at)
  AND (p.valid_to IS NULL OR p.valid_to>checked_at)
  AND p.environment=env AND p.is_enabled$predicate$);
  EXECUTE replace(pg_get_functiondef(target),original,replacement);
  IF (SELECT prosrc FROM pg_proc WHERE oid=target) IS DISTINCT FROM replacement THEN
    RAISE EXCEPTION 'Technical ACK route selector upgrade did not match';
  END IF;
END $upgrade$;

-- A previously rendered reply can be repaired or queued after its original
-- profile has expired. Lock the actual message and profile before reading time.
CREATE FUNCTION gridex_ediel_technical_ack.guard_queue_profile_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $queue$
DECLARE
  m public.ediel_messages%ROWTYPE;
  p public.ediel_route_profiles%ROWTYPE;
  checked_at timestamptz;
BEGIN
  -- Do not roll back an SMTP observation or a batch recovery when the
  -- same attempt is returned to the queue. Dispatch rechecks the profile.
  IF TG_OP='UPDATE' AND NEW.status='queued' AND OLD.status IN ('sending','delivery_uncertain')
     AND NEW.ediel_message_id IS NOT DISTINCT FROM OLD.ediel_message_id
     AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id
     AND NEW.environment IS NOT DISTINCT FROM OLD.environment
     AND NEW.route_profile_id IS NOT DISTINCT FROM OLD.route_profile_id
     AND NEW.id=OLD.id AND OLD.current_send_attempt_id IS NOT NULL
     AND NEW.current_send_attempt_id=OLD.current_send_attempt_id THEN
    RETURN NEW;
  END IF;
  -- The existing tenant and snapshot triggers still enforce the message
  -- contract for every family. Only lock the additional ACK rows here.
  SELECT * INTO m FROM public.ediel_messages
    WHERE id=NEW.ediel_message_id AND company_id=NEW.company_id
      AND (message_family IN ('CONTRL','APERAK','UTILTS_ERR')
        OR (message_family='UTILTS' AND message_code='ERR')) FOR SHARE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO p FROM public.ediel_route_profiles
    WHERE id=m.route_profile_id AND company_id=m.company_id
      AND communication_route_id=m.communication_route_id AND environment=m.environment FOR SHARE;
  IF NOT FOUND OR m.direction IS DISTINCT FROM 'outbound'
      OR NEW.environment IS DISTINCT FROM m.environment
      OR NEW.route_profile_id IS DISTINCT FROM m.route_profile_id
      OR p.is_enabled IS NOT TRUE OR p.is_active IS FALSE
      OR (p.direction IS NOT NULL AND p.direction<>'outbound') THEN
    RAISE EXCEPTION 'ediel_ack_route_profile_scope_mismatch' USING ERRCODE='23514';
  END IF;
  checked_at:=clock_timestamp();
  IF p.valid_from>checked_at OR p.valid_to<=checked_at THEN
    RAISE EXCEPTION 'ediel_ack_route_profile_scope_mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $queue$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.guard_queue_profile_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_outbox_reply_profile_admission
AFTER INSERT OR UPDATE OF status, ediel_message_id, company_id, route_profile_id, environment
ON public.ediel_outbox FOR EACH ROW WHEN (NEW.status IN ('prepared','queued'))
EXECUTE FUNCTION gridex_ediel_technical_ack.guard_queue_profile_v1();
COMMIT;
