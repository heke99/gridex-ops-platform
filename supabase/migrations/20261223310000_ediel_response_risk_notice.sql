-- R44.3 rad 188 (R-ALLM-X-063): en ansvarig aviseras när svarstiden för en kvittens hotas,
-- när mottagande part är oklar eller när ombudets mandat saknas. En avisering per händelse.
--
-- Kanalerna finns redan i OPS:
--   * känt bolag: en uppgift i customer_operation_tasks (Uppgifter och Driftöversikt),
--     tilldelad bolagets registrerade driftkontakt när den är exakt en aktiv medlem;
--   * okänt bolag: posten i ediel_unresolved_items (Osäkra matchningar), som bara
--     plattformsadministratörer läser. Ett okänt meddelande visas aldrig för ett bolag.
-- Aviseringen skrivs av triggrar i samma transaktion som klockan byter nivå eller mejlet
-- hålls. Den kan därför inte tappas om svepet eller pollningen avbryts efteråt, och de unika
-- indexen gör att en omkörning eller samtidig körning inte ger en andra avisering.
--
-- Normaltiden på 3 minuter (contrl_normal_due) aviseras inte: den är inte svarsfristen, och
-- utkorgen töms var femte minut, så den passeras i normal drift.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE UNIQUE INDEX IF NOT EXISTS customer_operation_tasks_ediel_response_risk_uidx
  ON public.customer_operation_tasks USING btree (company_id, ((metadata ->> 'eventKey'::text)))
  WHERE (task_type = 'ediel_response_risk'::text);
