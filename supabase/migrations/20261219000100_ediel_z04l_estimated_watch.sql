BEGIN;
-- Z04L efter Z03L. Fristen kommer från regelregistret; databasen räknar ingen egen.
-- Regelns läge styr effekten: bara 'aktiv' sätter utskicket till waiting_attention.
-- Svar: 'created' (ny uppgift), 'existing' (uppgift fanns) eller 'skipped'.
CREATE OR REPLACE FUNCTION public.gridex_record_z04l_overdue_task_v1(
  p_company_id uuid, p_request_id uuid, p_checked_at timestamptz, p_due_at timestamptz,
  p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  request public.outbound_requests%ROWTYPE;
  inserted integer;
  estimated boolean := p_period_from = DATE '2026-12-31';
  task_title text;
  task_description text;
  estimate_metadata jsonb := '{}'::jsonb;
BEGIN
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_checked_at IS NULL OR p_due_at IS NULL
     OR p_rule_id IS DISTINCT FROM 'Z04L-FRIST' OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR p_period_from IS NULL OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell') THEN
    RAISE EXCEPTION 'z04l_overdue_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO request FROM public.outbound_requests r
    WHERE r.company_id = p_company_id AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  -- Bara Z03L, och bara en Z03L som nätet har tagit emot och inte avvisat.
  IF request.message_code IS DISTINCT FROM 'Z03' OR request.request_type IS DISTINCT FROM 'supplier_switch'
     OR request.status NOT IN ('syntax_accepted','application_accepted','acknowledged')
     OR request.sent_at IS NULL THEN
    RETURN 'skipped';
  END IF;
  -- Kontrollera den beräknade fristen mot den egna sändtiden.
  IF p_due_at <= request.sent_at OR p_checked_at <= p_due_at THEN
    RETURN 'skipped';
  END IF;
  -- En återtagen Z03L bevakas inte.
  IF request.source_type = 'supplier_switch_request' AND EXISTS (
    SELECT FROM public.supplier_switch_requests s
    WHERE s.company_id = request.company_id AND s.id = request.source_id
      AND s.status IN ('cancellation_requested','cancellation_sent','cancelled','cancelled_before_start')
  ) THEN
    RETURN 'skipped';
  END IF;

  -- R181/R182. Egen sändtid bevisar inte nätföretagets mottagning.
  IF estimated THEN
    task_title := CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg, uppskattad frist)'
                       ELSE 'Z04L saknas efter uppskattad frist' END;
    task_description := format('Leverantörsbyte %s. Z03L skickades %s. Z04L saknas efter uppskattad frist %s. Kontrollera mottagningstiden med nätföretaget.',request.id,request.sent_at,p_due_at);
    estimate_metadata := jsonb_build_object('estimated',true,'anchorSource','outbound_requests.sent_at');
  ELSE
    task_title := CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg)' ELSE 'Z04L saknas efter fristen' END;
    task_description := format('Leverantörsbyte %s (Z03L levererad %s) har inte fått Z04L inom fristen %s. Kontakta nätföretaget.',request.id,request.sent_at,p_due_at);
  END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_z04_overdue','open',
    CASE WHEN p_period_mode = 'logg' THEN 'low' ELSE 'high' END,
    task_title, task_description,
    p_due_at,
    estimate_metadata || jsonb_build_object('monitor','z04_overdue','checkedAt',p_checked_at,'sourceId',request.id,
      'ruleId',p_rule_id,'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'lage',p_period_mode,
      'anchor','Z03L_LEVERANSTID','anchorAt',request.sent_at,
      'createdBy','ediel_z04l_registry_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'customer_id',request.customer_id,'site_id',request.site_id,
        'metering_point_id',request.metering_point_id,'grid_owner_id',request.grid_owner_id,'request_type',request.request_type,
        'message_family',request.message_family,'message_code',request.message_code,'sent_at',request.sent_at,
        'status',request.status,'external_reference',request.external_reference))
  ) ON CONFLICT (company_id, task_type, ((metadata->>'sourceId')))
    WHERE task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing') AND metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
    DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  -- En loggad uppgift lyfts när perioden är aktiv eller manuell. Den kan inte sänkas igen.
  IF inserted = 0 AND p_period_mode <> 'logg' THEN
    UPDATE public.customer_operation_tasks t
      SET priority = 'high', title = task_title, description = CASE WHEN estimated THEN task_description ELSE t.description END,
          due_at = p_due_at, updated_at = p_checked_at,
          metadata = t.metadata || estimate_metadata || jsonb_build_object('lage',p_period_mode,'checkedAt',p_checked_at,'ruleId',p_rule_id,
            'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'raisedFrom','logg')
      WHERE t.company_id = request.company_id AND t.task_type = 'ediel_z04_overdue'
        AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
        AND t.metadata->>'sourceId' = request.id::text AND t.metadata->>'lage' = 'logg';
  END IF;

  -- Bara en aktiv regel styr utskicket. I 'logg' och 'manuell' är uppgiften hela effekten.
  IF p_period_mode = 'aktiv' THEN
    UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = task_title
      WHERE r.company_id = request.company_id AND r.id = request.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'z04l_overdue_request_update_rejected'; END IF;
  END IF;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
END;
$body$;
COMMIT;
