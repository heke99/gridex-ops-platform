-- R44.3 rad 230 (PROV.A27, EDI-avtalet § 7.5): när en sändning får osäker leverans öppnas en
-- återkallelsebevakning för originalet. Den binder sändningsförsöket till kontakten med
-- motparten och till den avtalade fristen. Bedömningen (withdrawalReview) görs i appen och
-- sparas här. Inget i filen ändrar originalet eller utkorgen, och inget ger rätt att sända.
--
-- Uppgifterna sparas i ediel_manual_review_items (issue_type ediel_withdrawal_watch), som redan
-- har en rad per meddelande och ärendetyp, bolagsspärr och bara tjänsterollen som skrivare.
-- CONTRL får ingen bevakning: det finns ingen mottagningsbekräftelse på en CONTRL.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_open_ediel_withdrawal_watch_v1(p_outbox public.ediel_outbox) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  m public.ediel_messages%ROWTYPE;
  v_attempt jsonb;
BEGIN
  IF p_outbox.company_id IS NULL OR p_outbox.current_send_attempt_id IS NULL OR p_outbox.status IS DISTINCT FROM 'delivery_uncertain' THEN RETURN false; END IF;
  SELECT * INTO m FROM public.ediel_messages x WHERE x.id = p_outbox.ediel_message_id AND x.company_id = p_outbox.company_id
    AND x.environment = p_outbox.environment AND x.direction = 'outbound';
  IF NOT FOUND OR m.message_family = 'CONTRL' OR m.raw_payload IS NULL THEN RETURN false; END IF;
  v_attempt := jsonb_build_object('outboxId', p_outbox.id, 'attemptId', p_outbox.current_send_attempt_id, 'uncertainAt', p_outbox.updated_at);
  INSERT INTO public.ediel_manual_review_items AS i (company_id, ediel_message_id, issue_type, title, description, status, payload)
  VALUES (m.company_id, m.id, 'ediel_withdrawal_watch', 'Osäker leverans: pröva återkallelse',
    'Kontakta motparten och registrera avtalsfristen. Skicka inte om meddelandet från den här bevakningen.', 'open',
    jsonb_build_object('environment', m.environment, 'originalSha256', encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex'),
      'attempts', jsonb_build_array(v_attempt), 'history', '[]'::jsonb))
  -- Ett nytt osäkert försök för samma original läggs till i samma bevakning.
  ON CONFLICT (ediel_message_id, issue_type) DO UPDATE
    SET payload = jsonb_set(i.payload, '{attempts}', coalesce(i.payload -> 'attempts', '[]'::jsonb) || v_attempt),
        status = 'open', updated_at = now()
    WHERE i.company_id = excluded.company_id
      AND NOT coalesce(i.payload -> 'attempts', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('attemptId', p_outbox.current_send_attempt_id));
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_open_ediel_withdrawal_watch_v1(public.ediel_outbox) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gridex_open_ediel_withdrawal_watch_tg_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  -- Den osäkra leveransen måste alltid kunna sparas. Misslyckas bevakningen här öppnas den av
  -- minutsvepet (gridex_prepare_ediel_withdrawal_sweep_v1).
  BEGIN PERFORM public.gridex_open_ediel_withdrawal_watch_v1(NEW);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ediel_withdrawal_watch_not_opened %', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_open_ediel_withdrawal_watch_tg_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gridex_open_ediel_withdrawal_watch ON public.ediel_outbox;
CREATE TRIGGER gridex_open_ediel_withdrawal_watch AFTER UPDATE OF status ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status = 'delivery_uncertain' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.gridex_open_ediel_withdrawal_watch_tg_v1();

-- Öppnar bevakningar som saknas och lämnar de öppna till svepet, äldst prövade först. Varje rad
-- läses och prövas sedan i sitt eget bolag.
CREATE OR REPLACE FUNCTION public.gridex_prepare_ediel_withdrawal_sweep_v1(p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE o public.ediel_outbox%ROWTYPE; n integer := 0; v_limit constant integer := least(greatest(coalesce(p_limit, 100), 1), 500);
BEGIN
  FOR o IN SELECT x.* FROM public.ediel_outbox x
    WHERE x.status = 'delivery_uncertain' AND x.company_id IS NOT NULL AND x.current_send_attempt_id IS NOT NULL
      AND x.message_family IS DISTINCT FROM 'CONTRL'
      AND NOT EXISTS (SELECT 1 FROM public.ediel_manual_review_items i WHERE i.ediel_message_id = x.ediel_message_id AND i.issue_type = 'ediel_withdrawal_watch'
        AND i.payload -> 'attempts' @> jsonb_build_array(jsonb_build_object('attemptId', x.current_send_attempt_id)))
    ORDER BY x.updated_at, x.id LIMIT v_limit
  LOOP
    IF public.gridex_open_ediel_withdrawal_watch_v1(o) THEN n := n + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('opened', n, 'watches', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('companyId', w.company_id, 'messageId', w.ediel_message_id) ORDER BY w.updated_at, w.id), '[]'::jsonb)
    FROM (SELECT i.id, i.company_id, i.ediel_message_id, i.updated_at FROM public.ediel_manual_review_items i
      WHERE i.issue_type = 'ediel_withdrawal_watch' AND i.status IN ('open','in_review') AND i.company_id IS NOT NULL
      ORDER BY i.updated_at, i.id LIMIT v_limit) w));
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_prepare_ediel_withdrawal_sweep_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_prepare_ediel_withdrawal_sweep_v1(integer) TO service_role;

