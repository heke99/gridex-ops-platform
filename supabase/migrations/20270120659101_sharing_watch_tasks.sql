-- r4456 25.21 (D27, D43): bevakning av energidelning från den 1 april 2027.
-- 1. Begäran (Z13S) som inte har fått svar inom 21 dagar (handboken 26B avsnitt 11.3.5 och 12, fristerna D01-D03).
-- 2. Delning som lades in före den 1 april men aldrig hann begäras. Det gamla sättet är stängt, så någon måste begära på nytt.
-- 3. Eget avslut (Z18S) där rapporteringen skulle ha slutat (nästa dygnsskifte, EIFS 2025:1 12 kap. 10 §) utan bekräftelse (Z15S).
-- Varje händelse blir en uppgift i sitt eget bolag och stängs när den är löst. Inget sänds och ingen rätt ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE UNIQUE INDEX customer_operation_tasks_energy_sharing_watch_uidx ON public.customer_operation_tasks (company_id, task_type, (metadata ->> 'sourceId'))
  WHERE task_type IN ('energy_sharing_request_unanswered', 'energy_sharing_request_again', 'energy_sharing_end_unanswered');

CREATE FUNCTION public.gridex_energy_sharing_watch_tasks_v1(p_environment text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_created integer;
  v_closed integer;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_ediel_smode_effective_v1(v_now) THEN
    RETURN jsonb_build_object('created', 0, 'closed', 0);
  END IF;

  WITH due AS (
    SELECT r.company_id, r.customer_id, 'energy_sharing_request_unanswered' AS task_type, r.id::text AS source_id, 'high' AS priority,
        'Nätägaren har inte svarat på begäran om energidelning' AS title,
        'Nätägaren ska svara inom 21 dagar, även när kunden inte har godkänt. Inget svar har kommit. Kontakta nätägaren. Delningen är inte godkänd och inga mätvärden får användas.' AS description
      FROM public.ediel_energy_sharing_s_requests r
      JOIN public.ediel_messages m ON m.company_id = r.company_id AND m.id = r.outbox_message_id
     WHERE r.environment = p_environment AND r.status = 'sent' AND m.message_sent_at IS NOT NULL
       AND m.ack_outcome IS DISTINCT FROM 'negative'
       AND (m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date + 21 < v_day
       AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_inbound i WHERE i.company_id = r.company_id AND i.environment = r.environment
         AND i.profile IN ('Z14S', 'Z14N') AND i.fields ->> '226' = r.reference)
    UNION ALL
    SELECT l.company_id, a.customer_id, 'energy_sharing_request_again', l.id::text, 'high',
        'Energidelning måste begäras på nytt',
        'Delningen lades in före den 1 april 2027 men begäran till nätägaren hann inte skickas. Det gamla sättet går inte att använda längre. Gör en ny begäran (Z13S) på sidan för energidelning. Bolaget måste först vara öppnat för energidelning.'
      FROM public.energy_sharing_service_links l
      JOIN public.energy_sharing_cases c ON c.company_id = l.company_id AND c.id = l.case_id AND c.status = 'bekraftad'
      JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id AND a.status = 'active' AND a.environment = p_environment
     WHERE NOT public.gridex_ediel_smode_effective_v1(l.created_at)
       AND (a.data_end IS NULL OR a.data_end > v_now)
       AND NOT public.gridex_energy_sharing_requested_v1(l.company_id, l.assignment_id)
       AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = l.company_id AND r.case_id = l.case_id
         AND r.environment = a.environment AND r.status <> 'withdrawn')
    UNION ALL
    SELECT x.company_id, r.customer_id, 'energy_sharing_end_unanswered', x.id::text, 'high',
        'Nätägaren har inte bekräftat att energidelningen har slutat',
        'Slutdagen har passerat men nätägaren har inte bekräftat avslutet (Z15S). Kontakta nätägaren.'
      FROM public.ediel_energy_sharing_s_relations x
      JOIN public.ediel_energy_sharing_s_requests r ON r.company_id = x.company_id AND r.id = x.request_id
     WHERE x.environment = p_environment AND x.end_source = 'Z18S' AND x.end_confirmed_at IS NULL
       AND (x.end_at AT TIME ZONE 'Europe/Stockholm')::date < v_day
       AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_inbound i WHERE i.company_id = x.company_id AND i.environment = x.environment
         AND i.profile = 'Z15S' AND i.fields ->> '325' = x.permission_ref AND i.status = 'held')
  )
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata)
    SELECT d.company_id, d.customer_id, d.task_type, 'open', d.priority, d.title, d.description,
        jsonb_build_object('source', 'energy_sharing_watch', 'sourceId', d.source_id, 'environment', p_environment)
      FROM due d
    ON CONFLICT (company_id, task_type, (metadata ->> 'sourceId'))
      WHERE task_type IN ('energy_sharing_request_unanswered', 'energy_sharing_request_again', 'energy_sharing_end_unanswered') DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now()
   WHERE t.metadata ->> 'environment' = p_environment AND t.status IN ('open', 'in_progress', 'blocked', 'action_required')
     AND CASE t.task_type
       WHEN 'energy_sharing_request_unanswered' THEN EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r
         WHERE r.company_id = t.company_id AND r.id::text = t.metadata ->> 'sourceId'
           AND (r.status <> 'sent' OR EXISTS (SELECT FROM public.ediel_energy_sharing_s_inbound i WHERE i.company_id = r.company_id
             AND i.environment = r.environment AND i.profile IN ('Z14S', 'Z14N') AND i.fields ->> '226' = r.reference)))
       WHEN 'energy_sharing_request_again' THEN NOT EXISTS (SELECT FROM public.energy_sharing_service_links l
         JOIN public.energy_sharing_cases c ON c.company_id = l.company_id AND c.id = l.case_id AND c.status = 'bekraftad'
         JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id AND a.status IN ('active', 'held')
         WHERE l.company_id = t.company_id AND l.id::text = t.metadata ->> 'sourceId' AND (a.data_end IS NULL OR a.data_end > v_now)
           AND NOT public.gridex_energy_sharing_requested_v1(l.company_id, l.assignment_id)
           AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = l.company_id AND r.case_id = l.case_id
             AND r.environment = a.environment AND r.status <> 'withdrawn'))
       WHEN 'energy_sharing_end_unanswered' THEN EXISTS (SELECT FROM public.ediel_energy_sharing_s_relations x
         WHERE x.company_id = t.company_id AND x.id::text = t.metadata ->> 'sourceId' AND x.end_confirmed_at IS NOT NULL)
       ELSE false END;
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN jsonb_build_object('created', v_created, 'closed', v_closed);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_energy_sharing_watch_tasks_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_watch_tasks_v1(text) TO service_role;
COMMIT;
