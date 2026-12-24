-- J01 / T24 (från 2026-12-31): tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna
-- meddelanden, och en person larmas när de 24 timmarna för 1.13–1.15 är hotade eller har passerat.
-- Tiderna tolkas i lib/ediel/operations/switchT24Watch.ts och utfallet sparas som en regelprövning.
-- Larmet går den befintliga vägen för larmmejl; ingen ny larmkanal skapas.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Ett avvisat Z03 som rättas och skickas igen är en ny begäran i samma ärende, med egna tider.
-- En process per ärende och Z03, så att steg för det avvisade meddelandet aldrig räknas för det nya.
ALTER TABLE public.ediel_switch_t24_processes DROP CONSTRAINT ediel_switch_t24_processes_request_uk;
ALTER TABLE public.ediel_switch_t24_processes ADD CONSTRAINT ediel_switch_t24_processes_request_uk
  UNIQUE (company_id, environment, switch_request_id, original_message_id);

-- En felregistrerad tid rättas med en ny rad som pekar på den gamla och har ett skäl. Den gamla
-- raden ändras aldrig. En rad rättas högst en gång, så den senaste är entydig. En rättelse utan tid
-- betyder att uppgiften utgår och steget saknar uppgift igen.
ALTER TABLE public.ediel_switch_t24_steps DROP CONSTRAINT ediel_switch_t24_steps_once;
ALTER TABLE public.ediel_switch_t24_steps ADD COLUMN corrects_step_id uuid, ADD COLUMN correction_reason text;
ALTER TABLE public.ediel_switch_t24_steps ALTER COLUMN occurred_at DROP NOT NULL;
ALTER TABLE public.ediel_switch_t24_steps
  ADD CONSTRAINT ediel_switch_t24_steps_time_check CHECK (occurred_at IS NOT NULL OR corrects_step_id IS NOT NULL),
  ADD CONSTRAINT ediel_switch_t24_steps_reason_check CHECK (CASE WHEN corrects_step_id IS NULL THEN correction_reason IS NULL
    ELSE correction_reason IS NOT NULL AND length(correction_reason) BETWEEN 3 AND 300 AND correction_reason = btrim(correction_reason) END),
  ADD CONSTRAINT ediel_switch_t24_steps_not_itself CHECK (corrects_step_id <> id),
  ADD CONSTRAINT ediel_switch_t24_steps_scope_uk UNIQUE (company_id, process_id, step, id),
  ADD CONSTRAINT ediel_switch_t24_steps_corrects_fk FOREIGN KEY (company_id, process_id, step, corrects_step_id)
    REFERENCES public.ediel_switch_t24_steps (company_id, process_id, step, id) ON DELETE CASCADE,
  ADD CONSTRAINT ediel_switch_t24_steps_corrected_once UNIQUE (company_id, corrects_step_id);
CREATE UNIQUE INDEX ediel_switch_t24_steps_once ON public.ediel_switch_t24_steps (company_id, process_id, step) WHERE corrects_step_id IS NULL;

-- Granskningsloggen från 20261222200500, med rättelsen och dess skäl.
CREATE OR REPLACE FUNCTION public.gridex_audit_ediel_switch_t24_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF TG_TABLE_NAME = 'ediel_switch_t24_processes' THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NEW.company_id, NEW.created_by, 'ediel_switch_t24_process', NEW.id::text, 'ediel_switch_t24_process.insert',
      jsonb_build_object('environment', NEW.environment, 'switchRequestId', NEW.switch_request_id, 'request', NEW.request,
        'originalMessageId', NEW.original_message_id, 'li', NEW.li, 'normalProcess', NEW.normal_process,
        'workingDaySource', NEW.working_day_source),
      jsonb_build_object('rule', 'J01'));
  ELSE
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NEW.company_id, NEW.recorded_by, 'ediel_switch_t24_step', NEW.id::text, 'ediel_switch_t24_step.insert',
      jsonb_build_object('processId', NEW.process_id, 'step', NEW.step, 'occurredAt', NEW.occurred_at,
        'reference', NEW.reference, 'source', NEW.source)
        || CASE WHEN NEW.corrects_step_id IS NULL THEN '{}'::jsonb
             ELSE jsonb_build_object('correctsStepId', NEW.corrects_step_id, 'correctionReason', NEW.correction_reason) END,
      jsonb_build_object('rule', 'J01'));
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_audit_ediel_switch_t24_v1() FROM PUBLIC, anon, authenticated;

