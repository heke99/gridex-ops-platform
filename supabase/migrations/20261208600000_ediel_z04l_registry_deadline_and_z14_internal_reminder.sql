-- Steg 2 i rättningsplanen 2026-12-07: Z04L-bevakning och Z14-påminnelse.
-- Fel-ID: C1-Z04-BEVAKNING, G-Z04L-24H, C1-HELGDAG.
--
-- 1. Z04L-bevakningen räknar inte längre en egen frist i databasen. Fristen
--    räknas av regelregistret (lib/ediel/rules/frist/Z04L-FRIST.ts) i appen,
--    och den här funktionen tar emot fristens sista tidpunkt (p_due_at) med
--    regelns id och utgåvans hash. Databasen kontrollerar bara att posten är
--    en Z03L (request_type supplier_switch) i positivt kvitterat läge, att den
--    inte är återtagen, att ankaret är leveranstiden (sent_at), att fristen
--    ligger efter ankaret och att fristen har passerat vid p_checked_at.
--    Z03LK och Z03C bevakas inte.
-- 2. Z14-påminnelsen efter 24 timmar är intern. Den skapar en uppgift och rör
--    aldrig utskicket: ingen status, inget failure_reason och ingen nekad- eller
--    timeoutmarkering. Högst en påminnelse per utskick (unikt index).
-- 3. När Z14 kommer stängs påminnelsen idempotent, och bara inom bolaget.
-- 4. gridex_record_inbound_overdue_task_v1 behåller bara kvittensbevakningen
--    (ack_overdue). Den gamla Z04-fristen (24 h från acknowledged_at för alla
--    Z03) och Z14-timeouten (waiting_attention) tas bort.
--
-- Alla funktioner är SECURITY INVOKER med låst search_path och får bara köras
-- av service_role. Inga lagrade data ändras.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_record_inbound_overdue_task_v1(
  p_company_id uuid, p_request_id uuid, p_monitor text,
  p_checked_at timestamptz, p_deadline_minutes integer
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  request public.outbound_requests%ROWTYPE;
  existing_task boolean;
BEGIN
  IF p_monitor IN ('z04_overdue','z14_overdue') THEN
    RAISE EXCEPTION 'inbound_overdue_monitor_retired' USING ERRCODE = '22023';
  END IF;
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_checked_at IS NULL
     OR p_deadline_minutes IS NULL OR p_deadline_minutes < 0
     OR p_monitor IS DISTINCT FROM 'ack_overdue' THEN
    RAISE EXCEPTION 'inbound_overdue_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO request FROM public.outbound_requests r
    WHERE r.company_id = p_company_id AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF request.status NOT IN ('sent','prepared','queued') OR request.acknowledged_at IS NOT NULL
     OR request.sent_at IS NULL OR request.sent_at >= p_checked_at - make_interval(mins => p_deadline_minutes) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (SELECT FROM public.customer_operation_tasks t
    WHERE t.company_id = request.company_id AND t.task_type = 'ediel_ack_overdue'
      AND t.status = 'open' AND t.metadata @> jsonb_build_object('sourceId',request.id)
  ) INTO existing_task;

  UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = 'Ediel-kvittens saknas'
    WHERE r.company_id = request.company_id AND r.id = request.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound_overdue_request_update_rejected';
  END IF;
  IF existing_task THEN RETURN true; END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_ack_overdue','open','high','Ediel-kvittens saknas',
    format('Utskick %s har varit skickat längre än %s minuter utan säker inbound-kvittens.',request.id,p_deadline_minutes),
    jsonb_build_object('monitor',p_monitor,'checkedAt',p_checked_at,'sourceId',request.id,
      'createdBy','batch_7a_overdue_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'customer_id',request.customer_id,'site_id',request.site_id,
        'metering_point_id',request.metering_point_id,'grid_owner_id',request.grid_owner_id,'request_type',request.request_type,
        'message_family',request.message_family,'message_code',request.message_code,'sent_at',request.sent_at,
        'status',request.status,'external_reference',request.external_reference))
  );
  IF NOT FOUND THEN RAISE EXCEPTION 'inbound_overdue_task_insert_rejected'; END IF;
  RETURN true;
END;
$body$;

-- Z04L efter Z03L. Fristen kommer från regelregistret; databasen räknar ingen egen.
-- Svar: 'created' (ny uppgift), 'existing' (öppen uppgift fanns) eller 'skipped'.
CREATE FUNCTION public.gridex_record_z04l_overdue_task_v1(
  p_company_id uuid, p_request_id uuid, p_checked_at timestamptz, p_due_at timestamptz,
  p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  request public.outbound_requests%ROWTYPE;
  existing_task boolean;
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
  -- Ankaret är leveranstiden: fristen ligger efter den och har passerat.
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

  SELECT EXISTS (SELECT FROM public.customer_operation_tasks t
    WHERE t.company_id = request.company_id AND t.task_type = 'ediel_z04_overdue'
      AND t.status = 'open' AND t.metadata @> jsonb_build_object('sourceId',request.id)
  ) INTO existing_task;

  UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = 'Z04L saknas efter fristen'
    WHERE r.company_id = request.company_id AND r.id = request.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'z04l_overdue_request_update_rejected'; END IF;
  IF existing_task THEN RETURN 'existing'; END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_z04_overdue','open','high',
    'Z04L saknas efter fristen',
    format('Leverantörsbyte %s (Z03L levererad %s) har inte fått Z04L inom fristen %s. Kontakta nätföretaget.',request.id,request.sent_at,p_due_at),
    p_due_at,
    jsonb_build_object('monitor','z04_overdue','checkedAt',p_checked_at,'sourceId',request.id,
      'ruleId',p_rule_id,'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'periodMode',p_period_mode,
      'anchor','Z03L_LEVERANSTID','anchorAt',request.sent_at,
      'createdBy','ediel_z04l_registry_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'customer_id',request.customer_id,'site_id',request.site_id,
        'metering_point_id',request.metering_point_id,'grid_owner_id',request.grid_owner_id,'request_type',request.request_type,
        'message_family',request.message_family,'message_code',request.message_code,'sent_at',request.sent_at,
        'status',request.status,'external_reference',request.external_reference))
  );
  IF NOT FOUND THEN RAISE EXCEPTION 'z04l_overdue_task_insert_rejected'; END IF;
  RETURN 'created';