-- Bolaget och originalet för en utkorgspost. p_company_id begränsar när ett bolag är valt.
CREATE OR REPLACE FUNCTION public.gridex_ediel_withdrawal_watch_scope_v1(p_outbox_id uuid, p_company_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT jsonb_build_object('companyId', o.company_id, 'messageId', o.ediel_message_id) FROM public.ediel_outbox o
   WHERE o.id = p_outbox_id AND o.company_id IS NOT NULL AND (p_company_id IS NULL OR o.company_id = p_company_id)
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_withdrawal_watch_scope_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_withdrawal_watch_scope_v1(uuid,uuid) TO service_role;

-- Sparar avtalsfristen eller kontakten med motparten. Tidigare uppgift bevaras i history.
CREATE OR REPLACE FUNCTION public.gridex_record_ediel_withdrawal_fact_v1(p_company_id uuid, p_message_id uuid, p_kind text, p_facts jsonb, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_now constant timestamptz := clock_timestamp();
  item public.ediel_manual_review_items%ROWTYPE;
  v_text text;
  v_entry jsonb;
BEGIN
  IF p_actor_user_id IS NULL OR (public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
     AND public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write') IS NOT TRUE) THEN
    RAISE EXCEPTION 'withdrawal_watch_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('deadline','contact') OR jsonb_typeof(p_facts) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023';
  END IF;
  FOREACH v_text IN ARRAY CASE p_kind WHEN 'deadline' THEN ARRAY['expiresAt','agreementReference'] ELSE ARRAY['contactedAt','counterpartyContact','reference','outcome'] END LOOP
    IF nullif(btrim(p_facts ->> v_text), '') IS NULL OR length(p_facts ->> v_text) > 500 THEN
      RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = v_text;
    END IF;
  END LOOP;
  IF p_kind = 'deadline' AND (jsonb_typeof(p_facts -> 'prescribed') IS DISTINCT FROM 'boolean' OR (p_facts ->> 'expiresAt')::timestamptz IS NULL) THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = 'prescribed';
  END IF;
  IF p_kind = 'contact' AND (p_facts ->> 'outcome' NOT IN ('received','missing','unknown') OR (p_facts ->> 'contactedAt')::timestamptz > v_now
     OR (p_facts ->> 'outcome' = 'received') IS DISTINCT FROM (nullif(p_facts ->> 'reportedReceivedAt', '') IS NOT NULL)
     OR (p_facts ->> 'reportedReceivedAt')::timestamptz > (p_facts ->> 'contactedAt')::timestamptz) THEN
    RAISE EXCEPTION 'withdrawal_watch_facts_invalid' USING ERRCODE = '22023', DETAIL = 'outcome';
  END IF;
  SELECT * INTO item FROM public.ediel_manual_review_items i
    WHERE i.company_id = p_company_id AND i.ediel_message_id = p_message_id AND i.issue_type = 'ediel_withdrawal_watch' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_watch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_kind = 'contact' AND (p_facts ->> 'contactedAt')::timestamptz < (item.payload #>> '{attempts,0,uncertainAt}')::timestamptz THEN
    RAISE EXCEPTION 'withdrawal_watch_contact_before_attempt' USING ERRCODE = '22023';
  END IF;
  -- Ett dubbelt inskick av samma uppgift ger ingen ny historikrad.
  IF (item.payload -> p_kind) - ARRAY['recordedAt','recordedBy'] = p_facts THEN RETURN item.payload; END IF;
  v_entry := p_facts || jsonb_build_object('recordedAt', v_now, 'recordedBy', p_actor_user_id);
  UPDATE public.ediel_manual_review_items i
    SET status = 'in_review', updated_at = v_now,
        payload = i.payload || jsonb_build_object(p_kind, v_entry,
          'history', coalesce(i.payload -> 'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('kind', p_kind, 'facts', v_entry)))
    WHERE i.id = item.id RETURNING * INTO item;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_manual_review_item', item.id::text, 'ediel_withdrawal_' || p_kind || '_recorded', p_facts,
    jsonb_build_object('ediel_message_id', p_message_id, 'attempts', item.payload -> 'attempts'));
  RETURN item.payload;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_record_ediel_withdrawal_fact_v1(uuid,uuid,text,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_ediel_withdrawal_fact_v1(uuid,uuid,text,jsonb,uuid) TO service_role;

-- Sparar bedömningen. När fristen har gått ut och återkallelse ska prövas, eller leveransen
-- fortfarande är okänd, får den ansvariga exakt en uppgift i samma transaktion.
CREATE OR REPLACE FUNCTION public.gridex_save_ediel_withdrawal_review_v1(p_company_id uuid, p_message_id uuid, p_review jsonb, p_checked_at timestamptz) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  item public.ediel_manual_review_items%ROWTYPE;
  v_state constant text := p_review ->> 'state';
  v_expires timestamptz;
  v_environment text;
  v_responsible uuid;
BEGIN
  IF v_state IS NULL OR v_state NOT IN ('uncertain','not_applicable','waiting','review_now') OR p_review -> 'authorizeSend' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'withdrawal_review_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO item FROM public.ediel_manual_review_items i
    WHERE i.company_id = p_company_id AND i.ediel_message_id = p_message_id AND i.issue_type = 'ediel_withdrawal_watch' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_watch_not_found' USING ERRCODE = 'P0002'; END IF;
  -- updated_at roterar svepets kö, så att många öppna bevakningar inte skymmer varandra.
  UPDATE public.ediel_manual_review_items i
    SET payload = CASE WHEN i.payload #> '{review,result}' IS DISTINCT FROM p_review
          THEN i.payload || jsonb_build_object('review', jsonb_build_object('result', p_review, 'checkedAt', p_checked_at)) ELSE i.payload END,
        status = CASE WHEN v_state = 'not_applicable' THEN 'resolved' WHEN i.status = 'resolved' THEN 'in_review' ELSE i.status END,
        updated_at = greatest(i.updated_at, p_checked_at)
    WHERE i.id = item.id;
  IF v_state = 'not_applicable' THEN
    UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = p_checked_at, updated_at = p_checked_at
      WHERE t.company_id = p_company_id AND t.task_type = 'ediel_response_risk' AND t.metadata ->> 'eventKey' = 'withdrawal:' || p_message_id
        AND t.status IN ('open','in_progress','blocked');
  END IF;
  v_expires := (item.payload #>> '{deadline,expiresAt}')::timestamptz;
  IF v_expires IS NULL OR v_expires > p_checked_at OR v_state NOT IN ('uncertain','review_now') THEN RETURN 'saved'; END IF;
  v_environment := item.payload ->> 'environment';
  v_responsible := public.gridex_company_operations_contact_user_v1(p_company_id, v_environment);
  INSERT INTO public.customer_operation_tasks (company_id, task_type, status, priority, title, description, assigned_to, due_at, metadata)
  VALUES (p_company_id, 'ediel_response_risk', 'open', CASE WHEN v_environment = 'production' THEN 'critical' ELSE 'high' END,
    CASE WHEN v_state = 'review_now' THEN 'Pröva återkallelse: meddelandet togs inte emot i tid' ELSE 'Avtalsfristen har gått ut och leveransen är okänd' END
      || CASE WHEN v_environment = 'test' THEN ' (test)' ELSE '' END,
    'Avtalsfristen gick ut ' || to_char(v_expires AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS') || ' svensk tid. Utan återkallelse kan meddelandet vara bindande. Skicka inte om det härifrån.'
      || CASE WHEN v_responsible IS NULL THEN ' Bolaget har ingen driftkontakt som är aktiv användare, så uppgiften saknar ansvarig.' ELSE '' END,
    v_responsible, v_expires,
    jsonb_build_object('source', 'ediel_withdrawal_watch', 'eventKey', 'withdrawal:' || p_message_id, 'cause', 'withdrawal_review', 'state', v_state,
      'edielMessageId', p_message_id, 'environment', v_environment, 'attempts', item.payload -> 'attempts',
      'responsible', CASE WHEN v_responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END))
  ON CONFLICT (company_id, ((metadata ->> 'eventKey'::text))) WHERE (task_type = 'ediel_response_risk'::text) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'notified' ELSE 'saved' END;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_save_ediel_withdrawal_review_v1(uuid,uuid,jsonb,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_save_ediel_withdrawal_review_v1(uuid,uuid,jsonb,timestamptz) TO service_role;
