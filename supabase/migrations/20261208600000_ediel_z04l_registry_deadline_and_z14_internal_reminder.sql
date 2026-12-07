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
--    Z03LK och Z03C bevakas inte. Regelns läge styr effekten: i 'aktiv' sätts
--    utskicket till waiting_attention; i 'logg' och 'manuell' skapas bara den
--    interna uppgiften med läget i metadata. En loggad uppgift har titeln
--    'Z04L-bevakning (logg)' och låg prioritet, och den lyfts när perioden
--    blir aktiv.
--    Kandidaterna läses med gridex_z04l_watch_candidates_v1. Den filtrerar bort
--    återtagna Z03L och Z03L som redan har en Z04L-uppgift och bläddrar med
--    nyckeln (sent_at, id), så att inget tak tappar rader. En Z03L utan
--    leveranstid får en manuell uppgift i stället för att tappas.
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

-- Z04L-uppgifter från den här bevakningen: högst en per utskick, bolag och typ.
CREATE UNIQUE INDEX customer_operation_tasks_ediel_z04l_source_uidx
  ON public.customer_operation_tasks (company_id, task_type, ((metadata->>'sourceId')))
  WHERE task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing') AND metadata->>'createdBy' = 'ediel_z04l_registry_monitor';

-- Stöd för kandidatfrågan: Z03 i kvitterat läge, sorterade på (sent_at, id).
CREATE INDEX outbound_requests_z04l_watch_idx
  ON public.outbound_requests (message_code, status, (coalesce(sent_at,'-infinity'::timestamptz)), id)
  WHERE message_code = 'Z03';

-- Kandidater för Z04L-bevakningen, en sida i taget med nyckeln (sent_at, id).
-- Rader utan sent_at kommer först. Återtagna Z03L (leverantörsbytet i samma
-- bolag är annullerat eller på väg att annulleras) och Z03L som redan har en
-- Z04L-uppgift ingår inte, så sidorna fylls bara av rader som kan behöva larm.
CREATE FUNCTION public.gridex_z04l_watch_candidates_v1(
  p_request_types text[], p_min_sent_at timestamptz, p_max_sent_at timestamptz,
  p_after_sent_at timestamptz, p_after_id uuid, p_limit integer
) RETURNS TABLE (id uuid, company_id uuid, request_type text, sent_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
BEGIN
  IF p_request_types IS NULL OR p_min_sent_at IS NULL OR p_max_sent_at IS NULL
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'z04l_candidates_invalid_input' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT r.id, r.company_id, r.request_type, r.sent_at
  FROM public.outbound_requests r
  WHERE r.company_id IS NOT NULL AND r.message_code = 'Z03'
    AND r.request_type = ANY (p_request_types)
    AND r.status IN ('syntax_accepted','application_accepted','acknowledged')
    AND (r.sent_at IS NULL OR (r.sent_at >= p_min_sent_at AND r.sent_at < p_max_sent_at))
    AND NOT EXISTS (SELECT FROM public.supplier_switch_requests s
      WHERE r.source_type = 'supplier_switch_request' AND s.company_id = r.company_id AND s.id = r.source_id
        AND s.status IN ('cancellation_requested','cancellation_sent','cancelled','cancelled_before_start'))
    -- En uppgift i läget aktiv eller manuell avslutar bevakningen av raden. En
    -- loggad uppgift gör det inte: när perioden blir aktiv ska raden larma.
    -- Uppgiften för saknad leveranstid gäller bara så länge sent_at saknas.
    AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t
      WHERE t.company_id = r.company_id AND t.metadata->>'sourceId' = r.id::text
        AND ((t.task_type = 'ediel_z04_overdue' AND t.metadata->>'lage' IN ('aktiv','manuell'))
          OR (t.task_type = 'ediel_z04l_anchor_missing' AND r.sent_at IS NULL)))
    AND (p_after_id IS NULL OR (coalesce(r.sent_at,'-infinity'::timestamptz), r.id)
         > (coalesce(p_after_sent_at,'-infinity'::timestamptz), p_after_id))
  ORDER BY coalesce(r.sent_at,'-infinity'::timestamptz), r.id
  LIMIT p_limit;
END;
$body$;