END;
$body$;

-- Högst en Z14-påminnelse per utskick och bolag, oavsett uppgiftens status.
CREATE UNIQUE INDEX customer_operation_tasks_ediel_z14_reminder_source_uidx
  ON public.customer_operation_tasks (company_id, ((metadata->>'sourceId')))
  WHERE task_type = 'ediel_z14_reminder';

-- Intern påminnelse när Z14 inte har kommit p_after_minutes efter positiv
-- kvittens på Z13. Rör aldrig utskicket. Svar: antal nya påminnelser.
CREATE FUNCTION public.gridex_ediel_z14_reminders_v1(
  p_checked_at timestamptz, p_after_minutes integer, p_limit integer
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  created integer;
BEGIN
  IF p_checked_at IS NULL OR p_after_minutes IS NULL OR p_after_minutes < 60
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'z14_reminder_invalid_input' USING ERRCODE = '22023';
  END IF;
  WITH candidates AS (
    SELECT r.* FROM public.outbound_requests r
    WHERE r.company_id IS NOT NULL AND r.message_code = 'Z13'
      AND r.status IN ('syntax_accepted','application_accepted','acknowledged')
      AND r.acknowledged_at < p_checked_at - make_interval(mins => p_after_minutes)
      AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t
        WHERE t.company_id = r.company_id AND t.task_type = 'ediel_z14_reminder'
          AND t.metadata->>'sourceId' = r.id::text)
    ORDER BY r.acknowledged_at, r.id
    LIMIT p_limit
    FOR UPDATE OF r SKIP LOCKED
  ), inserted AS (
    INSERT INTO public.customer_operation_tasks (
      company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata
    )
    SELECT c.company_id,c.customer_id,c.site_id,c.metering_point_id,'ediel_z14_reminder','open','normal',
      'Påminnelse: Z14 har inte kommit',
      format('Mätvärdesåtkomst %s kvitterades %s men Z14 har inte kommit efter %s minuter. Påminnelsen är intern; begäran är varken nekad eller avbruten.',c.id,c.acknowledged_at,p_after_minutes),
      jsonb_build_object('monitor','z14_reminder','internal',true,'checkedAt',p_checked_at,'sourceId',c.id,
        'createdBy','ediel_z14_internal_reminder','outboundRequest',jsonb_build_object(
          'id',c.id,'company_id',c.company_id,'customer_id',c.customer_id,'site_id',c.site_id,
          'metering_point_id',c.metering_point_id,'grid_owner_id',c.grid_owner_id,'request_type',c.request_type,
          'message_family',c.message_family,'message_code',c.message_code,'sent_at',c.sent_at,
          'acknowledged_at',c.acknowledged_at,'external_reference',c.external_reference))
    FROM candidates c
    ON CONFLICT (company_id, ((metadata->>'sourceId'))) WHERE task_type = 'ediel_z14_reminder' DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer INTO created FROM inserted;
  RETURN created;
END;
$body$;

-- Z14 har kommit: stäng påminnelsen för utskicket inom bolaget. Idempotent.
-- Stänger också en öppen uppgift från den tidigare Z14-bevakningen.
CREATE FUNCTION public.gridex_ediel_close_z14_reminder_v1(
  p_company_id uuid, p_request_id uuid, p_closed_at timestamptz
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  closed integer;
BEGIN
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_closed_at IS NULL THEN
    RAISE EXCEPTION 'z14_reminder_close_invalid_input' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_operation_tasks t
    SET status = 'done', resolved_at = p_closed_at, updated_at = p_closed_at,
        metadata = t.metadata || jsonb_build_object('closedBy','z14_received','closedAt',p_closed_at)
    WHERE t.company_id = p_company_id
      AND t.task_type IN ('ediel_z14_reminder','ediel_z14_overdue')
      AND t.metadata->>'sourceId' = p_request_id::text
      AND t.status IN ('open','in_progress','blocked');
  GET DIAGNOSTICS closed = ROW_COUNT;
  RETURN closed;
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_record_z04l_overdue_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_z04l_overdue_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_z14_reminders_v1(timestamptz,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_z14_reminders_v1(timestamptz,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_close_z14_reminder_v1(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_close_z14_reminder_v1(uuid,uuid,timestamptz) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
