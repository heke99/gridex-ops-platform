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
     AND public.gridex_metering_day_coverage_seconds_v1(sp.company_id, sp.metering_point_id, sp.customer_id, v_from, v_to)
         < extract(epoch FROM v_to - v_from)
  ON CONFLICT (company_id, metering_point_id, measurement_day) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  -- 2. Öppna dygn: mottagna, efterlysta eller försenade.
  UPDATE public.metering_series_watch w
     SET status = 'mottagen', received_at = p_now, last_checked_at = p_now
    FROM public.customer_supply_periods sp
   WHERE w.company_id = p_company_id AND w.status <> 'mottagen'
     AND sp.id = w.supply_period_id AND sp.company_id = w.company_id
     AND public.gridex_metering_day_coverage_seconds_v1(w.company_id, w.metering_point_id, sp.customer_id,
           w.measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00',
           (w.measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00')
         >= extract(epoch FROM ((w.measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00')
                              - (w.measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00'));
  GET DIAGNOSTICS v_received = ROW_COUNT;

  UPDATE public.metering_series_watch w
     SET status = 'forsenad', last_checked_at = p_now, request_due_since = coalesce(w.request_due_since, w.preliminary_due_at)
   WHERE w.company_id = p_company_id AND w.status IN ('saknas', 'efterlys') AND v_today > w.final_due_date;
  GET DIAGNOSTICS v_overdue = ROW_COUNT;

  UPDATE public.metering_series_watch w
     SET status = 'efterlys', last_checked_at = p_now, request_due_since = w.preliminary_due_at
   WHERE w.company_id = p_company_id AND w.status = 'saknas' AND p_now >= w.preliminary_due_at;
  GET DIAGNOSTICS v_requested = ROW_COUNT;

  UPDATE public.metering_series_watch w SET last_checked_at = p_now
   WHERE w.company_id = p_company_id AND w.status <> 'mottagen' AND w.last_checked_at < p_now;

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
