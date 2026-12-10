-- Rättningsplanen 2026-12-07, steg 3 (spår C): information till kund med
-- anvisat avtal (G2-ANVISAD-INFO; Elmarknadshandboken 26B s. 75-76,
-- Z04A-SUPPLIER-INFO). Den första notisen köas direkt vid anvisningen
-- (customer_operation_jobs); här schemaläggs den kvartalsvisa informationen som
-- uppgifter med förfallotid. Intervallet räknas av regelregistret
-- (ANVISAD-INFO-FRIST, upprepningManader) i
-- lib/customer-notifications/assignedSupplyInformation.ts.
-- F260 för anvisad leverantör från 2027-07-01 berörs inte.
-- Alla funktioner kräver company_id och körs bara av service_role.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- En uppgift per anvisning och ordningsnummer och bolag.
CREATE UNIQUE INDEX IF NOT EXISTS customer_operation_tasks_assigned_supply_info_uidx
  ON public.customer_operation_tasks (company_id, ((metadata->>'scheduleKey')))
  WHERE task_type = 'assigned_supply_quarterly_info';

CREATE OR REPLACE FUNCTION public.gridex_schedule_assigned_supply_info_v1(
  p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_metering_point_id uuid, p_source_ref text,
  p_assigned_at timestamptz, p_due_at timestamptz, p_sequence integer,
  p_rule_id text, p_edition_hash text, p_period_mode text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  inserted integer;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'assigned_supply_info_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_customer_id IS NULL OR nullif(btrim(coalesce(p_source_ref,'')),'') IS NULL OR length(p_source_ref) > 200
     OR p_assigned_at IS NULL OR p_due_at IS NULL OR p_due_at <= p_assigned_at
     OR p_sequence IS NULL OR p_sequence < 1 OR p_sequence > 100
     OR p_rule_id IS DISTINCT FROM 'ANVISAD-INFO-FRIST'
     OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell') THEN
    RAISE EXCEPTION 'assigned_supply_info_invalid_input' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assigned_supply_info_customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  -- Anläggning och mätpunkt måste tillhöra samma bolag (och kund respektive anläggning).
  IF p_site_id IS NOT NULL THEN
    PERFORM 1 FROM public.customer_sites s
      WHERE s.company_id = p_company_id AND s.id = p_site_id AND s.customer_id = p_customer_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'assigned_supply_info_site_not_in_company' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_metering_point_id IS NOT NULL THEN
    PERFORM 1 FROM public.metering_points mp
      WHERE mp.company_id = p_company_id AND mp.id = p_metering_point_id
        AND (p_site_id IS NULL OR mp.site_id = p_site_id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'assigned_supply_info_metering_point_not_in_company' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, due_at, metadata
  ) VALUES (
    p_company_id, p_customer_id, p_site_id, p_metering_point_id, 'assigned_supply_quarterly_info', 'open', 'normal',
    'Kvartalsinformation till kund med anvisat avtal',
    format('Kunden har anvisat avtal sedan %s. Skicka information om bolagets utbud och om oberoende prisjämförelse senast %s.',
      p_assigned_at, p_due_at),
    p_due_at,
    jsonb_build_object('createdBy','assigned_supply_information','scheduleKey',btrim(p_source_ref) || ':' || p_sequence,
      'sourceRef',btrim(p_source_ref),'sequence',p_sequence,'assignedAt',p_assigned_at,'dueAt',p_due_at,
      'ruleId',p_rule_id,'editionHash',p_edition_hash,'lage',p_period_mode)
  ) ON CONFLICT (company_id, ((metadata->>'scheduleKey'))) WHERE task_type = 'assigned_supply_quarterly_info' DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
END;
$body$;

-- Registrerar att kvartalsinformationen skickats och schemalägger nästa, om
-- p_next_due_at anges (kunden har fortfarande anvisat avtal).
CREATE OR REPLACE FUNCTION public.gridex_complete_assigned_supply_info_v1(
  p_company_id uuid, p_task_id uuid, p_sent_at timestamptz, p_notification_job_id uuid,
  p_next_due_at timestamptz, p_edition_hash text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  task public.customer_operation_tasks%ROWTYPE;
  next_id uuid;
  next_sequence integer;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'assigned_supply_info_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_task_id IS NULL OR p_sent_at IS NULL OR p_notification_job_id IS NULL
     OR (p_next_due_at IS NOT NULL AND p_next_due_at <= p_sent_at)
     OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'assigned_supply_info_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO task FROM public.customer_operation_tasks t
    WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'assigned_supply_quarterly_info'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assigned_supply_info_task_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF task.status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'assigned_supply_info_task_closed' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.customer_operation_jobs j
    WHERE j.company_id = p_company_id AND j.id = p_notification_job_id AND j.customer_id = task.customer_id
      AND j.job_type = 'dispatch_lifecycle_notification';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assigned_supply_info_notification_not_in_company' USING ERRCODE = '42501';
  END IF;

  UPDATE public.customer_operation_tasks t
    SET status = 'completed', resolved_at = p_sent_at, updated_at = p_sent_at, updated_by = p_actor_user_id,
        metadata = t.metadata || jsonb_build_object('sentAt',p_sent_at,'notificationJobId',p_notification_job_id,
          'onTime',p_sent_at <= t.due_at,'completedBy',p_actor_user_id,'continued',p_next_due_at IS NOT NULL)
    WHERE t.company_id = p_company_id AND t.id = task.id;

  IF p_next_due_at IS NOT NULL THEN
    next_sequence := coalesce((task.metadata->>'sequence')::integer, 0) + 1;
    PERFORM public.gridex_schedule_assigned_supply_info_v1(
      p_company_id, task.customer_id, task.site_id, task.metering_point_id, task.metadata->>'sourceRef',
      (task.metadata->>'assignedAt')::timestamptz, p_next_due_at, next_sequence,
      'ANVISAD-INFO-FRIST', p_edition_hash, coalesce(task.metadata->>'lage','manuell'));
    SELECT t.id INTO next_id FROM public.customer_operation_tasks t
      WHERE t.company_id = p_company_id AND t.task_type = 'assigned_supply_quarterly_info'
        AND t.metadata->>'scheduleKey' = (task.metadata->>'sourceRef') || ':' || next_sequence;
  END IF;
  RETURN jsonb_build_object('taskId',task.id,'nextTaskId',next_id,'onTime',p_sent_at <= task.due_at);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_schedule_assigned_supply_info_v1(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_schedule_assigned_supply_info_v1(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_complete_assigned_supply_info_v1(uuid,uuid,timestamptz,uuid,timestamptz,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_complete_assigned_supply_info_v1(uuid,uuid,timestamptz,uuid,timestamptz,text,uuid) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