CREATE UNIQUE INDEX IF NOT EXISTS ediel_unresolved_items_response_risk_uidx
  ON public.ediel_unresolved_items USING btree (((extracted_identifiers #>> '{responseRisk,eventKey}'::text[])))
  WHERE ((extracted_identifiers #>> '{responseRisk,eventKey}'::text[]) IS NOT NULL);

-- Bolagets registrerade driftkontakt (aktörsinställningen, annars bolagets uppgift). NULL när
-- ingen är registrerad eller när adressen inte är exakt en aktiv medlem. Ingen annan väljs.
CREATE OR REPLACE FUNCTION public.gridex_company_operations_contact_user_v1(p_company_id uuid, p_environment text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  WITH contact AS (
    SELECT lower(btrim(coalesce(
      (SELECT CASE WHEN count(DISTINCT lower(btrim(s.operations_contact_email))) = 1 THEN min(s.operations_contact_email) END
         FROM public.ediel_actor_settings s
        WHERE s.company_id = p_company_id AND s.environment = p_environment AND s.is_active
          AND nullif(btrim(s.operations_contact_email), '') IS NOT NULL),
      (SELECT c.operations_contact ->> 'email' FROM public.companies c WHERE c.id = p_company_id)))) AS email
  ), member AS (
    SELECT DISTINCT cm.user_id
      FROM contact
      JOIN public.user_profiles profile ON lower(btrim(profile.email)) = contact.email
      JOIN auth.users account ON account.id = profile.id
      JOIN public.company_memberships cm ON cm.user_id = profile.id AND cm.company_id = p_company_id
     WHERE nullif(contact.email, '') IS NOT NULL AND profile.user_status = 'active'
       AND cm.status = 'active' AND cm.is_active
       AND account.deleted_at IS NULL AND (account.banned_until IS NULL OR account.banned_until <= now())
  )
  SELECT CASE WHEN count(*) = 1 THEN min(member.user_id::text)::uuid END FROM member
$$;
REVOKE ALL ON FUNCTION public.gridex_company_operations_contact_user_v1(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_company_operations_contact_user_v1(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_notify_ediel_ack_deadline_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  -- Mottagningsklockan och avsändarklockan för CONTRL bevakar samma uteblivna svar.
  v_answer constant text := CASE WHEN NEW.timer_type = 'aperak_due' THEN 'APERAK' ELSE 'CONTRL' END;
  v_key constant text := NEW.ediel_message_id::text || ':' || CASE WHEN NEW.timer_type = 'aperak_due' THEN 'APERAK' ELSE 'CONTRL' END;
  v_expired constant boolean := NEW.status = 'expired';
  v_message public.ediel_messages%ROWTYPE;
  v_responsible uuid;
BEGIN
  IF NEW.status IN ('resolved','cancelled') THEN
    UPDATE public.customer_operation_tasks t
       SET status = 'done', resolved_at = NEW.updated_at, updated_at = NEW.updated_at, updated_by = NEW.updated_by
     WHERE t.company_id = NEW.company_id AND t.task_type = 'ediel_response_risk' AND t.metadata ->> 'eventKey' = v_key
       AND t.status IN ('open','in_progress','blocked')
       AND NOT EXISTS (SELECT 1 FROM public.ediel_sla_timers x
         WHERE x.ediel_message_id = NEW.ediel_message_id AND x.id <> NEW.id AND x.status IN ('critical','expired')
           AND (x.timer_type = 'aperak_due') = (NEW.timer_type = 'aperak_due')
           AND x.timer_type IN ('contrl_due','contrl_sender_due','aperak_due'));
    RETURN NULL;
  END IF;

  SELECT * INTO v_message FROM public.ediel_messages m WHERE m.id = NEW.ediel_message_id AND m.company_id = NEW.company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_responsible := public.gridex_company_operations_contact_user_v1(NEW.company_id, v_message.environment);
  INSERT INTO public.customer_operation_tasks AS t
    (company_id, customer_id, task_type, status, priority, title, description, assigned_to, due_at, metadata, created_by, updated_by)
  VALUES (NEW.company_id,
    (SELECT c.id FROM public.customers c WHERE c.id = v_message.customer_id AND c.company_id = NEW.company_id),
    'ediel_response_risk', 'open', CASE WHEN v_message.environment = 'production' THEN 'critical' ELSE 'high' END,
    CASE WHEN v_expired THEN 'Svarstiden har passerat: ' ELSE 'Svarstiden hotas: ' END || v_answer || ' är inte sänd'
      || CASE WHEN v_message.environment = 'test' THEN ' (test)' ELSE '' END,
    'Svaret på ' || concat_ws(' ', v_message.message_family, v_message.message_code) || ' ska vara sänt senast '
      || to_char(NEW.due_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS') || ' svensk tid. Kontrollera meddelandet och utkorgen.'
      || CASE WHEN v_responsible IS NULL THEN ' Bolaget har ingen driftkontakt som är aktiv användare, så uppgiften saknar ansvarig.' ELSE '' END,
    v_responsible, NEW.due_at,
    jsonb_build_object('source', 'ediel_ack_deadline', 'eventKey', v_key, 'cause', 'response_time_threatened', 'answer', v_answer,
      'edielMessageId', NEW.ediel_message_id, 'environment', v_message.environment, 'timerId', NEW.id, 'timerType', NEW.timer_type,
      'level', NEW.status, 'dueAt', NEW.due_at, 'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END),
    NEW.updated_by, NEW.updated_by)
  ON CONFLICT (company_id, ((metadata ->> 'eventKey'::text))) WHERE (task_type = 'ediel_response_risk'::text)
  -- Samma händelse blir aldrig en ny avisering. Går fristen ut säger den öppna uppgiften det.
  DO UPDATE SET title = excluded.title, metadata = t.metadata || jsonb_build_object('level', 'expired'), updated_at = NEW.updated_at
    WHERE v_expired AND t.status IN ('open','in_progress','blocked') AND t.metadata ->> 'level' IS DISTINCT FROM 'expired';
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_notify_ediel_ack_deadline_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gridex_notify_ediel_ack_deadline ON public.ediel_sla_timers;
CREATE TRIGGER gridex_notify_ediel_ack_deadline
  AFTER UPDATE OF status ON public.ediel_sla_timers FOR EACH ROW
  WHEN (NEW.company_id IS NOT NULL AND OLD.status IS DISTINCT FROM NEW.status
    AND NEW.status IN ('critical','expired','resolved','cancelled')
    AND NEW.timer_type IN ('contrl_due','contrl_sender_due','aperak_due'))
  EXECUTE FUNCTION public.gridex_notify_ediel_ack_deadline_v1();

-- Ett läsbart original utan bolag väntar på ett beslut medan svarsfristen löper.
CREATE OR REPLACE FUNCTION public.gridex_notify_unattributed_ediel_original_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_cause constant text := CASE WHEN NEW.match_payload #>> '{tenant,shared,identityHold}' = 'mandate_missing'
    THEN 'mandate_missing' ELSE 'party_unclear' END;
  v_reason constant text := CASE WHEN NEW.match_payload #>> '{tenant,shared,identityHold}' = 'mandate_missing'
    THEN 'Ombudets mandat för mottagaren saknas eller är ofullständigt. Komplettera avtal, mandat per roll och godkännande.'
    ELSE 'Mottagande part är oklar. Avgör vem originalet gäller.' END;
  v_due timestamptz;
  v_risk jsonb;
  v_item uuid;
BEGIN
  -- Originalet har fått sitt bolag: aviseringen är besvarad och bolagets egna klockor tar över.
  IF NEW.company_id IS NOT NULL THEN
    UPDATE public.ediel_unresolved_items SET status = 'resolved', resolved_at = now(), updated_at = now()
     WHERE company_id IS NULL AND extracted_identifiers #>> '{responseRisk,eventKey}' = NEW.id::text AND status IN ('open','manual_review');
    RETURN NULL;
  END IF;
  BEGIN
    IF gridex_ediel_rules.param('ACK-FRIST-30MIN', 'enhet', NEW.received_at) #>> '{}' = 'minuter' THEN
      v_due := NEW.received_at + make_interval(mins => (gridex_ediel_rules.param('ACK-FRIST-30MIN', 'langd', NEW.received_at) #>> '{}')::integer);
    END IF;
  EXCEPTION WHEN OTHERS THEN v_due := NULL; -- Fristen är okänd. Aviseringen skrivs ändå.
  END;
  v_risk := jsonb_build_object('responseRisk', jsonb_build_object('eventKey', NEW.id, 'cause', v_cause, 'matchStatus', NEW.match_status,
    'receivedAt', NEW.received_at, 'dueAt', v_due, 'notifiedAt', NEW.updated_at));

  -- Den tekniska incidenten för samma original är redan aviseringen när den finns.
  UPDATE public.ediel_unresolved_items u
     SET severity = 'critical', reason = v_reason || coalesce(' ' || nullif(u.reason, ''), ''), updated_at = now(),
         extracted_identifiers = u.extracted_identifiers || v_risk
   WHERE u.id = (SELECT x.id FROM public.ediel_unresolved_items x
       WHERE x.company_id IS NULL AND x.extracted_identifiers ->> 'inboundEmailMessageId' = NEW.id::text AND x.status IN ('open','manual_review')
         AND NOT EXISTS (SELECT 1 FROM public.ediel_unresolved_items n WHERE n.extracted_identifiers #>> '{responseRisk,eventKey}' = NEW.id::text)
       ORDER BY x.created_at, x.id LIMIT 1)
  RETURNING u.id INTO v_item;
  IF v_item IS NULL THEN
    INSERT INTO public.ediel_unresolved_items (company_id, inbound_email_message_id, environment, issue_type, severity, status, reason,
      message_family, message_code, raw_sender, raw_receiver, raw_interchange_reference, extracted_identifiers)
    VALUES (NULL, NEW.id, NEW.environment, 'ediel_response_risk', 'critical', 'open', v_reason,
      NEW.message_family, NEW.message_code, NEW.sender_ediel_id, NEW.receiver_ediel_id, NEW.interchange_reference,
      jsonb_build_object('inboundEmailMessageId', NEW.id) || v_risk)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_notify_unattributed_ediel_original_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gridex_notify_unattributed_ediel_original ON public.inbound_email_messages;
CREATE TRIGGER gridex_notify_unattributed_ediel_original
  AFTER UPDATE OF processing_status, match_status ON public.inbound_email_messages FOR EACH ROW
  WHEN (NEW.company_id IS NULL AND NEW.processing_status = 'manual_review' AND NEW.raw_edifact_payload IS NOT NULL
    AND NEW.message_family IS DISTINCT FROM 'CONTRL'
    AND (OLD.processing_status IS DISTINCT FROM NEW.processing_status OR OLD.match_status IS DISTINCT FROM NEW.match_status))
  EXECUTE FUNCTION public.gridex_notify_unattributed_ediel_original_v1();

DROP TRIGGER IF EXISTS gridex_close_unattributed_ediel_original_notice ON public.inbound_email_messages;
CREATE TRIGGER gridex_close_unattributed_ediel_original_notice
  AFTER UPDATE OF company_id ON public.inbound_email_messages FOR EACH ROW
  WHEN (OLD.company_id IS NULL AND NEW.company_id IS NOT NULL)
  EXECUTE FUNCTION public.gridex_notify_unattributed_ediel_original_v1();