-- En Z03L utan leveranstid kan inte bevakas (fail closed): manuell uppgift,
-- utskicket rörs inte. Svar: 'created', 'existing' eller 'skipped'.
CREATE FUNCTION public.gridex_record_z04l_anchor_missing_task_v1(
  p_company_id uuid, p_request_id uuid, p_checked_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  request public.outbound_requests%ROWTYPE;
  inserted integer;
BEGIN
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_checked_at IS NULL THEN
    RAISE EXCEPTION 'z04l_anchor_missing_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO request FROM public.outbound_requests r
    WHERE r.company_id = p_company_id AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND OR request.message_code IS DISTINCT FROM 'Z03' OR request.request_type IS DISTINCT FROM 'supplier_switch'
     OR request.sent_at IS NOT NULL
     OR request.status NOT IN ('syntax_accepted','application_accepted','acknowledged') THEN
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
  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_z04l_anchor_missing','open','high',
    'Z04L kan inte bevakas: leveranstid saknas',
    format('Utskick %s är kvitterat men saknar leveranstid, så Z04L-fristen kan inte räknas. Kontrollera utskicket och bevaka Z04L manuellt.',request.id),
    jsonb_build_object('monitor','z04_overdue','checkedAt',p_checked_at,'sourceId',request.id,'ruleId','Z04L-FRIST',
      'reason','anchor_missing','createdBy','ediel_z04l_registry_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'request_type',request.request_type,
        'message_code',request.message_code,'status',request.status,'external_reference',request.external_reference))
  ) ON CONFLICT (company_id, task_type, ((metadata->>'sourceId')))
    WHERE task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing') AND metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
    DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
END;
$body$;

-- Z04L efter Z03L. Fristen kommer från regelregistret; databasen räknar ingen egen.
-- Regelns läge styr effekten: bara 'aktiv' sätter utskicket till waiting_attention.
-- Svar: 'created' (ny uppgift), 'existing' (uppgift fanns) eller 'skipped'.
CREATE FUNCTION public.gridex_record_z04l_overdue_task_v1(
  p_company_id uuid, p_request_id uuid, p_checked_at timestamptz, p_due_at timestamptz,
  p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  request public.outbound_requests%ROWTYPE;
  inserted integer;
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

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_z04_overdue','open',
    CASE WHEN p_period_mode = 'logg' THEN 'low' ELSE 'high' END,
    CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg)' ELSE 'Z04L saknas efter fristen' END,
    format('Leverantörsbyte %s (Z03L levererad %s) har inte fått Z04L inom fristen %s. Kontakta nätföretaget.',request.id,request.sent_at,p_due_at),
    p_due_at,
    jsonb_build_object('monitor','z04_overdue','checkedAt',p_checked_at,'sourceId',request.id,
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
      SET priority = 'high', title = 'Z04L saknas efter fristen', due_at = p_due_at, updated_at = p_checked_at,
          metadata = t.metadata || jsonb_build_object('lage',p_period_mode,'checkedAt',p_checked_at,'ruleId',p_rule_id,
            'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'raisedFrom','logg')
      WHERE t.company_id = request.company_id AND t.task_type = 'ediel_z04_overdue'
        AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
        AND t.metadata->>'sourceId' = request.id::text AND t.metadata->>'lage' = 'logg';
  END IF;

  -- Bara en aktiv regel styr utskicket. I 'logg' och 'manuell' är uppgiften hela effekten.
  IF p_period_mode = 'aktiv' THEN
    UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = 'Z04L saknas efter fristen'
      WHERE r.company_id = request.company_id AND r.id = request.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'z04l_overdue_request_update_rejected'; END IF;
  END IF;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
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

REVOKE ALL ON FUNCTION public.gridex_z04l_watch_candidates_v1(text[],timestamptz,timestamptz,timestamptz,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_z04l_watch_candidates_v1(text[],timestamptz,timestamptz,timestamptz,uuid,integer) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_z04l_anchor_missing_task_v1(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_z04l_anchor_missing_task_v1(uuid,uuid,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_z04l_overdue_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_z04l_overdue_task_v1(uuid,uuid,timestamptz,timestamptz,text,text,date,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_z14_reminders_v1(timestamptz,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_z14_reminders_v1(timestamptz,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_close_z14_reminder_v1(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_close_z14_reminder_v1(uuid,uuid,timestamptz) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
