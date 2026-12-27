-- r4456: SV.04, NY.03, TR-05, TR-10. T 24.A rev 7 §1.4 och §4.2.1
-- Ett meddelande som säkert inte har lämnat oss försöks igen av sig självt.
--
-- 1. Nekad anslutning, DNS-fel och avbrott före TLS räknas i försöksjournalerna som säkert osänt.
-- 2. retry_unsent_v1 läser journalen under lås. Är filen säkert osänd köas samma rad om med väntetiden
--    1, 2, 4, 8 och sedan 8 minuter. Kan filen ha lämnat oss ändras inget; då krävs kontakt som förut.
-- 3. Fel i anslutningen försöks tills servern svarar. Andra tillfälliga fel försöks fem gånger.
-- 4. En rad vars körning dog före inträdet köas om i stället för att bli osäker leverans.
-- 5. Varje misslyckad rad, och en rad som väntat på servern tre gånger, ger ett brådskande ärende i
--    bolaget och ett larm. De stängs när meddelandet har sänts eller ersatts.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION gridex_ediel_transport.is_unsent_connection_failure_v1(p_result jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(jsonb_typeof(p_result -> 'error') = 'object'
    AND NOT p_result ? 'accepted' AND NOT p_result ? 'rejected'
    AND p_result ->> 'smtpCode' IS NULL AND p_result ->> 'queueId' IS NULL
    AND p_result #>> '{error,responseCode}' IS NULL AND p_result #>> '{error,response}' IS NULL
    AND ((p_result #>> '{error,phase}' IN ('before_implicit_tls', 'before_provider_call') AND p_result #>> '{error,command}' IS NULL)
      -- Biblioteket slår upp värdnamnet innan det öppnar någon anslutning.
      OR (p_result #>> '{error,code}' = 'EDNS' AND p_result #>> '{error,command}' = 'CONN')), false)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.is_unsent_connection_failure_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE gridex_ediel_transport.unsent_retries_v1 (
  outbox_id uuid PRIMARY KEY REFERENCES public.ediel_outbox(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  send_attempt_id uuid NOT NULL,
  failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 5),
  connection_failures integer NOT NULL DEFAULT 0 CHECK (connection_failures >= 0),
  not_before timestamptz,
  last_error text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX unsent_retries_v1_company_idx ON gridex_ediel_transport.unsent_retries_v1 (company_id);
ALTER TABLE gridex_ediel_transport.unsent_retries_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_transport.unsent_retries_v1 FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE gridex_ediel_transport.unsent_retries_v1 IS
  'Antal misslyckade försök i följd för en utkorgsrad som säkert inte har lämnat oss. Not_before är null när försöken är slut.';

CREATE UNIQUE INDEX customer_operation_tasks_ediel_outbox_unsent_uidx ON public.customer_operation_tasks (company_id, (metadata ->> 'edielMessageId'))
  WHERE task_type = 'ediel_outbox_unsent';
DO $task$
DECLARE previous text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT previous FROM pg_constraint
    WHERE conrelid = 'public.customer_operation_tasks'::regclass AND conname = 'customer_operation_tasks_customer_id_state_check';
  EXECUTE format('ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check,
    ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK ((%s) OR (company_id IS NOT NULL AND task_type = ''ediel_outbox_unsent''
      AND metadata ->> ''source'' IS NOT DISTINCT FROM ''ediel_outbox_unsent'' AND metadata ->> ''edielMessageId'' IS NOT NULL)) NOT VALID', previous);
END $task$;
ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;

-- Ärende per meddelande och ett larm per bolag och miljö.
CREATE FUNCTION gridex_ediel_transport.open_unsent_case_v1(p_outbox public.ediel_outbox, p_waiting boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE open_count integer; heading text; details text;
BEGIN
  IF p_outbox.company_id IS NULL OR p_outbox.ediel_message_id IS NULL OR p_outbox.environment IS NULL THEN RETURN; END IF;
  heading := CASE WHEN p_waiting THEN 'Ediel: meddelandet väntar, e-postservern går inte att nå' ELSE 'Ediel: meddelandet har inte sänts' END;
  details := CASE WHEN p_waiting
    THEN 'Anslutningen till e-postservern har misslyckats flera gånger. Meddelandet är osänt och försöks igen av sig självt. Kontakta driften om felet består.'
    ELSE 'Sändningen misslyckades och försöks inte igen av sig själv. Läs felet på raden i utkorgen, rätta orsaken och köa meddelandet på nytt.' END;
  INSERT INTO public.customer_operation_tasks AS t (company_id, task_type, status, priority, title, description, metadata)
  VALUES (p_outbox.company_id, 'ediel_outbox_unsent', 'open', 'urgent', heading, details, jsonb_build_object('source', 'ediel_outbox_unsent',
    'edielMessageId', p_outbox.ediel_message_id, 'outboxId', p_outbox.id, 'environment', p_outbox.environment, 'messageFamily', p_outbox.message_family))
  ON CONFLICT (company_id, (metadata ->> 'edielMessageId')) WHERE task_type = 'ediel_outbox_unsent' DO UPDATE
    SET status = CASE WHEN t.status IN ('open', 'in_progress', 'blocked', 'action_required') THEN t.status ELSE 'open' END, resolved_at = NULL,
        title = excluded.title, description = excluded.description, metadata = excluded.metadata, updated_at = clock_timestamp();
  SELECT count(*) INTO open_count FROM public.customer_operation_tasks t WHERE t.company_id = p_outbox.company_id
    AND t.task_type = 'ediel_outbox_unsent' AND t.status IN ('open', 'in_progress', 'blocked', 'action_required') AND t.metadata ->> 'environment' = p_outbox.environment;
  PERFORM public.gridex_raise_ediel_drift_alarm_v1(p_outbox.company_id, p_outbox.environment, 'outbox_unsent', 'utkorg', 'critical',
    CASE WHEN open_count = 1 THEN '1 utgående Ediel-meddelande är inte sänt.' ELSE open_count || ' utgående Ediel-meddelanden är inte sända.' END,
    jsonb_build_object('count', open_count), clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.open_unsent_case_v1(public.ediel_outbox, boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_transport.unsent_case_tg_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF NEW.status = 'failed' THEN
    -- De här felen har redan ett eget ärende med sin åtgärd.
    IF coalesce(NEW.last_error, '') !~ 'prodat_edition_expired|ediel_permission_(termination|correction)_date_not_today' THEN
      PERFORM gridex_ediel_transport.open_unsent_case_v1(NEW, false);
    END IF;
    RETURN NULL;
  END IF;
  DELETE FROM gridex_ediel_transport.unsent_retries_v1 WHERE outbox_id = NEW.id;
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = clock_timestamp(), updated_at = clock_timestamp(),
      metadata = t.metadata || jsonb_build_object('closedBy', 'ediel_outbox_' || NEW.status)
    WHERE t.company_id = NEW.company_id AND t.metadata ->> 'edielMessageId' = NEW.ediel_message_id::text AND t.task_type = 'ediel_outbox_unsent'
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');
  IF FOUND AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = NEW.company_id
      AND t.task_type = 'ediel_outbox_unsent' AND t.status IN ('open', 'in_progress', 'blocked', 'action_required') AND t.metadata ->> 'environment' = NEW.environment) THEN
    UPDATE public.ediel_drift_alarms a SET status = 'resolved', resolved_at = clock_timestamp()
      WHERE a.company_id = NEW.company_id AND a.environment = NEW.environment AND a.alarm_kind = 'outbox_unsent' AND a.status = 'open';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.unsent_case_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_outbox_unsent_case AFTER UPDATE OF status ON public.ediel_outbox
  FOR EACH ROW WHEN (new.status IS DISTINCT FROM old.status AND new.status IN ('failed', 'sent', 'superseded'))
  EXECUTE FUNCTION gridex_ediel_transport.unsent_case_tg_v1();

DO $kind$
DECLARE previous text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO STRICT previous FROM pg_constraint
    WHERE conrelid = 'public.ediel_drift_alarms'::regclass AND conname = 'ediel_drift_alarms_alarm_kind_check';
  EXECUTE format('ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check,
    ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK ((%s) OR alarm_kind = ''outbox_unsent'')', previous);
END $kind$;

-- Svar: queued, failed, busy (försök senare), may_have_left (kontakt krävs), not_owned eller local_policy.
-- Arbetaren väntar på låsen i journalens ordning. Köhämtningen håller redan utkorgsraden och väntar därför aldrig.
CREATE FUNCTION gridex_ediel_transport.retry_unsent_v1(p_outbox_id uuid, p_send_attempt_id uuid, p_worker_id text, p_error text, p_wait boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  o public.ediel_outbox%ROWTYPE; g gridex_ediel_transport.reservations%ROWTYPE; a gridex_ediel_transport.attempts%ROWTYPE;
  h gridex_outbound_dispatch.reservations%ROWTYPE; ha gridex_outbound_dispatch.attempts%ROWTYPE; r gridex_ediel_transport.unsent_retries_v1%ROWTYPE;
  has_generic boolean; has_sealed boolean; connection boolean := false; n integer; due timestamptz; outcome text;
BEGIN
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id;
  IF NOT FOUND OR o.company_id IS NULL OR o.ediel_message_id IS NULL OR p_send_attempt_id IS NULL THEN RETURN jsonb_build_object('state', 'not_owned'); END IF;
  IF EXISTS (SELECT FROM gridex_ediel_local_wait.policies_v1 WHERE message_id = o.ediel_message_id) THEN RETURN jsonb_build_object('state', 'local_policy'); END IF;
  IF p_wait THEN
    PERFORM FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = o.company_id FOR UPDATE;
    PERFORM FROM gridex_outbound_dispatch.originals WHERE message_id = o.ediel_message_id FOR UPDATE;
    SELECT * INTO h FROM gridex_outbound_dispatch.reservations WHERE message_id = o.ediel_message_id FOR UPDATE;
    has_sealed := FOUND;
    SELECT * INTO g FROM gridex_ediel_transport.reservations WHERE message_id = o.ediel_message_id FOR UPDATE;
    has_generic := FOUND;
  ELSE
    PERFORM FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = o.company_id FOR UPDATE NOWAIT;
    PERFORM FROM gridex_outbound_dispatch.originals WHERE message_id = o.ediel_message_id FOR UPDATE NOWAIT;
    SELECT * INTO h FROM gridex_outbound_dispatch.reservations WHERE message_id = o.ediel_message_id FOR UPDATE NOWAIT;
    has_sealed := FOUND;
    SELECT * INTO g FROM gridex_ediel_transport.reservations WHERE message_id = o.ediel_message_id FOR UPDATE NOWAIT;
    has_generic := FOUND;
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id FOR UPDATE;
  IF o.status IS DISTINCT FROM 'sending' OR o.sent_at IS NOT NULL OR o.current_send_attempt_id IS DISTINCT FROM p_send_attempt_id
     OR o.locked_by IS DISTINCT FROM p_worker_id THEN
    RETURN jsonb_build_object('state', 'not_owned');
  END IF;
  -- Journalen avgör, inte felet som arbetaren såg. Ett inträde utan sparat utfall är alltid osäkert.
  IF gridex_ediel_transport.uncertain_delivery_at_v1(o.company_id, o.ediel_message_id) IS NOT NULL THEN
    RETURN jsonb_build_object('state', 'may_have_left');
  END IF;
  IF has_generic AND g.state <> 'released' THEN
    SELECT * INTO STRICT a FROM gridex_ediel_transport.attempts WHERE id = g.attempt_id;
    IF g.state = 'prepared' AND a.entered_at IS NULL AND a.owner ->> 'sendAttemptId' = p_send_attempt_id::text THEN NULL;
    ELSIF g.state = 'observed' AND a.classification = 'pre_connect_negative' THEN
      connection := a.owner ->> 'sendAttemptId' = p_send_attempt_id::text AND a.provider_result #>> '{error,phase}' IS DISTINCT FROM 'before_provider_call';
    ELSE RETURN jsonb_build_object('state', 'may_have_left'); END IF;
  END IF;
  IF has_sealed AND h.state <> 'released' THEN
    SELECT * INTO STRICT ha FROM gridex_outbound_dispatch.attempts WHERE id = h.attempt_id;
    IF h.state = 'prepared' AND ha.owner ->> 'sendAttemptId' = p_send_attempt_id::text THEN NULL;
    ELSIF h.state = 'provider_call_entered' AND EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.attempt_id = h.attempt_id
        AND e.kind = 'provider_result' AND e.facts ->> 'classification' = 'pre_connect_negative') THEN
      connection := ha.owner ->> 'sendAttemptId' = p_send_attempt_id::text AND NOT EXISTS (SELECT FROM gridex_outbound_dispatch.events e
        WHERE e.attempt_id = h.attempt_id AND e.kind = 'provider_result' AND e.facts #>> '{provider,error,phase}' = 'before_provider_call');
    ELSE RETURN jsonb_build_object('state', 'may_have_left'); END IF;
  END IF;

  SELECT * INTO r FROM gridex_ediel_transport.unsent_retries_v1 WHERE outbox_id = o.id FOR UPDATE;
  -- Försöken var slut. En handläggare har köat om raden, så räkningen börjar på nytt.
  IF NOT FOUND OR r.not_before IS NULL THEN r.failures := 0; r.connection_failures := 0; END IF;
  IF connection THEN r.connection_failures := r.connection_failures + 1; n := r.connection_failures;
  ELSE r.failures := r.failures + 1; n := r.failures; END IF;
  due := CASE WHEN connection OR n < 5 THEN clock_timestamp() + make_interval(mins => least(power(2, least(n, 4) - 1)::integer, 8)) END;
  INSERT INTO gridex_ediel_transport.unsent_retries_v1 AS u (outbox_id, company_id, send_attempt_id, failures, connection_failures, not_before, last_error)
  VALUES (o.id, o.company_id, p_send_attempt_id, r.failures, r.connection_failures, due, left(coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500))
  ON CONFLICT (outbox_id) DO UPDATE SET company_id = excluded.company_id, send_attempt_id = excluded.send_attempt_id, failures = excluded.failures,
    connection_failures = excluded.connection_failures, not_before = excluded.not_before, last_error = excluded.last_error, updated_at = clock_timestamp();

  IF due IS NULL THEN
    UPDATE public.ediel_outbox SET status = 'failed', last_error = left(coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500),
        locked_at = NULL, locked_by = NULL, updated_at = clock_timestamp()
      WHERE id = o.id RETURNING status INTO outcome;
    RETURN jsonb_build_object('state', outcome, 'connection', connection, 'failures', n);
  END IF;

  -- Samma meddelande får ett nytt försök. Det gamla försöket och dess utfall står kvar.
  IF has_generic AND g.state <> 'released' THEN
    UPDATE gridex_ediel_transport.reservations SET state = 'released' WHERE message_id = o.ediel_message_id AND attempt_id = g.attempt_id;
  END IF;
  IF has_sealed AND h.state <> 'released' THEN
    UPDATE gridex_outbound_dispatch.reservations SET state = 'released' WHERE message_id = o.ediel_message_id AND attempt_id = h.attempt_id;
    INSERT INTO gridex_outbound_dispatch.events (message_id, attempt_id, company_id, environment, kind, facts)
    VALUES (o.ediel_message_id, h.attempt_id, o.company_id, o.environment, 'released',
      jsonb_build_object('proof', CASE WHEN h.state = 'prepared' THEN 'entry_never_committed' ELSE 'connection_never_established' END))
    ON CONFLICT (attempt_id, kind) DO NOTHING;
  END IF;
  INSERT INTO public.ediel_smtp_throttle_waits AS w (outbox_id, company_id, environment, counterparty, not_before)
  VALUES (o.id, o.company_id, o.environment, left(lower(coalesce(nullif(btrim(o.receiver_ediel_id), ''),
      (SELECT coalesce(nullif(btrim(m.receiver_ediel_id), ''), nullif(btrim(m.receiver_email), '')) FROM public.ediel_messages m WHERE m.id = o.ediel_message_id), 'okänd')), 320), due)
  ON CONFLICT (outbox_id) DO UPDATE SET not_before = excluded.not_before, recorded_at = clock_timestamp() WHERE w.company_id = excluded.company_id;
  UPDATE public.ediel_outbox SET status = 'queued', locked_at = NULL, locked_by = NULL, updated_at = clock_timestamp(),
      last_error = left((CASE WHEN connection THEN 'ediel_smtp_connection_retry_wait: ' ELSE 'ediel_unsent_retry_wait: ' END) || coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500)
    WHERE id = o.id RETURNING * INTO o;
  IF connection AND n >= 3 AND o.status = 'queued' THEN PERFORM gridex_ediel_transport.open_unsent_case_v1(o, true); END IF;
  RETURN jsonb_build_object('state', o.status, 'connection', connection, 'failures', n, 'notBefore', due);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.retry_unsent_v1(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_retry_unsent_ediel_outbox_v1(p_company_id uuid, p_outbox_id uuid, p_send_attempt_id uuid, p_worker_id text, p_error text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_outbox o WHERE o.id = p_outbox_id AND o.company_id = p_company_id) THEN
    RETURN jsonb_build_object('state', 'not_owned');
  END IF;
  RETURN gridex_ediel_transport.retry_unsent_v1(p_outbox_id, p_send_attempt_id, p_worker_id, p_error, true);
END $$;
REVOKE ALL ON FUNCTION public.gridex_retry_unsent_ediel_outbox_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_retry_unsent_ediel_outbox_v1(uuid, uuid, uuid, text, text) TO service_role;

-- Köhämtningen: en körning som dog före inträdet. Bara rader som körjournalen med försöksspärr har
-- tagit räknas; för andra vet vi inte om en äldre avsändare utan journal har sänt.
CREATE FUNCTION gridex_ediel_outbox_claim.retry_stale_unsent_v1(p_outbox_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE;
BEGIN
  IF (current_setting('role', true) = 'service_role' OR (current_setting('role', true) = 'none' AND session_user IN ('postgres', 'service_role'))) IS NOT TRUE THEN
    RETURN 'not_owned';
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND status = 'sending' AND locked_at < now() - interval '10 minutes';
  IF NOT FOUND OR NOT EXISTS (SELECT FROM gridex_ediel_outbox_batches.items i JOIN gridex_ediel_outbox_batches.runs b ON b.id = i.run_id
      WHERE i.outbox_id = o.id AND i.attempt_id = o.current_send_attempt_id AND b.dispatch_fence_version = 1) THEN
    RETURN 'not_owned';
  END IF;
  RETURN gridex_ediel_transport.retry_unsent_v1(o.id, o.current_send_attempt_id, o.locked_by, 'ediel_outbox_worker_interrupted', false) ->> 'state';
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
  RETURN 'busy';
WHEN OTHERS THEN
  -- En rad som inte går att köa om får inte stoppa kön. Den blir osäker leverans som förut.
  RAISE WARNING 'ediel_stale_unsent_retry_failed %', SQLSTATE;
  RETURN 'not_owned';
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.retry_stale_unsent_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.retry_stale_unsent_v1(uuid) TO service_role;

DO $patch$
DECLARE item record; def text; body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)', 'ab07fd707118d1f09167b9ceca3c2046',
     E'    LOOP\n      BEGIN\n        UPDATE public.ediel_outbox o\n        SET status = ''delivery_uncertain'',',
     E'    LOOP\n      CONTINUE WHEN gridex_ediel_outbox_claim.retry_stale_unsent_v1(stale.id) IN (''queued'', ''failed'', ''blocked'', ''busy'');\n      BEGIN\n        UPDATE public.ediel_outbox o\n        SET status = ''delivery_uncertain'','),
    ('gridex_ediel_transport.mutate_before_service_origin_v1(jsonb)', 'afb3cd7281c2df592e3075b9b07f5dc5',
     'OR gridex_ediel_transport.is_verified_pre_smtp_certificate_rejection_v1(result) then',
     'OR gridex_ediel_transport.is_verified_pre_smtp_certificate_rejection_v1(result) OR gridex_ediel_transport.is_unsent_connection_failure_v1(result) then'),
    ('gridex_outbound_dispatch.mutate_before_observed_clock_v1(jsonb)', 'c78e8ace54634b334247aee90af8f8ca',
     'OR gridex_ediel_transport.is_verified_pre_smtp_certificate_rejection_v1(result) THEN',
     'OR gridex_ediel_transport.is_verified_pre_smtp_certificate_rejection_v1(result) OR gridex_ediel_transport.is_unsent_connection_failure_v1(result) THEN'),
    -- Ett mejl per bolag och avbrott, inte ett per meddelande.
    ('public.gridex_ops_alarm_mail_queue_sources_v1()', '63d8f7f872f4c809718e4ed95011b804',
     E'    UNION ALL\n    -- T24: nätföretagets besked inom 24 timmar',
     E'    UNION ALL\n    -- Utgående meddelanden som säkert är osända.\n    SELECT ''drift:'' || d.id, ''outbox_unsent'', d.company_id, d.environment, d.first_raised_at, NULL, ''/admin/ediel/outbox'', NULL, true\n      FROM public.ediel_drift_alarms d WHERE d.alarm_kind = ''outbox_unsent'' AND d.status = ''open'' AND d.company_id IS NOT NULL\n    UNION ALL\n    -- T24: nätföretagets besked inom 24 timmar'),
    -- Fem försök efter ett tillfälligt nej från servern ska rymmas i svarstiden 30 minuter: 1, 2, 4, 8 och 8.
    ('gridex_ediel_transport.transient_refusal_due_v1(timestamptz,integer)', '22849651d0bc82eb3e8f316f0d86c316',
     'interval ''1 hour''', 'interval ''8 minutes''')
  ) AS patches(target, predecessor, before, after) LOOP
    SELECT pg_get_functiondef(p.oid), p.prosrc INTO STRICT def, body FROM pg_proc p WHERE p.oid = item.target::regprocedure;
    IF md5(body) <> item.predecessor OR array_length(string_to_array(body, item.before), 1) <> 2 THEN
      RAISE EXCEPTION 'ediel_unsent_retry_predecessor_changed: %', item.target;
    END IF;
    EXECUTE replace(def, item.before, item.after);
  END LOOP;
END $patch$;
COMMIT;
