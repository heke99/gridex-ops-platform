-- Rättningsplanen 2026-12-07, steg 3 (spår C): anmälan av uppsägning till
-- nätföretaget samma dag (G2-UPPSAGNING-2027; elmarknadslagen 12 kap. 12 §,
-- Svk37). Fristen räknas av regelregistret (UPPSAGNING-ANMALAN-FRIST) i
-- lib/customer-contracts/terminationGridNotice.ts; SQL tar emot frist, regel-id
-- och utgåvans hash och sparar uppgiften, kvittot och bevakningen.
-- Ingen Ediel-sändning: kanal och format saknas (L27-01), så anmälan är en
-- manuell rutin med kvitto och tidsstämpel som registreras i admin.
-- Alla funktioner kräver company_id och körs bara av service_role.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Högst en anmälningsuppgift per avtal och bolag, oavsett status.
CREATE UNIQUE INDEX IF NOT EXISTS customer_operation_tasks_grid_termination_notice_uidx
  ON public.customer_operation_tasks (company_id, ((metadata->>'contractId')))
  WHERE task_type = 'grid_termination_notice';

CREATE OR REPLACE FUNCTION public.gridex_record_termination_grid_notice_task_v1(
  p_company_id uuid, p_customer_contract_id uuid, p_registered_at timestamptz, p_due_at timestamptz,
  p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_source_event text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  contract record;
  inserted integer;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_customer_contract_id IS NULL OR p_registered_at IS NULL OR p_due_at IS NULL OR p_due_at < p_registered_at
     OR p_rule_id IS DISTINCT FROM 'UPPSAGNING-ANMALAN-FRIST'
     OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR p_period_from IS NULL OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell')
     OR p_source_event IS NULL OR p_source_event NOT IN ('termination_notice_received','terminated') THEN
    RAISE EXCEPTION 'termination_notice_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT c.id, c.company_id, c.customer_id INTO contract
    FROM public.customer_contracts c
    WHERE c.company_id = p_company_id AND c.id = p_customer_contract_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_contract_not_in_company' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id, customer_id, task_type, status, priority, title, description, due_at, metadata
  ) VALUES (
    contract.company_id, contract.customer_id, 'grid_termination_notice', 'open', 'high',
    'Anmäl uppsägningen till nätföretaget i dag',
    format('Avtalet %s är uppsagt (registrerat %s). Anmäl uppsägningen till nätföretaget senast %s och registrera kanal och kvitto i admin.',
      contract.id, p_registered_at, p_due_at),
    p_due_at,
    jsonb_build_object('createdBy','termination_grid_notice','contractId',contract.id,'customerId',contract.customer_id,
      'sourceEvent',p_source_event,'registeredAt',p_registered_at,'anchor','UPPSAGNING_REGISTRERAD','anchorAt',p_registered_at,
      'dueAt',p_due_at,'ruleId',p_rule_id,'editionHash',p_edition_hash,'periodFrom',p_period_from,'lage',p_period_mode)
  ) ON CONFLICT (company_id, ((metadata->>'contractId'))) WHERE task_type = 'grid_termination_notice' DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
END;
$body$;

-- Kvitto: när, hur och med vilken referens anmälan gjordes. Sent kvitto sparas
-- också, men markeras som för sent (onTime = false).
CREATE OR REPLACE FUNCTION public.gridex_complete_termination_grid_notice_v1(
  p_company_id uuid, p_task_id uuid, p_notified_at timestamptz, p_channel text, p_receipt_reference text,
  p_actor_user_id uuid, p_recorded_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  task public.customer_operation_tasks%ROWTYPE;
  on_time boolean;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_task_id IS NULL OR p_notified_at IS NULL OR p_recorded_at IS NULL OR p_notified_at > p_recorded_at
     OR nullif(btrim(coalesce(p_channel,'')),'') IS NULL OR length(p_channel) > 200
     OR nullif(btrim(coalesce(p_receipt_reference,'')),'') IS NULL OR length(p_receipt_reference) > 500 THEN
    RAISE EXCEPTION 'termination_notice_receipt_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO task FROM public.customer_operation_tasks t
    WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_task_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF task.status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'termination_notice_task_closed' USING ERRCODE = '55000';
  END IF;
  IF p_notified_at < (task.metadata->>'registeredAt')::timestamptz THEN
    RAISE EXCEPTION 'termination_notice_before_registration' USING ERRCODE = '22023';
  END IF;
  on_time := p_notified_at <= task.due_at;
  UPDATE public.customer_operation_tasks t
    SET status = 'completed', resolved_at = p_recorded_at, updated_at = p_recorded_at, updated_by = p_actor_user_id,
        metadata = t.metadata || jsonb_build_object('notifiedAt',p_notified_at,'channel',btrim(p_channel),
          'receiptReference',btrim(p_receipt_reference),'onTime',on_time,'recordedAt',p_recorded_at,'recordedBy',p_actor_user_id)
    WHERE t.company_id = p_company_id AND t.id = task.id;
  RETURN jsonb_build_object('taskId',task.id,'contractId',task.metadata->>'contractId','onTime',on_time);
END;
$body$;

-- Bevakning: en öppen anmälan vars frist passerat lyfts till brådskande.
CREATE OR REPLACE FUNCTION public.gridex_mark_termination_grid_notice_overdue_v1(
  p_company_id uuid, p_task_id uuid, p_checked_at timestamptz, p_edition_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_task_id IS NULL OR p_checked_at IS NULL OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'termination_notice_invalid_input' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_operation_tasks t
    SET priority = 'urgent', title = 'Uppsägningen är inte anmäld till nätföretaget – fristen har passerat',
        updated_at = p_checked_at,
        metadata = t.metadata || jsonb_build_object('overdue',true,'overdueCheckedAt',p_checked_at,'overdueEditionHash',p_edition_hash)
    WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice'
      AND t.status NOT IN ('completed','cancelled') AND t.due_at < p_checked_at
      AND coalesce((t.metadata->>'overdue')::boolean, false) = false;
  RETURN FOUND;
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_record_termination_grid_notice_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_termination_grid_notice_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_complete_termination_grid_notice_v1(uuid,uuid,timestamptz,text,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_complete_termination_grid_notice_v1(uuid,uuid,timestamptz,text,text,uuid,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_mark_termination_grid_notice_overdue_v1(uuid,uuid,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_mark_termination_grid_notice_overdue_v1(uuid,uuid,timestamptz,text) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
