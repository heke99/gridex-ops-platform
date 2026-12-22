-- R44.3 sistahandsleverans: måldagens slut räknas på ett ställe, stockholmDayEndUtc i
-- lib/time/stockholm.ts. Funktionerna från 20261223100000 tar emot tiden och prövar att den
-- ligger på måldagen i svensk tid. Övrigt innehåll, signaturer och körrättigheter är oförändrade.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_last_resort_sync_tasks_v1(p_case public.customer_cases, p_tasks jsonb, p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state jsonb := p_case.metadata -> 'lastResort';
  v_outcome text := p_case.metadata #>> '{lastResort,close,outcome}';
  v_task jsonb;
BEGIN
  IF EXISTS (SELECT FROM jsonb_array_elements(p_tasks) t WHERE t ->> 'type' IS NULL
      OR t ->> 'type' NOT IN ('last_resort_urgent_review', 'last_resort_request', 'last_resort_takeover', 'last_resort_information', 'last_resort_contract_followup')
      OR nullif(t ->> 'title', '') IS NULL OR length(t ->> 'title') > 200 OR length(coalesce(t ->> 'description', '')) > 2000
      OR length(coalesce(t ->> 'draft', '')) > 4000 OR (t ->> 'dueOn')::date IS NULL
      -- Servern räknar ut dygnets slut (stockholmDayEndUtc). Här prövas bara att tiden ligger på måldagen.
      OR ((t ->> 'dueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (t ->> 'dueOn')::date) THEN
    RAISE EXCEPTION 'last_resort_tasks_invalid' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_operation_tasks t SET
    status = CASE WHEN CASE t.task_type
        WHEN 'last_resort_urgent_review' THEN v_state #>> '{review,effect}' <> 'urgent'
        WHEN 'last_resort_takeover' THEN v_state #> '{steps,takeover}' IS NOT NULL
        WHEN 'last_resort_information' THEN v_state #> '{steps,information}' IS NOT NULL
        WHEN 'last_resort_contract_followup' THEN v_state #> '{steps,contractFollowUp}' IS NOT NULL
        ELSE v_outcome IS NOT NULL AND v_outcome <> 'withdrawn' END THEN 'done' ELSE 'cancelled' END,
    resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
  WHERE t.company_id = p_case.company_id AND t.metadata ->> 'lastResortCaseId' = p_case.id::text
    AND t.status IN ('open', 'in_progress', 'blocked')
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_tasks) planned WHERE planned ->> 'type' = t.task_type);
  FOR v_task IN SELECT value FROM jsonb_array_elements(p_tasks) LOOP
    INSERT INTO public.customer_operation_tasks AS task (company_id, customer_id, site_id, metering_point_id, task_type, status,
      priority, title, description, assigned_to, due_at, metadata, created_by, updated_by)
    VALUES (p_case.company_id, p_case.customer_id, p_case.site_id, p_case.metering_point_id, v_task ->> 'type', 'open',
      CASE v_task ->> 'type' WHEN 'last_resort_urgent_review' THEN 'critical' WHEN 'last_resort_request' THEN 'normal' ELSE 'high' END,
      v_task ->> 'title', v_task ->> 'description', p_case.assigned_to,
      (v_task ->> 'dueAt')::timestamptz,
      jsonb_strip_nulls(jsonb_build_object('createdBy', 'last_resort_supply', 'lastResortTaskKey', p_case.id::text || ':' || (v_task ->> 'type'),
        'lastResortCaseId', p_case.id, 'draft', v_task ->> 'draft', 'editionId', v_state #>> '{review,edition,id}')),
      p_actor_user_id, p_actor_user_id)
    ON CONFLICT (company_id, ((metadata ->> 'lastResortTaskKey'))) WHERE (metadata ->> 'lastResortTaskKey') IS NOT NULL DO UPDATE SET
      status = CASE WHEN task.status IN ('open', 'in_progress', 'blocked') THEN task.status ELSE 'open' END,
      resolved_at = NULL, title = excluded.title, description = excluded.description, assigned_to = excluded.assigned_to,
      due_at = excluded.due_at, metadata = task.metadata || excluded.metadata, updated_at = now(), updated_by = p_actor_user_id;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.gridex_last_resort_open_case_v1(p_company_id uuid, p_actor_user_id uuid, p_case jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state jsonb := p_case -> 'state';
  v_tasks jsonb := p_case -> 'tasks';
  v_effect text := p_case #>> '{state,review,effect}';
  v_message uuid := (p_case ->> 'sourceMessageId')::uuid;
  v_point public.metering_points%rowtype;
  v_case public.customer_cases%rowtype;
  v_key text;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  SELECT * INTO v_point FROM public.metering_points mp
    WHERE mp.id = (p_case ->> 'meteringPointId')::uuid AND mp.company_id = p_company_id AND mp.archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_point_not_in_company' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT FROM public.customers c WHERE c.id = v_point.customer_id AND c.company_id = p_company_id) THEN
    RAISE EXCEPTION 'last_resort_customer_missing' USING ERRCODE = '42501';
  END IF;
  IF (CASE v_point.product_direction WHEN 'consumption' THEN 'withdrawal' WHEN 'production' THEN 'injection' END) IS DISTINCT FROM v_state ->> 'direction' THEN
    RAISE EXCEPTION 'last_resort_direction_unknown' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id AND c.operating_environment = v_state ->> 'environment') THEN
    RAISE EXCEPTION 'last_resort_environment_unknown' USING ERRCODE = '22023';
  END IF;
  IF v_message IS NOT NULL AND NOT EXISTS (SELECT FROM public.ediel_messages m
    WHERE m.id = v_message AND m.company_id = p_company_id AND m.direction = 'inbound') THEN
    RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF v_state ->> 'notifyingGridOwnerId' IS NOT NULL AND NOT EXISTS (SELECT FROM public.grid_owners g
    WHERE g.id = (v_state ->> 'notifyingGridOwnerId')::uuid AND (g.company_id = p_company_id OR g.company_id IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_last_resort_assert_state_v1(p_company_id, v_point.id, v_state, v_tasks);
  IF ((p_case ->> 'nextActionDueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (v_state ->> 'dueOn')::date THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_state -> 'steps' IS DISTINCT FROM '{}'::jsonb OR v_state ->> 'close' IS NOT NULL THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;

  -- Samma händelse för samma punkt och dag är samma ärende, också vid omtag.
  v_key := concat_ws('|', v_state ->> 'environment', v_state ->> 'kind', coalesce(v_state ->> 'section', '-'), v_point.id, v_state ->> 'day');
  INSERT INTO public.customer_cases (id, company_id, customer_id, site_id, metering_point_id, case_type, status, priority, title,
    description, next_action, next_action_due_at, assigned_to, source, source_business_process, source_ediel_message_id, metadata,
    tenant_visible, created_by, updated_by, closed_at)
  VALUES ((p_case ->> 'caseId')::uuid, p_company_id, v_point.customer_id, coalesce(v_point.site_id, v_point.customer_site_id), v_point.id, 'other',
    CASE v_effect WHEN 'none' THEN 'closed' WHEN 'urgent' THEN 'action_required' WHEN 'takeover' THEN 'action_required' ELSE 'open' END,
    CASE v_effect WHEN 'urgent' THEN 'urgent' WHEN 'takeover' THEN 'high' ELSE 'normal' END,
    CASE WHEN v_state ->> 'kind' = 'request' THEN 'Sistahandsleverans: begäran om leverans'
      WHEN v_state ->> 'direction' = 'injection' THEN 'Sistahandsleverans: övertagande av inmatning'
      ELSE 'Sistahandsleverans: övertagande av uttag' END,
    NULL, left(p_case ->> 'nextAction', 500),
    CASE WHEN v_effect <> 'none' THEN (p_case ->> 'nextActionDueAt')::timestamptz END,
    (v_state ->> 'responsibleUserId')::uuid, 'last_resort_supply', 'last_resort_supply', v_message,
    jsonb_build_object('lastResort', v_state || jsonb_build_object('eventKey', v_key, 'revision', 1)), true,
    p_actor_user_id, p_actor_user_id, CASE WHEN v_effect = 'none' THEN now() END)
  ON CONFLICT (company_id, ((metadata #>> '{lastResort,eventKey}')))
    WHERE source_business_process = 'last_resort_supply' AND (metadata #>> '{lastResort,close,outcome}') IS DISTINCT FROM 'withdrawn' DO NOTHING
  RETURNING * INTO v_case;
  IF v_case.id IS NULL THEN
    SELECT * INTO STRICT v_case FROM public.customer_cases c WHERE c.company_id = p_company_id
      AND c.source_business_process = 'last_resort_supply' AND c.metadata #>> '{lastResort,eventKey}' = v_key
      AND (c.metadata #>> '{lastResort,close,outcome}') IS DISTINCT FROM 'withdrawn';
    RETURN jsonb_build_object('status', 'existing', 'caseId', v_case.id);
  END IF;
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    WHERE t.company_id = p_company_id AND t.metadata ->> 'lastResortTaskKey' = 'notice:' || v_message AND t.status IN ('open', 'in_progress', 'blocked');
  PERFORM public.gridex_last_resort_sync_tasks_v1(v_case, v_tasks, p_actor_user_id);
  PERFORM public.gridex_last_resort_event_v1(v_case, 'last_resort_opened', 'Ärendet registrerades och prövades.', p_actor_user_id);
  RETURN jsonb_build_object('status', 'created', 'caseId', v_case.id);
END
$$;

CREATE OR REPLACE FUNCTION public.gridex_last_resort_update_case_v1(
  p_company_id uuid, p_actor_user_id uuid, p_case_id uuid, p_expected_revision integer, p_change jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_case public.customer_cases%rowtype;
  v_old jsonb;
  v_state jsonb := p_change -> 'state';
  v_tasks jsonb := p_change -> 'tasks';
  v_effect text := p_change #>> '{state,review,effect}';
  v_outcome text := p_change #>> '{state,close,outcome}';
  v_contract uuid := (p_change #>> '{state,close,contractId}')::uuid;
  v_event text := p_change ->> 'event';
  v_today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  v_info jsonb := p_change #> '{state,steps,information}';
  v_step jsonb;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  SELECT * INTO v_case FROM public.customer_cases c
    WHERE c.id = p_case_id AND c.company_id = p_company_id AND c.source_business_process = 'last_resort_supply' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_case_not_found' USING ERRCODE = 'P0002'; END IF;
  v_old := v_case.metadata -> 'lastResort';
  IF v_case.status IN ('resolved', 'cancelled', 'closed') THEN RAISE EXCEPTION 'last_resort_case_closed' USING ERRCODE = '55000'; END IF;
  IF (v_old ->> 'revision')::integer IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'last_resort_revision_conflict' USING ERRCODE = '40001';
  END IF;
  IF v_event IS NULL OR v_event NOT IN ('last_resort_reviewed', 'last_resort_choice', 'last_resort_step', 'last_resort_closed')
     OR (v_event = 'last_resort_closed') IS DISTINCT FROM (v_outcome IS NOT NULL)
     -- Händelsen och redan registrerade steg ändras aldrig i efterhand.
     OR jsonb_build_array(v_state -> 'kind', v_state -> 'section', v_state -> 'day', v_state -> 'environment', v_state -> 'direction', v_state -> 'basis')
       IS DISTINCT FROM jsonb_build_array(v_old -> 'kind', v_old -> 'section', v_old -> 'day', v_old -> 'environment', v_old -> 'direction', v_old -> 'basis')
     OR (v_state -> 'steps') @> (v_old -> 'steps') IS NOT TRUE THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_state ->> 'notifyingGridOwnerId' IS NOT NULL AND NOT EXISTS (SELECT FROM public.grid_owners g
    WHERE g.id = (v_state ->> 'notifyingGridOwnerId')::uuid AND (g.company_id = p_company_id OR g.company_id IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_last_resort_assert_state_v1(p_company_id, v_case.metering_point_id, v_state, v_tasks);
  IF ((p_change ->> 'nextActionDueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (v_state ->> 'dueOn')::date THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;

  -- 11 kap. 29–30 §§: villkor med högst 14 dagars uppsägningstid och utan pris bestämt för viss
  -- tid, och en uppmaning med en sista dag. Gäller elanvändare, inte elproducenter.
  IF v_info IS NOT NULL AND (nullif(v_info ->> 'reference', '') IS NULL
     OR ((v_info ->> 'informedOn')::date BETWEEN (v_state ->> 'day')::date AND v_today) IS NOT TRUE
     OR (v_state ->> 'direction' = 'withdrawal' AND (((v_info ->> 'noticeDays')::integer BETWEEN 0 AND 14) IS NOT TRUE
       OR (v_info ->> 'priceFixedForPeriod')::boolean IS NOT FALSE OR nullif(v_info ->> 'termsOfferId', '') IS NULL
       OR ((v_info ->> 'contractBy')::date > (v_info ->> 'informedOn')::date) IS NOT TRUE))
     OR (v_state ->> 'direction' = 'injection' AND v_info ->> 'contractBy' IS NOT NULL)) THEN
    RAISE EXCEPTION 'last_resort_information_invalid' USING ERRCODE = '22023';
  END IF;
  -- Steg hör till ett beslutat övertagande. Finns ett nytt steg ska utfallet vara övertagande.
  FOR v_step IN SELECT value FROM jsonb_each(v_state -> 'steps') LOOP
    IF nullif(v_step ->> 'reference', '') IS NULL OR v_state ->> 'kind' <> 'takeover' THEN
      RAISE EXCEPTION 'last_resort_step_invalid' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF v_state -> 'steps' <> v_old -> 'steps' AND v_effect <> 'takeover' THEN
    RAISE EXCEPTION 'last_resort_step_invalid' USING ERRCODE = '22023';
  END IF;

  IF v_outcome IS NOT NULL THEN
    IF jsonb_array_length(v_tasks) <> 0 OR nullif(btrim(v_state #>> '{close,note}'), '') IS NULL
       OR (CASE v_outcome
         WHEN 'withdrawn' THEN true
         WHEN 'contract_started' THEN v_effect = 'deliver_on_request' AND v_state #>> '{review,decision,agreementChoice,status}' = 'matched' AND v_contract IS NOT NULL
         WHEN 'declined_no_duty' THEN v_effect = 'no_duty'
         WHEN 'referred_other_supplier' THEN v_effect = 'other_supplier'
         WHEN 'takeover_completed' THEN v_effect = 'takeover' AND v_state #> '{steps,takeover}' IS NOT NULL AND v_info IS NOT NULL
           AND (v_state ->> 'direction' = 'injection' OR v_state #> '{steps,contractFollowUp}' IS NOT NULL)
         ELSE false END) IS NOT TRUE THEN
      RAISE EXCEPTION 'last_resort_close_not_allowed' USING ERRCODE = '22023';
    END IF;
    IF v_contract IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_contracts k WHERE k.id = v_contract AND k.company_id = p_company_id
      AND k.customer_id = v_case.customer_id AND k.metering_point_id = v_case.metering_point_id AND k.status IN ('signed', 'active')) THEN
      RAISE EXCEPTION 'last_resort_contract_not_in_case' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.customer_cases c SET
    status = CASE WHEN v_outcome = 'withdrawn' THEN 'cancelled' WHEN v_outcome IS NOT NULL THEN 'resolved'
      WHEN v_effect IN ('urgent', 'takeover') THEN 'action_required' ELSE 'open' END,
    priority = CASE v_effect WHEN 'urgent' THEN 'urgent' WHEN 'takeover' THEN 'high' ELSE 'normal' END,
    next_action = CASE WHEN v_outcome IS NULL THEN left(p_change ->> 'nextAction', 500) END,
    next_action_due_at = CASE WHEN v_outcome IS NULL THEN (p_change ->> 'nextActionDueAt')::timestamptz END,
    assigned_to = (v_state ->> 'responsibleUserId')::uuid,
    customer_contract_id = coalesce(v_contract, c.customer_contract_id),
    metadata = c.metadata || jsonb_build_object('lastResort', v_state || jsonb_build_object('eventKey', v_old -> 'eventKey', 'revision', p_expected_revision + 1)),
    resolved_at = CASE WHEN v_outcome IS NOT NULL THEN now() END,
    closed_at = CASE WHEN v_outcome IS NOT NULL THEN now() END,
    updated_at = now(), updated_by = p_actor_user_id
  WHERE c.id = v_case.id
  RETURNING * INTO v_case;
  PERFORM public.gridex_last_resort_sync_tasks_v1(v_case, v_tasks, p_actor_user_id);
  PERFORM public.gridex_last_resort_event_v1(v_case, v_event, left(p_change ->> 'message', 500), p_actor_user_id);
  RETURN jsonb_build_object('status', 'updated', 'caseId', v_case.id, 'revision', p_expected_revision + 1);
END
$$;

RESET statement_timeout;
RESET lock_timeout;
