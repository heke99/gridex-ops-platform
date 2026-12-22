-- 1. Ett stoppat leverantörsbyte ska fortsätta av sig självt när skälet är borta. Appen prövar skälen på nytt;
--    den här funktionen säger bara vilka oskickade byten som väntar: de som är stoppade av ett automatiskt skäl,
--    och de vars senaste bytesjobb har lämnats för granskning. Stopp från kundärenden och kundbeslut ingår inte
--    (personalen häver dem), inte heller byten som personalen själv har lagt i kön utan bytesjobb.
CREATE FUNCTION public.gridex_list_held_supplier_switches_v1(p_limit integer DEFAULT 20, p_checked_before timestamptz DEFAULT now() - interval '6 hours')
RETURNS TABLE (request_id uuid, company_id uuid, customer_id uuid, site_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT r.id, r.company_id, r.customer_id, coalesce(r.site_id, r.customer_site_id)
    FROM public.supplier_switch_requests r
    JOIN public.companies c ON c.id = r.company_id AND c.status IN ('active', 'onboarding')
    JOIN public.customers k ON k.id = r.customer_id AND k.company_id = r.company_id
   WHERE r.lifecycle_block_id IS NULL
     AND coalesce(r.lifecycle_block_source, '') NOT IN ('customer_case', 'customer_lifecycle_decision', 'customer_operation_task')
     AND r.status IN ('draft', 'queued', 'manual_followup_required')
     AND (r.lifecycle_blocked AND r.lifecycle_block_source IS NOT NULL
       OR r.lifecycle_blocked IS NOT TRUE AND r.paused_at IS NULL AND (SELECT j.status FROM public.customer_operation_jobs j
            WHERE j.company_id = r.company_id AND j.customer_id = r.customer_id AND j.customer_site_id = coalesce(r.site_id, r.customer_site_id)
              AND j.job_type = 'start_supplier_switch' ORDER BY j.created_at DESC, j.id DESC LIMIT 1) IN ('needs_review', 'blocked'))
     AND NOT EXISTS (SELECT 1 FROM public.customer_operation_jobs j WHERE j.company_id = r.company_id AND j.customer_id = r.customer_id
       AND j.customer_site_id = coalesce(r.site_id, r.customer_site_id) AND j.job_type = 'start_supplier_switch' AND j.status = 'running')
     AND r.submitted_at IS NULL AND r.completed_at IS NULL AND r.outbound_z03_message_id IS NULL
     AND coalesce(r.site_id, r.customer_site_id) IS NOT NULL
     AND r.updated_at <= p_checked_before
   -- Ett byte som inte går att pröva får inte skymma de andra.
   ORDER BY random()
   LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
$function$;
REVOKE ALL ON FUNCTION public.gridex_list_held_supplier_switches_v1(integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_list_held_supplier_switches_v1(integer, timestamptz) TO service_role;

-- 2. Nätägaren återkallar den tidigare kundens leveransslut (eller flyttar det) när den nya kundens start redan är
--    bekräftad. Överlappsspärren avvisar då ändringen, så att anläggningen aldrig får två leveranser, och inget
--    ärende kan sparas i den transaktionen. Det mottagna meddelandet finns kvar utan registrerad verkan:
--    därifrån öppnas ett ärende på den nya kunden. Meddelandet och leveranserna läses bara.
CREATE UNIQUE INDEX customer_operation_tasks_withdrawn_supply_end_uidx
  ON public.customer_operation_tasks (company_id, (metadata ->> 'source_message_id'), (metadata ->> 'supply_period_id'))
  WHERE task_type = 'facility_takeover_review' AND metadata ->> 'reason' = 'previous_end_withdrawn';

CREATE FUNCTION public.gridex_open_withdrawn_supply_end_reviews_v1(p_limit integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_opened integer := 0;
  v_closed integer := 0;
BEGIN
  WITH unapplied AS MATERIALIZED (
    SELECT m.id, m.company_id, m.raw_payload FROM public.ediel_messages m
     WHERE m.direction = 'inbound' AND m.message_family = 'PRODAT' AND left(m.message_code, 3) = 'Z05' AND m.raw_payload IS NOT NULL AND m.company_id IS NOT NULL
       AND m.created_at >= statement_timestamp() - interval '60 days'
       AND NOT EXISTS (SELECT 1 FROM gridex_received_sources.supply_source_transitions t WHERE t.source_message_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM public.customer_supply_periods a WHERE a.company_id = m.company_id
                        AND (a.source_end_message_id = m.id OR a.metadata ->> 'endCancellationSource' = m.id::text))
     ORDER BY m.created_at DESC LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)
  ), objects AS (
    SELECT u.id, u.company_id, o.own, public.gridex_normalize_facility_id(o.own ->> 'point') AS facility_id,
           (gridex_received_sources.permission_time_v1(o.own ->> 'end') AT TIME ZONE 'Europe/Stockholm')::date AS end_day
      FROM unapplied u
     CROSS JOIN LATERAL jsonb_array_elements(coalesce(gridex_received_sources.normal_switch_wire_v1(u.raw_payload) -> 'objects', '[]'::jsonb)) AS o(own)
  ), conflicts AS (
    SELECT DISTINCT ON (o.id, n.id) o.id AS message_id, o.company_id, o.facility_id, n.id AS period_id, n.start_date, n.customer_id,
           s.id AS site_id, old.customer_id AS previous_customer_id
      FROM objects o
      JOIN public.metering_points p ON p.company_id = o.company_id AND p.normalized_metering_point_id = o.facility_id
      JOIN public.customer_supply_periods old ON old.company_id = o.company_id AND old.metering_point_id = p.id AND old.status IN ('ending', 'ended')
      JOIN public.customer_supply_periods n ON n.company_id = o.company_id AND n.metering_point_id = p.id AND n.customer_id <> old.customer_id
       AND n.status IN ('active', 'confirmed_by_grid_owner', 'ending') AND n.start_date > coalesce(old.actual_end_date, old.end_date)
      JOIN public.customers k ON k.id = n.customer_id AND k.company_id = o.company_id
      LEFT JOIN public.customer_sites s ON s.id = coalesce(p.customer_site_id, p.site_id) AND s.company_id = o.company_id AND s.customer_id = n.customer_id
     -- Z24: slutet återkallas. Annars ett nytt slutdatum som når in i den nya leveransen.
     WHERE (o.own ->> 'reason' = 'Z24' OR o.end_day > n.start_date)
       -- Ett meddelande om den nya kundens egen leverans hör inte hit.
       AND nullif(o.own ->> 'customerIdentity', '') IS DISTINCT FROM coalesce(nullif(btrim(k.org_number), ''), nullif(btrim(k.personal_number), ''), '-')
     ORDER BY o.id, n.id, coalesce(old.actual_end_date, old.end_date) DESC
  ), opened AS (
    INSERT INTO public.customer_operation_tasks(company_id, customer_id, site_id, task_type, status, priority, title, description, metadata)
    SELECT c.company_id, c.customer_id, c.site_id, 'facility_takeover_review', 'open', 'high', 'Den tidigare kundens leveransslut är återkallat',
           'Nätägaren har återkallat eller flyttat den tidigare kundens leveransslut på anläggnings-ID ' || c.facility_id
             || ', men den här kundens start ' || c.start_date::text || ' är redan bekräftad. Ändringen är inte registrerad, eftersom en anläggning aldrig har två leveranser samtidigt.'
             || ' Kontakta nätägaren och klargör vem som ska ha leveransen. Ska den tidigare kunden ha den måste den här kundens start först återkallas.',
           jsonb_build_object('reason', 'previous_end_withdrawn', 'facility_id', c.facility_id, 'source_message_id', c.message_id,
             'supply_period_id', c.period_id, 'previous_customer_id', c.previous_customer_id)
      FROM conflicts c
    ON CONFLICT DO NOTHING
    RETURNING 1
  ) SELECT count(*) INTO v_opened FROM opened;

  -- Klart av sig självt: ändringen är registrerad, eller den nya leveransen gäller inte längre.
  UPDATE public.customer_operation_tasks t
     SET status = 'done', resolved_at = statement_timestamp(), updated_at = statement_timestamp()
   WHERE t.task_type = 'facility_takeover_review' AND t.metadata ->> 'reason' = 'previous_end_withdrawn' AND t.status IN ('open', 'in_progress', 'blocked')
     AND (EXISTS (SELECT 1 FROM gridex_received_sources.supply_source_transitions x WHERE x.source_message_id::text = t.metadata ->> 'source_message_id' AND x.company_id = t.company_id)
       OR NOT EXISTS (SELECT 1 FROM public.customer_supply_periods n WHERE n.id::text = t.metadata ->> 'supply_period_id' AND n.company_id = t.company_id
                       AND n.status IN ('active', 'confirmed_by_grid_owner', 'ending')));
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN jsonb_build_object('opened', v_opened, 'closed', v_closed);
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_open_withdrawn_supply_end_reviews_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_open_withdrawn_supply_end_reviews_v1(integer) TO service_role;
