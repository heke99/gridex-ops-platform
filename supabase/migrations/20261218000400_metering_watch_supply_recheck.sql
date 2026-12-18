-- R44.3 K06/K07. Mätvärden registreras i fast UTC+01. Rapportfristen följer svensk civil tid.
BEGIN;
CREATE OR REPLACE FUNCTION public.gridex_metering_daily_control_v1(
  p_company_id uuid, p_measurement_day date, p_final_due_date date DEFAULT NULL, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  v_created integer;
  v_received integer;
  v_requested integer;
  v_overdue integer;
  v_today date := (p_now AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF p_company_id IS NULL OR p_measurement_day IS NULL THEN
    RAISE EXCEPTION 'company_and_measurement_day_required' USING ERRCODE = '22004';
  END IF;
  v_from := p_measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00';
  v_to := (p_measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00';

  -- 1. Nya saknade dygn för leveransperioder som täcker hela mätdygnet.
  INSERT INTO public.metering_series_watch (company_id, metering_point_id, supply_period_id, measurement_day,
    preliminary_due_at, final_due_date, first_detected_at, last_checked_at)
  SELECT sp.company_id, sp.metering_point_id, sp.id, p_measurement_day,
         ((p_measurement_day + 1)::timestamp + interval '9 hours') AT TIME ZONE 'Europe/Stockholm',
         coalesce(p_final_due_date, p_measurement_day + 12), p_now, p_now
    FROM public.customer_supply_periods sp
   WHERE sp.company_id = p_company_id
     AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
     AND public.gridex_metering_supply_period_match_v1(sp.company_id, sp.metering_point_id, v_from, v_to) ->> 'supplyPeriodId' = sp.id::text
     AND NOT EXISTS (
       SELECT 1 FROM public.customer_supply_periods other
        WHERE other.company_id = sp.company_id AND other.metering_point_id = sp.metering_point_id
          AND other.id <> sp.id AND other.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
          AND coalesce(other.market_start_at,
                coalesce(other.actual_start_date, other.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') < v_to
          AND coalesce(other.market_end_at,
                (coalesce(other.actual_end_date, other.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
                'infinity'::timestamptz) > v_from
     )
     AND public.gridex_metering_day_coverage_seconds_v1(sp.company_id, sp.metering_point_id, sp.customer_id, v_from, v_to)
         < extract(epoch FROM v_to - v_from)
  ON CONFLICT (company_id, metering_point_id, measurement_day) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  -- Bind alla övergångar till den ursprungliga leveransen för bevakningens
  -- eget mätdygn. Vid rättelse, överlapp eller bortfall lämnas raden orörd.
  WITH eligible AS MATERIALIZED (
    SELECT w.id, w.status AS prior_status, w.preliminary_due_at, w.final_due_date,
           w.company_id, w.metering_point_id, sp.customer_id, bounds.day_start, bounds.day_end
      FROM public.metering_series_watch w
      JOIN public.customer_supply_periods sp
        ON sp.id = w.supply_period_id AND sp.company_id = w.company_id
       AND sp.metering_point_id = w.metering_point_id
      CROSS JOIN LATERAL (
        SELECT w.measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00' AS day_start,
               (w.measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00' AS day_end
      ) bounds
     WHERE w.company_id = p_company_id AND w.status <> 'mottagen'
       AND public.gridex_metering_supply_period_match_v1(
             w.company_id, w.metering_point_id, bounds.day_start, bounds.day_end
           ) ->> 'supplyPeriodId' = w.supply_period_id::text
       AND NOT EXISTS (
         SELECT 1 FROM public.customer_supply_periods other
          WHERE other.company_id = sp.company_id AND other.metering_point_id = sp.metering_point_id
            AND other.id <> sp.id AND other.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
            AND coalesce(other.market_start_at,
                  coalesce(other.actual_start_date, other.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') < bounds.day_end
            AND coalesce(other.market_end_at,
                  (coalesce(other.actual_end_date, other.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
                  'infinity'::timestamptz) > bounds.day_start
       )
     ORDER BY w.id
     FOR UPDATE OF w
  ), decisions AS MATERIALIZED (
    SELECT e.id, e.prior_status,
           CASE
             WHEN public.gridex_metering_day_coverage_seconds_v1(
                    e.company_id, e.metering_point_id, e.customer_id, e.day_start, e.day_end
                  ) >= extract(epoch FROM e.day_end - e.day_start) THEN 'mottagen'
             WHEN e.prior_status IN ('saknas', 'efterlys') AND v_today > e.final_due_date THEN 'forsenad'
             WHEN e.prior_status = 'saknas' AND p_now >= e.preliminary_due_at THEN 'efterlys'
             ELSE e.prior_status
           END AS next_status
      FROM eligible e
  ), changed AS (
    UPDATE public.metering_series_watch w
       SET status = d.next_status,
           last_checked_at = greatest(w.last_checked_at, p_now),
           received_at = CASE WHEN d.next_status = 'mottagen' THEN p_now ELSE w.received_at END,
           request_due_since = CASE WHEN d.next_status IN ('efterlys', 'forsenad')
                                     THEN coalesce(w.request_due_since, w.preliminary_due_at)
                                     ELSE w.request_due_since END
      FROM decisions d
     WHERE w.company_id = p_company_id AND w.id = d.id AND w.status = d.prior_status
       AND (w.status <> d.next_status OR w.last_checked_at < p_now)
    RETURNING d.prior_status, w.status
  )
  SELECT count(*) FILTER (WHERE status = 'mottagen'),
         count(*) FILTER (WHERE status = 'forsenad'),
         count(*) FILTER (WHERE status = 'efterlys')
    INTO v_received, v_overdue, v_requested
    FROM changed WHERE prior_status <> status;

  RETURN jsonb_build_object(
    'companyId', p_company_id, 'measurementDay', p_measurement_day,
    'created', v_created, 'received', v_received, 'requested', v_requested, 'overdue', v_overdue,
    'open', (SELECT count(*) FROM public.metering_series_watch WHERE company_id = p_company_id AND status <> 'mottagen'),
    'quarantinedValues', (SELECT count(*) FROM public.normalized_metering_values
                           WHERE company_id = p_company_id AND status = 'quarantined'),
    'openAttributionAnomalies', (SELECT count(*) FROM public.data_attribution_anomalies
                                  WHERE company_id = p_company_id AND resolved_at IS NULL));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_daily_control_v1(uuid, date, date, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_daily_control_v1(uuid, date, date, timestamptz) TO service_role;
COMMIT;
