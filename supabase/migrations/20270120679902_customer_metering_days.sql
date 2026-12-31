-- Kundkortet: hur många dagar det finns mätvärden för, den här och förra månaden.
-- Läsningen följer den inloggades radregler för mätvärden, mätpunkter och leveransperioder.
CREATE FUNCTION public.gridex_customer_metering_days_v1(p_company_id uuid, p_customer_id uuid)
  RETURNS TABLE(metering_point_id uuid, facility text, month text, days integer, complete_days integer, kwh numeric, month_done boolean)
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  WITH bounds AS (
    SELECT (now() AT TIME ZONE 'Europe/Stockholm')::date AS today,
      (date_trunc('month', now() AT TIME ZONE 'Europe/Stockholm') - interval '1 month')::date AS first_day
  ), days AS (
    -- Bara dagar då vi levererade, till och med i går. Sista leveransdagen räknas med:
    -- slutdatum är inklusiva, bara market_end_at är första ögonblicket efter leveransen.
    -- Marknadstiderna sparas vid midnatt svensk normaltid (UTC+1) hela året. Slutets datum läses därför med Etc/GMT-1, inte med sommartid.
    -- Startens datum läses i svensk tid. Det ger rätt dag både för midnatt normaltid och för svensk midnatt på sommaren (22:00 UTC).
    -- from_at och to_at är den del av den svenska dagen som hör till leveransen.
    SELECT s.metering_point_id AS point_id, d::date AS day,
      min(greatest(d::timestamp AT TIME ZONE 'Europe/Stockholm', s.market_start_at)) AS from_at,
      max(least((d::date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', s.market_end_at)) AS to_at
    FROM public.customer_supply_periods s CROSS JOIN bounds b
    CROSS JOIN LATERAL generate_series(
      greatest(coalesce((s.market_start_at AT TIME ZONE 'Europe/Stockholm')::date, s.actual_start_date, s.start_date), b.first_day)::timestamp,
      least(coalesce(((s.market_end_at - interval '1 microsecond') AT TIME ZONE 'Etc/GMT-1')::date, s.actual_end_date, s.end_date), b.today - 1)::timestamp, interval '1 day') d
    WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id AND s.status IN ('active', 'ending', 'ended', 'confirmed_by_grid_owner')
    GROUP BY 1, 2
  ), points AS (
    SELECT p.id, coalesce(p.site_facility_id, p.metering_point_id) AS facility,
      CASE WHEN p.measurement_type = 'production' THEN 'production' ELSE 'consumption' END AS reading_type
    FROM public.metering_points p
    WHERE p.company_id = p_company_id AND p.id IN (SELECT DISTINCT x.point_id FROM days x)
  ), readings AS MATERIALIZED (
    SELECT v.metering_point_id AS point_id, v.period_start, v.period_end, v.value_kwh
    FROM points p JOIN public.metering_values v ON v.company_id = p_company_id AND v.customer_id = p_customer_id
      AND v.metering_point_id = p.id AND v.reading_type = p.reading_type
    CROSS JOIN bounds b
    WHERE v.is_current AND v.revision_status = 'current' AND v.status IS DISTINCT FROM 'quarantined' AND v.value_kwh IS NOT NULL
      AND v.period_end > v.period_start AND v.period_end > b.first_day::timestamp AT TIME ZONE 'Europe/Stockholm'
      AND v.period_start >= (b.first_day - 32)::timestamp AT TIME ZONE 'Europe/Stockholm'
      AND v.period_start < b.today::timestamp AT TIME ZONE 'Europe/Stockholm'
  ), covered AS (
    SELECT r.point_id, range_agg(tstzrange(r.period_start, r.period_end, '[)')) AS spans FROM readings r GROUP BY r.point_id
  ), energy AS (
    SELECT r.point_id, date_trunc('month', r.period_start AT TIME ZONE 'Europe/Stockholm')::date AS first, sum(r.value_kwh) AS kwh
    FROM readings r JOIN days x ON x.point_id = r.point_id AND x.day = (r.period_start AT TIME ZONE 'Europe/Stockholm')::date
      AND r.period_end > x.from_at AND r.period_start < x.to_at
    GROUP BY 1, 2
  ), months AS (
    SELECT x.point_id, date_trunc('month', x.day::timestamp)::date AS first, count(*)::integer AS days,
      count(*) FILTER (WHERE tstzrange(x.from_at, x.to_at, '[)') <@ c.spans)::integer AS complete_days
    FROM days x LEFT JOIN covered c ON c.point_id = x.point_id
    GROUP BY 1, 2
  )
  SELECT m.point_id, p.facility, to_char(m.first, 'YYYY-MM'), m.days, m.complete_days, e.kwh, (m.first + interval '1 month')::date <= b.today
  FROM months m JOIN points p ON p.id = m.point_id CROSS JOIN bounds b
  LEFT JOIN energy e ON e.point_id = m.point_id AND e.first = m.first
  ORDER BY m.first DESC, p.facility, m.point_id
$$;
REVOKE ALL ON FUNCTION public.gridex_customer_metering_days_v1(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_metering_days_v1(uuid, uuid) TO authenticated;
