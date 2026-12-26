-- r4456: TR-05, TR-10
-- Fel som gäller hela brevlådan: servern nås inte, inloggningen nekas (535) eller avsändaren nekas före brevet.
--
-- 1. Meddelandet är säkert osänt. Raden ligger kvar i kön med sin plats, och felet räknas inte som radens.
-- 2. Hela kön väntar 1, 2, 4, 8 och sedan 8 minuter. Sedan prövar den första raden brevlådan. Fungerar den går resten
--    ut i samma ordning, var och en gång.
-- 3. Ett brådskande plattformsärende per brevlåda. Nekad inloggning ger det direkt, en server som inte nås efter tre
--    försök. Ärendet stängs när brevlådan fungerar igen. En rad får eget ärende först när dess svarstid hotas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_transport.retry_unsent_v1(uuid,uuid,text,text,boolean)', '863337a6839bb1ea6f7baec6bfdc4575'),
    ('gridex_ediel_outbox_claim.waiting_v1(uuid)', '84ecd8798a34b50cffabcad0025e4250')) AS v(target, predecessor) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = item.target::regprocedure) IS DISTINCT FROM item.predecessor THEN
      RAISE EXCEPTION 'ediel_mailbox_hold_predecessor_changed: %', item.target;
    END IF;
  END LOOP;
END $guard$;

