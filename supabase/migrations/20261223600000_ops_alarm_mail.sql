-- Ägarbeslut 2026-12-22: larm som en person behöver agera snabbt på skickas också med e-post.
--
-- Larmen finns redan som sparade rader. Funktionen gridex_ops_alarm_mail_queue_v1 läser de
-- öppna larm som ännu inte har fått något mejl och pekar ut mottagaren. Minutcronen
-- (/api/cron/ediel/alarm-mail) skriver texten och köar den i tenant_email_outbox, plattformens
-- vanliga utkorg, med dess sändspärrar och omförsök. Mejlet och kvittot per larm
-- (ops_alarm_mails) skrivs i samma transaktion: ett larm ger högst ett mejl.
--
-- Mottagare: den som larmet är tilldelat, annars bolagets registrerade driftkontakt, annars
-- plattformens larmadress. Adressen fylls i av en administratör. Saknas den skickas inget, och
-- sidan för Ediel-inställningar säger det. Utkorgen kräver ett bolag. Larm utan känt bolag
-- skickas därför via det bolag som administratören har valt.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.ops_alarm_mail_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  recipient_email text NOT NULL CHECK (recipient_email = lower(btrim(recipient_email)) AND length(recipient_email) <= 320
    AND recipient_email ~ '^[^@[:space:]<>",;]+@[^@[:space:]<>",;]+\.[^@[:space:]<>",;]+$'),
  -- Bolaget vars utkorg bär larm utan känt bolag. NULL: sådana larm har ingen väg ut.
  sending_company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_alarm_mail_settings_sending_company_idx ON public.ops_alarm_mail_settings USING btree (sending_company_id);
ALTER TABLE public.ops_alarm_mail_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ops_alarm_mail_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ops_alarm_mail_settings TO service_role;
CREATE POLICY ops_alarm_mail_settings_service_role_read ON public.ops_alarm_mail_settings FOR SELECT TO service_role USING (true);

CREATE TABLE IF NOT EXISTS public.ops_alarm_mails (
  event_key text PRIMARY KEY CHECK (length(event_key) BETWEEN 1 AND 200),
  kind text NOT NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  outbox_id uuid REFERENCES public.tenant_email_outbox(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_alarm_mails_company_idx ON public.ops_alarm_mails USING btree (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ops_alarm_mails_outbox_idx ON public.ops_alarm_mails USING btree (outbox_id);
ALTER TABLE public.ops_alarm_mails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ops_alarm_mails FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ops_alarm_mails TO authenticated, service_role;
CREATE POLICY ops_alarm_mails_platform_read ON public.ops_alarm_mails
  FOR SELECT TO authenticated USING ((SELECT public.gridex_user_is_platform_admin()));
CREATE POLICY ops_alarm_mails_service_role_read ON public.ops_alarm_mails FOR SELECT TO service_role USING (true);
CREATE POLICY tenant_lifecycle_select_guard ON public.ops_alarm_mails AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_is_current_session_allowed()) AND ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT public.gridex_user_company_ids())));
CREATE POLICY tenant_lifecycle_insert_guard ON public.ops_alarm_mails AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_update_guard ON public.ops_alarm_mails AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.gridex_can_write_company(company_id)) WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_delete_guard ON public.ops_alarm_mails AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.gridex_can_write_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ops_alarm_mail_settings', 'platform_shared', 'Plattformens larmadress. En enda rad. Bara spara-funktionen skriver, och bara tjänsterollen läser.', NULL, 'migration:20261223600000'),
  ('ops_alarm_mails', 'mixed', 'Kvitto per larm som har fått ett mejl. company_id är larmets bolag. Bara köfunktionen skriver.',
   'Larmet gäller ett original utan känt bolag eller ett plattformsgemensamt certifikat.', 'migration:20261223600000')
ON CONFLICT (table_name) DO NOTHING;

-- Minutcronen läser bara de få öppna raderna, inte hela tabellerna.
CREATE INDEX IF NOT EXISTS customer_operation_tasks_open_alarm_idx ON public.customer_operation_tasks USING btree (task_type, created_at)
  WHERE (task_type = ANY (ARRAY['ediel_response_risk'::text, 'last_resort_urgent_review'::text, 'last_resort_notice'::text]) AND status = ANY (ARRAY['open'::text, 'in_progress'::text, 'blocked'::text]));
CREATE INDEX IF NOT EXISTS ediel_outbox_delivery_uncertain_idx ON public.ediel_outbox USING btree (company_id, updated_at)
  WHERE (status = 'delivery_uncertain'::text);
CREATE INDEX IF NOT EXISTS tenant_email_outbox_ops_alarm_idx ON public.tenant_email_outbox USING btree (company_id, to_email, created_at DESC)
  WHERE (email_type = 'ops.alarm'::text);

