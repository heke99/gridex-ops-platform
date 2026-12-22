-- J01 / T24 (från 2026-12-31): tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna
-- meddelanden, och en person larmas en gång per byte och steg när 24 timmar är hotade eller har
-- passerat. Tiderna tolkas i lib/ediel/operations/switchT24Watch.ts och utfallet sparas som en
-- regelprövning. Larmet går den befintliga vägen för larmmejl; ingen ny larmkanal skapas.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Ett avvisat Z03 som rättas och skickas igen är en ny begäran i samma ärende, med egna tider.
-- En process per ärende och Z03, så att steg för det avvisade meddelandet aldrig räknas för det nya.
ALTER TABLE public.ediel_switch_t24_processes DROP CONSTRAINT ediel_switch_t24_processes_request_uk;
ALTER TABLE public.ediel_switch_t24_processes ADD CONSTRAINT ediel_switch_t24_processes_request_uk
  UNIQUE (company_id, environment, switch_request_id, original_message_id);

-- Skickade Z03 från och med 2026-12-31 (svensk tid) som inte är slutprövade. Byten vars tid löper
-- prövas vid varje körning. Övriga öppna prövas högst en gång i timmen. De som bara väntar på en
-- registrering prövas när den görs och annars en gång per dygn. Därför hinner de brådskande med.
CREATE FUNCTION public.gridex_switch_t24_candidates_v1(p_checked_at timestamp with time zone, p_limit integer)
    RETURNS TABLE(company_id uuid, request_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT r.company_id, r.id
    FROM public.outbound_requests r
    LEFT JOIN public.ediel_rule_reviews v ON v.company_id = r.company_id AND v.rule_id = 'T24'
     AND v.subject_type = 'outbound_request' AND v.subject_key = r.id::text
    CROSS JOIN LATERAL (SELECT v.id IS NULL OR v.status = 'watch' OR coalesce(v.outcome #>> '{alarm,phase}', '') = 'threatened' AS running) t
   WHERE r.company_id IS NOT NULL AND r.message_code = 'Z03' AND r.request_type = 'supplier_switch'
     AND r.sent_at >= timestamp '2026-12-01 00:00:00' AT TIME ZONE 'Europe/Stockholm' AND r.sent_at <= p_checked_at
     AND (v.id IS NULL OR (v.status <> 'resolved' AND coalesce(v.outcome -> 'final', 'false'::jsonb) = 'false'::jsonb
       AND (t.running OR v.last_reviewed_at <= now() - CASE WHEN v.outcome -> 'awaitsRegistration' = 'true'::jsonb THEN interval '1 day' ELSE interval '1 hour' END)))
   ORDER BY t.running DESC, v.last_reviewed_at NULLS FIRST, r.sent_at, r.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
REVOKE ALL ON FUNCTION public.gridex_switch_t24_candidates_v1(timestamp with time zone, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_t24_candidates_v1(timestamp with time zone, integer) TO service_role;

-- Sparar en T24-prövning, men lämnar en beslutad prövning helt orörd. Beslutet läses under samma lås
-- som sparandet, så ett beslut som fattas medan bevakningen kör skrivs inte över. Bara en ny
-- registrering (p_may_reopen) som ger ett annat utfall än det beslutade kan öppna ärendet.
CREATE FUNCTION public.gridex_switch_t24_record_v1(p_company_id uuid, p_actor_user_id uuid, p_review jsonb, p_may_reopen boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_review ->> 'ruleId' IS DISTINCT FROM 'T24' OR p_review ->> 'subjectType' IS DISTINCT FROM 'outbound_request' THEN
    RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023';
  END IF;
  -- Samma lås som gridex_ediel_rule_review_record_v1.
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'ediel_rule_review', p_company_id, 'T24', 'outbound_request',
    p_review ->> 'subjectKey'), 0));
  SELECT * INTO v_row FROM public.ediel_rule_reviews r
    WHERE r.company_id = p_company_id AND r.rule_id = 'T24' AND r.subject_type = 'outbound_request' AND r.subject_key = p_review ->> 'subjectKey' FOR UPDATE;
  IF v_row.status = 'resolved' AND (p_may_reopen IS NOT TRUE OR v_row.outcome ->> 'result' IS NOT DISTINCT FROM p_review #>> '{outcome,result}') THEN
    RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status);
  END IF;
  RETURN public.gridex_ediel_rule_review_record_v1(p_company_id, p_actor_user_id, p_review);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_switch_t24_record_v1(uuid, uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_t24_record_v1(uuid, uuid, jsonb, boolean) TO service_role;

-- Larmkällorna från 20261223600000 är oförändrade. Tillagt: den sista delen, för T24.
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
    -- T24: 24 timmar för de tekniska stegen i ett byte är hotade eller har passerat. Ett mejl per
    -- byte och steg: varningen och den passerade fristen för samma steg har samma nyckel.
    SELECT 'switch24h:' || v.id || ':' || (v.outcome #>> '{alarm,step}'), 'switch_24h', v.company_id, v.environment, v.last_reviewed_at,
      (v.outcome ->> 'limitAt')::timestamptz, '/admin/operations/switches/' || s.id, v.responsible_user_id, v.outcome #>> '{alarm,phase}' = 'passed'
      FROM public.ediel_rule_reviews v
      JOIN public.supplier_switch_requests s ON s.company_id = v.company_id AND s.id::text = v.input_refs ->> 'switchRequestId'
     WHERE v.rule_id = 'T24' AND v.status IN ('action_required','late') AND v.outcome #>> '{alarm,step}' IS NOT NULL
  )
  SELECT a.event_key, a.kind, a.company_id, c.name, a.environment, a.occurred_at, a.due_at, a.link_path,
    coalesce(a.company_id, s.sending_company_id),
    coalesce(public.gridex_ops_alarm_staff_email_v1(a.responsible, a.company_id),
      CASE WHEN a.company_id IS NOT NULL THEN public.gridex_ops_alarm_staff_email_v1(
        public.gridex_company_operations_contact_user_v1(a.company_id, coalesce(a.environment, 'production')), a.company_id) END,
      s.recipient_email),
    -- Kritiska larm, och larm vars frist är närmare än samlingstiden plus lika lång marginal.
    coalesce(a.critical, false) OR coalesce(a.due_at <= now() + 2 * public.gridex_ops_alarm_gather_window_v1(), false)
    FROM alarm a LEFT JOIN public.companies c ON c.id = a.company_id LEFT JOIN public.ops_alarm_mail_settings s ON s.id
   WHERE NOT EXISTS (SELECT 1 FROM public.ops_alarm_mails m WHERE m.event_key = a.event_key)
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() TO service_role;