-- Svaret kom före mottagaren och brevet. Koder om storlek och parametrar hör till brevet och räknas inte.
CREATE FUNCTION gridex_ediel_transport.is_mailbox_refusal_v1(p_result jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(jsonb_typeof(p_result -> 'error') = 'object'
    AND NOT p_result ? 'accepted' AND NOT p_result ? 'rejected' AND p_result ->> 'queueId' IS NULL
    AND jsonb_typeof(p_result #> '{error,responseCode}') = 'number' AND p_result #>> '{error,responseCode}' ~ '^[45][0-9][0-9]$'
    AND p_result ->> 'smtpCode' = p_result #>> '{error,responseCode}'
    AND left(p_result #>> '{error,response}', 3) = p_result #>> '{error,responseCode}'
    AND (p_result #>> '{error,command}' ~ '^(CONN|EHLO|HELO|LHLO|STARTTLS|AUTH( [A-Z0-9-]+)?)$'
      OR (p_result #>> '{error,command}' = 'MAIL FROM' AND p_result #>> '{error,responseCode}' NOT IN ('452', '500', '501', '502', '503', '504', '552', '555'))), false)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.is_mailbox_refusal_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Alla bolag sänder genom samma brevlåda. Därför finns högst en rad.
CREATE TABLE gridex_ediel_transport.mailbox_hold_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  not_before timestamptz NOT NULL DEFAULT '-infinity',
  last_error text NOT NULL,
  case_id uuid REFERENCES public.ediel_unresolved_items(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX mailbox_hold_v1_case_idx ON gridex_ediel_transport.mailbox_hold_v1 (case_id);
ALTER TABLE gridex_ediel_transport.mailbox_hold_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_transport.mailbox_hold_v1 FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE gridex_ediel_transport.mailbox_hold_v1 IS
  'Brevlådan för utgående Ediel fungerar inte. Ingen rad i utkorgen hämtas före not_before. Raden tas bort när brevlådan fungerar igen.';

CREATE FUNCTION gridex_ediel_transport.hold_mailbox_v1(p_environment text, p_refused boolean, p_error text) RETURNS timestamptz
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE b gridex_ediel_transport.mailbox_hold_v1%ROWTYPE; error_text text := left(coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500); details text;
BEGIN
  INSERT INTO gridex_ediel_transport.mailbox_hold_v1 (last_error) VALUES (error_text) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT b FROM gridex_ediel_transport.mailbox_hold_v1 FOR UPDATE;
  -- Två körningar som prövar samtidigt räknas som ett försök.
  IF b.not_before <= clock_timestamp() THEN
    b.failures := b.failures + 1;
    b.not_before := clock_timestamp() + make_interval(mins => least(power(2, least(b.failures, 4) - 1)::integer, 8));
  END IF;
  details := CASE WHEN p_error LIKE 'ediel_smtp_configuration_invalid: %'
      THEN 'Inställningarna för den gemensamma Ediel-brevlådan saknas eller är fel. Rätta dem i driftmiljön.'
    WHEN p_refused THEN 'E-postservern nekar den gemensamma Ediel-brevlådan' || coalesce(' med svarskod ' || substring(p_error FROM '^ediel_smtp_mailbox_refused: ([45][0-9][0-9])$'), '')
      || '. Kontrollera lösenordet, avsändaradressen och abonnemanget.'
    ELSE 'E-postservern för den gemensamma Ediel-brevlådan går inte att nå. Kontrollera servern och anslutningen.' END
    || ' Inga Ediel-meddelanden sänds nu. De ligger kvar i kön och sänds av sig själva i rätt ordning när brevlådan fungerar. Köa inte om dem.';
  IF b.case_id IS NULL AND (p_refused OR b.failures >= 3) THEN
    INSERT INTO public.ediel_unresolved_items (issue_type, severity, status, resolution_status, environment, reason)
      VALUES ('ediel_smtp_mailbox_down', 'critical', 'open', 'open', p_environment, details) RETURNING id INTO b.case_id;
  ELSIF b.case_id IS NOT NULL THEN
    UPDATE public.ediel_unresolved_items i SET reason = details, updated_at = clock_timestamp()
      WHERE i.id = b.case_id AND i.status IN ('open', 'manual_review') AND i.reason IS DISTINCT FROM details;
  END IF;
  UPDATE gridex_ediel_transport.mailbox_hold_v1 SET failures = b.failures, not_before = b.not_before, case_id = b.case_id, last_error = error_text, updated_at = clock_timestamp() WHERE singleton;
  RETURN b.not_before;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.hold_mailbox_v1(text, boolean, text) FROM PUBLIC, anon, authenticated, service_role;

-- Ett sänt meddelande, eller ett nej som gäller själva meddelandet, visar att brevlådan fungerar.
CREATE FUNCTION gridex_ediel_transport.mailbox_works_tg_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE closed uuid;
BEGIN
  DELETE FROM gridex_ediel_transport.mailbox_hold_v1 WHERE singleton RETURNING case_id INTO closed;
  IF closed IS NOT NULL THEN
    UPDATE public.ediel_unresolved_items i SET status = 'resolved', resolution_status = 'mailbox_works', resolved_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE i.id = closed AND i.status IN ('open', 'manual_review');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.mailbox_works_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_outbox_mailbox_works AFTER UPDATE OF status ON public.ediel_outbox
  FOR EACH ROW WHEN (new.status IS DISTINCT FROM old.status AND (new.status = 'sent' OR (new.status = 'failed' AND new.last_error LIKE 'ediel_smtp_permanent_rejection: %')))
  EXECUTE FUNCTION gridex_ediel_transport.mailbox_works_tg_v1();

CREATE OR REPLACE FUNCTION gridex_ediel_outbox_claim.waiting_v1(p_outbox_item_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN current_setting('role',true)='service_role'
   OR (current_setting('role',true)='none' AND session_user IN ('postgres','service_role'))
   THEN EXISTS(SELECT FROM gridex_ediel_transport.mailbox_hold_v1 b WHERE clock_timestamp()<b.not_before)
     OR EXISTS(SELECT FROM public.ediel_smtp_throttle_waits w WHERE w.outbox_id=p_outbox_item_id AND clock_timestamp()<w.not_before)
   ELSE false END
$$;

CREATE OR REPLACE FUNCTION gridex_ediel_transport.retry_unsent_v1(p_outbox_id uuid, p_send_attempt_id uuid, p_worker_id text, p_error text, p_wait boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  o public.ediel_outbox%ROWTYPE; g gridex_ediel_transport.reservations%ROWTYPE; a gridex_ediel_transport.attempts%ROWTYPE;
  h gridex_outbound_dispatch.reservations%ROWTYPE; ha gridex_outbound_dispatch.attempts%ROWTYPE; r gridex_ediel_transport.unsent_retries_v1%ROWTYPE;
  has_generic boolean; has_sealed boolean; connection boolean := false; refused boolean := false; n integer; due timestamptz; outcome text;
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
    ELSIF g.state = 'observed' AND a.classification = 'explicit_negative' AND gridex_ediel_transport.is_mailbox_refusal_v1(a.provider_result) THEN
      refused := a.owner ->> 'sendAttemptId' = p_send_attempt_id::text;
    ELSE RETURN jsonb_build_object('state', 'may_have_left'); END IF;
  END IF;
  IF has_sealed AND h.state <> 'released' THEN
    SELECT * INTO STRICT ha FROM gridex_outbound_dispatch.attempts WHERE id = h.attempt_id;
    IF h.state = 'prepared' AND ha.owner ->> 'sendAttemptId' = p_send_attempt_id::text THEN NULL;
    ELSIF h.state = 'provider_call_entered' AND EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.attempt_id = h.attempt_id
        AND e.kind = 'provider_result' AND e.facts ->> 'classification' = 'pre_connect_negative') THEN
      connection := ha.owner ->> 'sendAttemptId' = p_send_attempt_id::text AND NOT EXISTS (SELECT FROM gridex_outbound_dispatch.events e
        WHERE e.attempt_id = h.attempt_id AND e.kind = 'provider_result' AND e.facts #>> '{provider,error,phase}' = 'before_provider_call');
    ELSIF h.state = 'provider_call_entered' AND EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.attempt_id = h.attempt_id AND e.kind = 'provider_result'
        AND e.facts ->> 'classification' = 'explicit_negative' AND gridex_ediel_transport.is_mailbox_refusal_v1(e.facts -> 'provider')) THEN
      refused := ha.owner ->> 'sendAttemptId' = p_send_attempt_id::text;
    ELSE RETURN jsonb_build_object('state', 'may_have_left'); END IF;
  END IF;
  -- Brevlådans inställningar saknas eller är fel. Då har inget försök börjat.
  refused := refused OR (NOT connection AND coalesce(p_error, '') LIKE 'ediel_smtp_configuration_invalid: %');

  -- Felet gäller hela brevlådan och inte meddelandet. Hela kön väntar, och raden behåller sin plats och sina försök.
  IF connection OR refused THEN
    due := gridex_ediel_transport.hold_mailbox_v1(o.environment, refused, p_error);
  ELSE
    SELECT * INTO r FROM gridex_ediel_transport.unsent_retries_v1 WHERE outbox_id = o.id FOR UPDATE;
    -- Försöken var slut. En handläggare har köat om raden, så räkningen börjar på nytt.
    IF NOT FOUND OR r.not_before IS NULL THEN r.failures := 0; r.connection_failures := 0; END IF;
    r.failures := r.failures + 1; n := r.failures;
    due := CASE WHEN n < 5 THEN clock_timestamp() + make_interval(mins => least(power(2, least(n, 4) - 1)::integer, 8)) END;
    INSERT INTO gridex_ediel_transport.unsent_retries_v1 AS u (outbox_id, company_id, send_attempt_id, failures, connection_failures, not_before, last_error)
    VALUES (o.id, o.company_id, p_send_attempt_id, r.failures, r.connection_failures, due, left(coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500))
    ON CONFLICT (outbox_id) DO UPDATE SET company_id = excluded.company_id, send_attempt_id = excluded.send_attempt_id, failures = excluded.failures,
      connection_failures = excluded.connection_failures, not_before = excluded.not_before, last_error = excluded.last_error, updated_at = clock_timestamp();
  END IF;

  IF due IS NULL THEN
    UPDATE public.ediel_outbox SET status = 'failed', last_error = left(coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500),
        locked_at = NULL, locked_by = NULL, updated_at = clock_timestamp()
      WHERE id = o.id RETURNING status INTO outcome;
    RETURN jsonb_build_object('state', outcome, 'connection', false, 'failures', n);
  END IF;

  -- Samma meddelande får ett nytt försök. Det gamla försöket och dess utfall står kvar.
  IF has_generic AND g.state <> 'released' THEN
    UPDATE gridex_ediel_transport.reservations SET state = 'released' WHERE message_id = o.ediel_message_id AND attempt_id = g.attempt_id;
  END IF;
  IF has_sealed AND h.state <> 'released' THEN
    UPDATE gridex_outbound_dispatch.reservations SET state = 'released' WHERE message_id = o.ediel_message_id AND attempt_id = h.attempt_id;
    INSERT INTO gridex_outbound_dispatch.events (message_id, attempt_id, company_id, environment, kind, facts)
    VALUES (o.ediel_message_id, h.attempt_id, o.company_id, o.environment, 'released',
      jsonb_build_object('proof', CASE WHEN h.state = 'prepared' THEN 'entry_never_committed' WHEN refused THEN 'mailbox_refused_before_message' ELSE 'connection_never_established' END))
    ON CONFLICT (attempt_id, kind) DO NOTHING;
  END IF;
  IF NOT connection AND NOT refused THEN
    INSERT INTO public.ediel_smtp_throttle_waits AS w (outbox_id, company_id, environment, counterparty, not_before)
    VALUES (o.id, o.company_id, o.environment, left(lower(coalesce(nullif(btrim(o.receiver_ediel_id), ''),
        (SELECT coalesce(nullif(btrim(m.receiver_ediel_id), ''), nullif(btrim(m.receiver_email), '')) FROM public.ediel_messages m WHERE m.id = o.ediel_message_id), 'okänd')), 320), due)
    ON CONFLICT (outbox_id) DO UPDATE SET not_before = excluded.not_before, recorded_at = clock_timestamp() WHERE w.company_id = excluded.company_id;
  END IF;
  UPDATE public.ediel_outbox SET status = 'queued', locked_at = NULL, locked_by = NULL, updated_at = clock_timestamp(),
      last_error = left((CASE WHEN refused THEN 'ediel_smtp_mailbox_refused_wait: ' WHEN connection THEN 'ediel_smtp_connection_retry_wait: ' ELSE 'ediel_unsent_retry_wait: ' END) || coalesce(nullif(btrim(p_error), ''), 'unknown_error'), 500)
    WHERE id = o.id RETURNING * INTO o;
  -- "connection" säger att körningen ska sluta: resten av kön går genom samma brevlåda.
  RETURN jsonb_build_object('state', o.status, 'connection', connection OR refused, 'failures', n, 'notBefore', due);
END $$;

DO $patch$
DECLARE item record; def text; body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    -- Ett tillfälligt nej till hela brevlådan är inte radens fel. Omkön ovan tar hand om det.
    ('gridex_ediel_transport.schedule_transient_refusal_v1(uuid,uuid)', 'c8ef34417c3a690130be5522ae1d4310',
     E'  code := (a.provider_result#>>',
     E'  IF gridex_ediel_transport.is_mailbox_refusal_v1(a.provider_result) THEN RETURN ''{}''::jsonb; END IF;\n  code := (a.provider_result#>>'),
    -- En sändfrist som har passerat rättas inte genom att köa om.
    ('gridex_ediel_transport.open_unsent_case_v1(public.ediel_outbox,boolean)', '33e1c0f8a812dc29a0a7933bd8a3ded7',
     E'    ELSE ''Sändningen misslyckades',
     E'    WHEN p_outbox.last_error LIKE ''ediel_own_send_deadline_passed: %'' THEN ''Sändfristen gick ut medan meddelandet väntade i kön. Det har inte sänts. Köa inte om det. Kontrollera datumet och gör ett nytt underlag.''\n    ELSE ''Sändningen misslyckades'),
    -- Ärendet visar knappen "Köa om" bara när en ny sändning av samma innehåll kan hjälpa.
    ('gridex_ediel_transport.open_unsent_case_v1(public.ediel_outbox,boolean)', NULL,
     E'''messageFamily'', p_outbox.message_family))',
     E'''messageFamily'', p_outbox.message_family,\n    ''requeue'', NOT p_waiting AND coalesce(p_outbox.last_error, '''') NOT LIKE ''ediel_own_send_deadline_passed: %''))'),
    ('public.gridex_ops_alarm_mail_queue_sources_v1()', 'a86ff7ebfc4da494632fbe991d68a961',
     E'    UNION ALL\n    -- T24: nätföretagets besked inom 24 timmar',
     E'    UNION ALL\n    -- Den gemensamma brevlådan för utgående Ediel fungerar inte. Ett mejl per avbrott.\n    SELECT ''unresolved:'' || i.id, ''smtp_mailbox_down'', NULL, i.environment, i.created_at, NULL, ''/admin/ediel/unresolved#arenden-utan-bolag'', NULL, true\n      FROM public.ediel_unresolved_items i WHERE i.issue_type = ''ediel_smtp_mailbox_down'' AND i.company_id IS NULL AND i.status IN (''open'', ''manual_review'')\n    UNION ALL\n    -- T24: nätföretagets besked inom 24 timmar')
  ) AS patches(target, predecessor, before, after) LOOP
    SELECT pg_get_functiondef(p.oid), p.prosrc INTO STRICT def, body FROM pg_proc p WHERE p.oid = item.target::regprocedure;
    IF md5(body) <> coalesce(item.predecessor, md5(body)) OR array_length(string_to_array(body, item.before), 1) <> 2 THEN
      RAISE EXCEPTION 'ediel_mailbox_hold_predecessor_changed: %', item.target;
    END IF;
    EXECUTE replace(def, item.before, item.after);
  END LOOP;
END $patch$;

-- En handläggare köade om raden. Originalet ändras inte, så dess ärende stängs här. Ersättaren får ett eget om den misslyckas.
CREATE FUNCTION gridex_ediel_transport.unsent_case_requeued_tg_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE env text;
BEGIN
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = clock_timestamp(), updated_at = clock_timestamp(),
      metadata = t.metadata || jsonb_build_object('closedBy', 'ediel_outbox_requeued', 'newMessageId', NEW.new_message_id)
    WHERE t.company_id = NEW.company_id AND t.metadata ->> 'edielMessageId' = NEW.original_message_id::text AND t.task_type = 'ediel_outbox_unsent'
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required')
    RETURNING t.metadata ->> 'environment' INTO env;
  IF FOUND AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = NEW.company_id
      AND t.task_type = 'ediel_outbox_unsent' AND t.status IN ('open', 'in_progress', 'blocked', 'action_required') AND t.metadata ->> 'environment' = env) THEN
    UPDATE public.ediel_drift_alarms a SET status = 'resolved', resolved_at = clock_timestamp()
      WHERE a.company_id = NEW.company_id AND a.environment = env AND a.alarm_kind = 'outbox_unsent' AND a.status = 'open';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_transport.unsent_case_requeued_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_outbound_requeues_unsent_case AFTER INSERT ON public.ediel_outbound_requeues
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_transport.unsent_case_requeued_tg_v1();
COMMIT;