-- En aktiv medlem i bolaget eller en aktiv plattformsadministratör. Annars NULL.
CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_staff_email_v1(p_user_id uuid, p_company_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT nullif(lower(btrim(p.email)), '') FROM public.user_profiles p JOIN auth.users u ON u.id = p.id
   WHERE p.id = p_user_id AND p.user_status = 'active' AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (public.canonical_actor_is_platform_admin(p.id) OR EXISTS (SELECT 1 FROM public.company_memberships cm
       WHERE cm.user_id = p.id AND cm.company_id = p_company_id AND cm.status = 'active' AND cm.is_active))
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_staff_email_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Samlingstiden för larmmejl: en driftsinställning, ingen marknadsfrist. Enda stället den står på.
CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_gather_window_v1() RETURNS interval
 LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT interval '5 minutes' $$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_gather_window_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_gather_window_v1() TO service_role;

-- Öppna larm utan mejl. Raden bär bara typ, tider, miljö och länk: aldrig kund, adress,
-- mätpunkt eller meddelandeinnehåll.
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

-- Köar ett mejl för exakt de larm som texten beskriver. Mottagare och bolag kommer från
-- databasen. Har något ändrats sedan läsningen skrivs inget, och nästa körning läser på nytt.
-- Har mottagaren fått ett larmmejl de senaste fem minuterna samlas larmen till nästa mejl. Ett
-- brådskande larm väntar aldrig: då går mejlet direkt, tillsammans med de larm som väntar.
CREATE OR REPLACE FUNCTION public.gridex_queue_ops_alarm_mail_v1(p_outbox_company_id uuid, p_recipient text, p_event_keys text[],
  p_from text, p_subject text, p_html text, p_text text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_outbox constant uuid := gen_random_uuid();
  v_count integer;
BEGIN
  IF coalesce(cardinality(p_event_keys), 0) = 0 OR p_outbox_company_id IS NULL
    OR nullif(btrim(p_recipient), '') IS NULL OR nullif(btrim(p_from), '') IS NULL OR nullif(btrim(p_subject), '') IS NULL OR nullif(btrim(p_html), '') IS NULL THEN
    RAISE EXCEPTION 'ops_alarm_mail_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ops_alarm_mail', 0));
  IF NOT EXISTS (SELECT 1 FROM public.gridex_ops_alarm_mail_queue_v1() q WHERE q.event_key = ANY (p_event_keys) AND q.urgent)
    AND EXISTS (SELECT 1 FROM public.tenant_email_outbox o WHERE o.company_id = p_outbox_company_id AND o.email_type = 'ops.alarm'
      AND o.to_email = p_recipient AND o.created_at > now() - public.gridex_ops_alarm_gather_window_v1()) THEN RETURN 'gathering'; END IF;
  SELECT count(*) INTO v_count FROM public.gridex_ops_alarm_mail_queue_v1() q
   WHERE q.event_key = ANY (p_event_keys) AND q.recipient_email = p_recipient AND q.outbox_company_id = p_outbox_company_id;
  IF v_count <> cardinality(p_event_keys) THEN RETURN 'changed'; END IF;
  INSERT INTO public.tenant_email_outbox (id, company_id, email_type, to_email, from_email, subject, html_body, text_body, status,
    attempts, max_attempts, next_attempt_at, provider_idempotency_key)
  VALUES (v_outbox, p_outbox_company_id, 'ops.alarm', p_recipient, p_from, p_subject, p_html, p_text, 'queued',
    0, 5, now(), 'tenant-email:' || p_outbox_company_id || ':' || v_outbox);
  INSERT INTO public.ops_alarm_mails (event_key, kind, company_id, outbox_id)
  SELECT q.event_key, q.kind, q.company_id, v_outbox FROM public.gridex_ops_alarm_mail_queue_v1() q WHERE q.event_key = ANY (p_event_keys);
  RETURN 'queued';
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_queue_ops_alarm_mail_v1(uuid,text,text[],text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_queue_ops_alarm_mail_v1(uuid,text,text[],text,text,text,text) TO service_role;

-- Läget för administratören: adressen, larm utan mottagare och larmmejl som inte har gått ut.
CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_status_v1() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT jsonb_build_object(
    'recipientEmail', (SELECT s.recipient_email FROM public.ops_alarm_mail_settings s),
    'sendingCompanyId', (SELECT s.sending_company_id FROM public.ops_alarm_mail_settings s),
    'withoutRecipient', (SELECT count(*) FROM public.gridex_ops_alarm_mail_queue_v1() q WHERE q.recipient_email IS NULL OR q.outbox_company_id IS NULL),
    'notDelivered', (SELECT count(*) FROM public.tenant_email_outbox o WHERE o.email_type = 'ops.alarm'
      AND o.status IN ('failed','blocked_tenant_state','delivery_uncertain') AND o.created_at > now() - interval '7 days'))
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_status_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_status_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_save_ops_alarm_mail_settings_v1(p_recipient text, p_sending_company_id uuid, p_actor_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_old jsonb;
BEGIN
  IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'ops_alarm_mail_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_sending_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_sending_company_id) THEN
    RAISE EXCEPTION 'ops_alarm_mail_company_unknown' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_build_object('recipientEmail', s.recipient_email, 'sendingCompanyId', s.sending_company_id) INTO v_old
    FROM public.ops_alarm_mail_settings s FOR UPDATE;
  INSERT INTO public.ops_alarm_mail_settings AS s (recipient_email, sending_company_id, updated_by, updated_at)
  VALUES (lower(btrim(p_recipient)), p_sending_company_id, p_actor_user_id, now())
  ON CONFLICT (id) DO UPDATE SET recipient_email = excluded.recipient_email, sending_company_id = excluded.sending_company_id,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (NULL, p_actor_user_id, 'ops_alarm_mail_settings', 'platform', 'ops_alarm_mail_settings_saved', v_old,
    jsonb_build_object('recipientEmail', lower(btrim(p_recipient)), 'sendingCompanyId', p_sending_company_id), jsonb_build_object('source', 'ediel_settings'));
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_save_ops_alarm_mail_settings_v1(text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_save_ops_alarm_mail_settings_v1(text,uuid,uuid) TO service_role;