-- KANDIDATER. Skickade Z03 från och med 2026-12-31 (svensk tid): sändningen är steg 1.13 och startar
-- de 24 timmarna. Ett återtagande (Z03C) är inget byte och prövas inte. Byten vars tid löper prövas vid varje körning, övriga öppna en
-- gång i timmen och misslyckade var tionde minut. Ett beslutat ärende är med i 60 dagar så länge
-- systemet kan se mer om bytet. Slutprövade är med bara när ett steg har registrerats efteråt.
-- Ordningen bland lika är slumpad per körning, så att byten som inte går att spara aldrig blockerar.
CREATE FUNCTION public.gridex_switch_t24_candidates_v1(p_checked_at timestamp with time zone, p_limit integer)
    RETURNS TABLE(company_id uuid, request_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT r.company_id, r.id
    FROM public.outbound_requests r
    LEFT JOIN public.ediel_rule_reviews v ON v.company_id = r.company_id AND v.rule_id = 'T24'
     AND v.subject_type = 'outbound_request' AND v.subject_key = r.id::text
    CROSS JOIN LATERAL (SELECT CASE WHEN v.id IS NULL OR v.status = 'watch' THEN true
      WHEN v.status = 'resolved' THEN coalesce((v.outcome ->> 'limitAt')::timestamptz > v.last_reviewed_at AND (v.outcome ->> 'limitAt')::timestamptz < p_checked_at, false)
      ELSE v.outcome @> '{"alarms":[{"phase":"threatened"}]}'::jsonb END AS running) t
   WHERE r.company_id IS NOT NULL AND r.message_code = 'Z03' AND r.request_type = 'supplier_switch'
     AND r.sent_at >= timestamp '2026-12-31 00:00:00' AT TIME ZONE 'Europe/Stockholm' AND r.sent_at <= p_checked_at
     AND NOT EXISTS (SELECT FROM public.ediel_messages m JOIN public.ediel_message_intents i ON i.company_id = m.company_id AND i.id = m.intent_id
       WHERE m.company_id = r.company_id AND m.outbound_request_id = r.id AND m.direction = 'outbound' AND i.payload ->> 'transactionSubtype' = 'C')
     AND (v.id IS NULL
       OR (v.outcome -> 'final' IS DISTINCT FROM 'true'::jsonb
         AND (v.status <> 'resolved' OR r.sent_at > p_checked_at - interval '60 days')
         AND (t.running OR v.last_reviewed_at <= now() - CASE WHEN v.outcome ->> 'result' = 'switch_24h_review_failed' THEN interval '10 minutes' ELSE interval '1 hour' END))
       OR EXISTS (SELECT FROM public.ediel_switch_t24_processes p JOIN public.ediel_switch_t24_steps s ON s.company_id = p.company_id AND s.process_id = p.id
         WHERE p.company_id = v.company_id AND p.environment = v.environment AND p.switch_request_id = v.input_refs ->> 'switchRequestId'
           AND p.original_message_id = v.input_refs ->> 'originalMessageId' AND s.recorded_at > v.last_reviewed_at))
   ORDER BY t.running DESC, v.last_reviewed_at NULLS FIRST, md5(r.id::text || p_checked_at::text)
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
REVOKE ALL ON FUNCTION public.gridex_switch_t24_candidates_v1(timestamp with time zone, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_t24_candidates_v1(timestamp with time zone, integer) TO service_role;

-- Sparar en T24-prövning. Ett beslut täcker det som prövningen gällde då (outcome.concerns). Det
-- läses under samma lås som sparandet, så ett beslut som fattas medan bevakningen kör skrivs inte
-- över. Ärendet öppnas bara när något nytt kräver en person (outcome.actions) och det beror på nya
-- fakta: inputRefs har stegens tider och allt annat underlag, medan alarms, concerns och actions är
-- bedömning. En annan bedömning av samma fakta, t.ex. efter byte av regelutgåva, öppnar aldrig.
-- Att fristen har passerat (limitPassed) är ett nytt faktum bara när fristen är densamma som vid
-- beslutet. Annars ändras bara prövningstiden. Har fristen passerat efter ett beslut får larmet en ny nyckel (reopenedAfter),
-- eftersom mejlet om att fristen var hotad redan kan ha gått.
CREATE FUNCTION public.gridex_switch_t24_record_v1(p_company_id uuid, p_actor_user_id uuid, p_review jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_passed constant jsonb := '[{"step":15,"phase":"passed"}]';
  v_after jsonb;
BEGIN
  IF p_company_id IS NULL OR p_review ->> 'ruleId' IS DISTINCT FROM 'T24' OR p_review ->> 'subjectType' IS DISTINCT FROM 'outbound_request'
     OR jsonb_typeof(p_review #> '{outcome,actions}') IS DISTINCT FROM 'array' OR jsonb_typeof(p_review #> '{outcome,concerns}') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_review #> '{outcome,alarms}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023';
  END IF;
  -- Samma lås som gridex_ediel_rule_review_record_v1.
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'ediel_rule_review', p_company_id, 'T24', 'outbound_request',
    p_review ->> 'subjectKey'), 0));
  SELECT * INTO v_row FROM public.ediel_rule_reviews r
    WHERE r.company_id = p_company_id AND r.rule_id = 'T24' AND r.subject_type = 'outbound_request' AND r.subject_key = p_review ->> 'subjectKey' FOR UPDATE;
  v_after := v_row.outcome -> 'reopenedAfter';
  IF v_row.status = 'resolved' THEN
    IF coalesce(v_row.outcome -> 'concerns', '[]'::jsonb) @> (p_review #> '{outcome,actions}')
       OR (v_row.input_refs - 'limitPassed' = (p_review -> 'inputRefs') - 'limitPassed'
         AND NOT (p_review #> '{inputRefs,limitPassed}' = 'true'::jsonb AND v_row.input_refs -> 'limitPassed' IS DISTINCT FROM 'true'::jsonb
           AND v_row.outcome -> 'limitAt' = p_review #> '{outcome,limitAt}')) THEN
      UPDATE public.ediel_rule_reviews r SET last_reviewed_at = now() WHERE r.company_id = p_company_id AND r.id = v_row.id;
      RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status);
    END IF;
    IF (p_review #> '{outcome,alarms}') @> v_passed AND NOT coalesce(v_row.outcome -> 'alarms', '[]'::jsonb) @> v_passed THEN
      v_after := to_jsonb(v_row.resolved_at);
    END IF;
  END IF;
  RETURN public.gridex_ediel_rule_review_record_v1(p_company_id, p_actor_user_id,
    CASE WHEN v_after IS NULL THEN p_review ELSE jsonb_set(p_review, '{outcome,reopenedAfter}', v_after) END);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_switch_t24_record_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_t24_record_v1(uuid, uuid, jsonb) TO service_role;

-- Ett byte som inte gick att pröva. Ett nytt eller bevakat byte blir ett ärende. Ett öppet eller
-- beslutat ärende behåller sitt utfall. I båda fallen ställer sig bytet sist i kön.
CREATE FUNCTION public.gridex_switch_t24_failed_v1(p_company_id uuid, p_request_id uuid, p_rule_edition text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_request record;
BEGIN
  SELECT r.metering_point_id, r.sent_at, o.id AS message_id, o.environment, o.switch_request_id INTO v_request
    FROM public.outbound_requests r
    LEFT JOIN LATERAL (SELECT m.id, m.environment, m.switch_request_id FROM public.ediel_messages m
      WHERE m.company_id = r.company_id AND m.outbound_request_id = r.id AND m.direction = 'outbound' AND m.message_code = 'Z03'
      ORDER BY m.message_sent_at DESC NULLS LAST, m.id LIMIT 1) o ON true
   WHERE r.company_id = p_company_id AND r.id = p_request_id AND r.message_code = 'Z03' AND r.request_type = 'supplier_switch';
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'ediel_rule_review', p_company_id, 'T24', 'outbound_request', p_request_id::text), 0));
  SELECT * INTO v_row FROM public.ediel_rule_reviews r
    WHERE r.company_id = p_company_id AND r.rule_id = 'T24' AND r.subject_type = 'outbound_request' AND r.subject_key = p_request_id::text FOR UPDATE;
  IF v_row.id IS NOT NULL AND v_row.status <> 'watch' THEN
    UPDATE public.ediel_rule_reviews r SET last_reviewed_at = now() WHERE r.company_id = p_company_id AND r.id = v_row.id;
    RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status);
  END IF;
  RETURN public.gridex_ediel_rule_review_record_v1(p_company_id, NULL, jsonb_build_object('ruleId', 'T24', 'subjectType', 'outbound_request',
    'subjectKey', p_request_id, 'environment', coalesce(v_row.environment, v_request.environment, 'production'),
    'meteringPointId', CASE WHEN v_row.id IS NULL THEN v_request.metering_point_id ELSE v_row.metering_point_id END,
    'status', 'action_required', 'dueAt', v_row.due_at, 'dueOn', v_row.due_on, 'ruleEdition', p_rule_edition,
    'inputRefs', coalesce(v_row.input_refs, jsonb_build_object('originalMessageId', v_request.message_id, 'sentAt', v_request.sent_at, 'switchRequestId', v_request.switch_request_id)),
    'outcome', jsonb_build_object('canSend', false, 'grantAccess', false, 'result', 'switch_24h_review_failed', 'final', false,
      'limitAt', v_row.outcome -> 'limitAt', 'alarms', '[]'::jsonb, 'concerns', '["review"]'::jsonb, 'actions', '["review"]'::jsonb)));
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_switch_t24_failed_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_t24_failed_v1(uuid, uuid, text) TO service_role;

-- Larmkällorna från 20261223600000 är oförändrade. Tillagt: den sista delen, för T24. Mottagarna är
-- också desamma, men slås upp en gång per person och bolag i stället för en gång per larm.
CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1() RETURNS TABLE(event_key text, kind text, company_id uuid, company_name text,
  environment text, occurred_at timestamptz, due_at timestamptz, link_path text, outbox_company_id uuid, recipient_email text, urgent boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  WITH alarm(event_key, kind, company_id, environment, occurred_at, due_at, link_path, responsible, critical) AS (
    -- Rad 188: hotad svarstid för CONTRL eller APERAK.
    SELECT 'task:' || t.id, CASE WHEN t.metadata ->> 'answer' = 'APERAK' THEN 'response_aperak' ELSE 'response_contrl' END, t.company_id,
      t.metadata ->> 'environment', t.created_at, t.due_at,
      '/admin/ediel/process-watches?environment=' || (t.metadata ->> 'environment') || '&sourceId=' || (t.metadata ->> 'edielMessageId'), t.assigned_to, t.priority = 'critical'
      FROM public.customer_operation_tasks t
     WHERE t.task_type = 'ediel_response_risk' AND t.status IN ('open','in_progress','blocked') AND t.company_id IS NOT NULL
    UNION ALL
    -- Sistahandsleverans: skyndsam prövning, eller en mottagen anmälan som ska registreras.
    SELECT 'task:' || t.id, t.task_type, t.company_id, NULL, t.created_at, t.due_at,
      CASE t.task_type WHEN 'last_resort_notice' THEN '/admin/ediel/last-resort?message=' || (t.metadata ->> 'lastResortMessageId')
        ELSE '/admin/ediel/last-resort/' || (t.metadata ->> 'lastResortCaseId') END, t.assigned_to, t.priority = 'critical'
      FROM public.customer_operation_tasks t
     WHERE t.task_type IN ('last_resort_urgent_review','last_resort_notice') AND t.status IN ('open','in_progress','blocked') AND t.company_id IS NOT NULL
    UNION ALL
    -- Rad 188: original utan bolag, med oklar part eller saknat mandat.
    SELECT 'unresolved:' || i.id, CASE WHEN i.extracted_identifiers #>> '{responseRisk,cause}' = 'mandate_missing' THEN 'mandate_missing' ELSE 'party_unclear' END,
      NULL, i.environment, i.created_at, (i.extracted_identifiers #>> '{responseRisk,dueAt}')::timestamptz, '/admin/ediel/unresolved#original-utan-bolag', NULL, i.severity = 'critical'
      FROM public.ediel_unresolved_items i
     WHERE i.company_id IS NULL AND i.status IN ('open','manual_review') AND i.extracted_identifiers #>> '{responseRisk,eventKey}' IS NOT NULL
    UNION ALL
    -- Osäker leverans: ett larm per sändningsförsök.
    SELECT 'delivery:' || coalesce(o.current_send_attempt_id, o.id), 'delivery_uncertain', o.company_id, o.environment, o.updated_at, NULL,
      CASE WHEN o.current_send_attempt_id IS NULL THEN '/admin/ediel/outbox' ELSE '/admin/ediel/outbox/' || o.id || '/attempt/' || o.current_send_attempt_id END, NULL, false
      FROM public.ediel_outbox o WHERE o.status = 'delivery_uncertain' AND o.company_id IS NOT NULL
    UNION ALL
    -- Egna certifikat: certifikatets egna gränser för varning och kritisk nivå. Ett mejl per nivå,
    -- och inget när förnyelsen redan är beställd. Fristen är sista beställningsdagen (C07).
    SELECT 'certificate:' || c.id || ':' || CASE WHEN c.valid_to <= now() + make_interval(days => c.critical_days_before_expiry) THEN 'critical' ELSE 'warning' END,
      'certificate_expiring', c.company_id, c.environment, now(), c.valid_to, '/admin/ediel/certificate-trust/certificates#own', r.handler_user_id,
      c.valid_to <= now() + make_interval(days => c.critical_days_before_expiry)
      FROM (SELECT x.id, x.company_id, x.environment, x.status, x.usage, x.warning_days_before_expiry, x.critical_days_before_expiry,
          coalesce(x.valid_to, x.certificate_valid_to) AS valid_to FROM public.ediel_certificates x) c
      LEFT JOIN LATERAL (SELECT x.status, x.handler_user_id FROM public.ediel_certificate_renewal_cases x
        WHERE x.certificate_id = c.id ORDER BY x.opened_at DESC, x.id LIMIT 1) r ON true
     WHERE c.status IN ('active','renewal_available','expiring','critical') AND c.usage IN ('inbound_private','sender_signing') AND c.valid_to > now()
       AND c.valid_to <= now() + make_interval(days => greatest(c.warning_days_before_expiry, c.critical_days_before_expiry))
       AND coalesce(r.status, 'open') = 'open'
    UNION ALL
    -- Driftlarmet för sända meddelanden vars kvittens inte har kommit i tid.
    SELECT 'drift:' || d.id, 'ack_overdue', d.company_id, d.environment, d.first_raised_at, NULL, '/admin/ediel/messages?direction=outbound', NULL, d.severity = 'critical'
      FROM public.ediel_drift_alarms d WHERE d.alarm_kind = 'ack_deadline_overdue' AND d.status = 'open' AND d.company_id IS NOT NULL
    UNION ALL
    -- T24: nätföretagets besked inom 24 timmar är hotat eller har passerat, eller kunden har inte
    -- fått vårt besked. Varningen och den passerade fristen har samma nyckel, liksom kundens besked
    -- när nätföretagets kom i tid: ett sådant byte ger högst ett mejl.
    SELECT 'switch24h:' || v.id || ':' || (w.alarm ->> 'event')
        || CASE WHEN w.alarm ->> 'step' = '15' AND v.outcome ->> 'reopenedAfter' IS NOT NULL THEN ':' || (v.outcome ->> 'reopenedAfter') ELSE '' END,
      CASE WHEN w.alarm ->> 'step' = '16' THEN 'switch_customer_notice'
        WHEN w.alarm ->> 'phase' = 'passed' THEN 'switch_24h_passed' ELSE 'switch_24h_threatened' END, v.company_id, v.environment, v.last_reviewed_at,
      (w.alarm ->> 'dueAt')::timestamptz, '/admin/operations/switches/' || s.id, v.responsible_user_id, w.alarm ->> 'phase' = 'passed'
      FROM public.ediel_rule_reviews v
      CROSS JOIN LATERAL jsonb_array_elements(v.outcome -> 'alarms') w(alarm)
      JOIN public.supplier_switch_requests s ON s.company_id = v.company_id AND s.id = (v.input_refs ->> 'switchRequestId')::uuid
     WHERE v.rule_id = 'T24' AND v.status IN ('action_required','late') AND v.outcome -> 'alarms' <> '[]'::jsonb
  ), pending AS MATERIALIZED (
    SELECT * FROM alarm a WHERE NOT EXISTS (SELECT 1 FROM public.ops_alarm_mails m WHERE m.event_key = a.event_key)
  ), responsible AS MATERIALIZED (
    SELECT p.responsible, p.company_id, public.gridex_ops_alarm_staff_email_v1(p.responsible, p.company_id) AS email
      FROM (SELECT DISTINCT responsible, company_id FROM pending WHERE responsible IS NOT NULL) p
  ), contact AS MATERIALIZED (
    SELECT p.company_id, p.environment, public.gridex_ops_alarm_staff_email_v1(
        public.gridex_company_operations_contact_user_v1(p.company_id, p.environment), p.company_id) AS email
      FROM (SELECT DISTINCT company_id, coalesce(environment, 'production') AS environment FROM pending WHERE company_id IS NOT NULL) p
  )
  SELECT a.event_key, a.kind, a.company_id, c.name, a.environment, a.occurred_at, a.due_at, a.link_path,
    coalesce(a.company_id, s.sending_company_id), coalesce(r.email, o.email, s.recipient_email),
    -- Kritiska larm, och larm vars frist är närmare än samlingstiden plus lika lång marginal.
    coalesce(a.critical, false) OR coalesce(a.due_at <= now() + 2 * public.gridex_ops_alarm_gather_window_v1(), false)
    FROM pending a LEFT JOIN public.companies c ON c.id = a.company_id LEFT JOIN public.ops_alarm_mail_settings s ON s.id
    LEFT JOIN responsible r ON r.responsible = a.responsible AND r.company_id IS NOT DISTINCT FROM a.company_id
    LEFT JOIN contact o ON o.company_id = a.company_id AND o.environment = coalesce(a.environment, 'production')
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() TO service_role;
