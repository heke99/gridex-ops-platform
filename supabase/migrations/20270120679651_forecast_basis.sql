-- Prognosens underlag: samma urval som månadsförbrukningen, täckning per månad,
-- uppgifterna som gällde vid körningen och kompletta filterval.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Ersatta värden, produktion och rader utan värde räknas inte som förbrukning.
CREATE OR REPLACE FUNCTION public.gridex_forecast_metering_period_totals_v1(p_company_id uuid, p_metering_point_id uuid, p_period_start timestamp with time zone, p_period_end timestamp with time zone)
 RETURNS TABLE(total_kwh numeric, value_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL
    OR p_period_start IS NULL OR p_period_end IS NULL
    OR p_period_end <= p_period_start THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'forecast_metering_period_scope_invalid';
  END IF;

  RETURN QUERY
  SELECT coalesce(pg_catalog.sum(coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity)), 0::numeric),
         pg_catalog.count(*)
  FROM public.metering_values_readable_v1 AS mv
  WHERE mv.company_id = p_company_id
    AND mv.metering_point_id = p_metering_point_id
    AND mv.period_start >= p_period_start
    AND mv.period_start < p_period_end
    AND coalesce(mv.is_current, true) AND coalesce(mv.reading_type, 'consumption') = 'consumption'
    AND coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity) IS NOT NULL;
END;
$function$;

-- Svenska månader från och med p_from till och med p_to, högst tolv. coverage är
-- den andel av månaden som värdena täcker. Överlappande värden räknas en gång.
CREATE FUNCTION public.gridex_forecast_metering_history_v1(p_company_id uuid, p_metering_point_id uuid, p_from date, p_to date)
 RETURNS TABLE(month date, total_kwh numeric, value_count bigint, coverage numeric)
 LANGUAGE plpgsql STABLE
 SET search_path TO ''
 SET timezone TO 'Europe/Stockholm'
AS $function$
DECLARE
  -- timestamptz: en jämförelse med date når inte indexet genom den skyddade vyn.
  v_from timestamptz := pg_catalog.date_trunc('month', p_from::timestamp);
  v_to timestamptz := pg_catalog.date_trunc('month', p_to::timestamp) + interval '1 month';
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL OR v_from IS NULL OR v_to IS NULL
    OR v_to <= v_from OR v_to > v_from + interval '12 months' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'forecast_metering_history_scope_invalid';
  END IF;

  RETURN QUERY
  WITH readings AS (
    SELECT pg_catalog.date_trunc('month', mv.period_start)::date AS reading_month,
      coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity) AS kwh,
      CASE WHEN mv.period_end > mv.period_start THEN
        pg_catalog.tstzrange(mv.period_start, least(mv.period_end,
          pg_catalog.date_trunc('month', mv.period_start) + interval '1 month')) END AS covered
    FROM public.metering_values_readable_v1 AS mv
    WHERE mv.company_id = p_company_id AND mv.metering_point_id = p_metering_point_id
      AND mv.period_start >= v_from AND mv.period_start < v_to
      AND coalesce(mv.is_current, true) AND coalesce(mv.reading_type, 'consumption') = 'consumption'
      AND coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity) IS NOT NULL
  ), months AS (
    SELECT r.reading_month, pg_catalog.sum(r.kwh) AS kwh, pg_catalog.count(*) AS readings,
      pg_catalog.range_agg(r.covered) FILTER (WHERE r.covered IS NOT NULL) AS covered
    FROM readings AS r GROUP BY r.reading_month
  )
  SELECT m.reading_month, m.kwh, m.readings, coalesce((
    SELECT pg_catalog.sum(extract(epoch FROM upper(part) - lower(part))) FROM pg_catalog.unnest(m.covered) AS part
  ) / extract(epoch FROM (m.reading_month + interval '1 month')::timestamptz - m.reading_month::timestamptz), 0)
  FROM months AS m ORDER BY m.reading_month;
END;
$function$;
REVOKE ALL ON FUNCTION public.gridex_forecast_metering_history_v1(uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_forecast_metering_history_v1(uuid,uuid,date,date) TO service_role;

-- Status, mätmetod och kundtyp när prognosen gjordes. Äldre rader saknar uppgifterna.
ALTER TABLE public.forecast_run_items
  ADD COLUMN metering_point_status text,
  ADD COLUMN metering_method text,
  ADD COLUMN customer_type text,
  ADD COLUMN filter_basis_recorded boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.gridex_forecast_point_inventory_v2(p_company_id uuid, p_period_start date, p_period_end date)
 RETURNS TABLE(points jsonb, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'forecast_point_inventory_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL
     OR NOT pg_catalog.isfinite(p_period_start) OR NOT pg_catalog.isfinite(p_period_end)
     OR p_period_end <= p_period_start THEN
    RAISE EXCEPTION 'forecast_point_inventory_period_invalid' USING ERRCODE = '22023';
  END IF;

  WITH scoped_points AS MATERIALIZED (
    SELECT mp.id, mp.company_id, mp.customer_id, mp.site_id,
      mp.grid_owner_id, mp.bidding_zone_code, mp.status, mp.metering_method, NULL::numeric AS lifecycle_supply_fraction
    FROM public.metering_points AS mp
    WHERE mp.company_id = p_company_id
      AND mp.status IN ('active', 'live', 'ongoing')
    UNION ALL
    SELECT mp.id, mp.company_id, mp.customer_id, mp.site_id,
      mp.grid_owner_id, mp.bidding_zone_code, mp.status, mp.metering_method, supply.fraction
    FROM public.metering_points AS mp
    CROSS JOIN LATERAL (
      -- Merge overlapping supply rows before counting the forecast coverage.
      SELECT extract(epoch FROM sum(upper(delivery) - lower(delivery)))
        / ((p_period_end - p_period_start)::numeric * 86400) AS fraction
      FROM unnest((
        SELECT range_agg(tsrange(bounds.start_at, bounds.end_at))
        FROM public.customer_supply_periods AS sp
        CROSS JOIN LATERAL (
          SELECT greatest(p_period_start::timestamp, sp.start_date::timestamp,
            CASE WHEN sp.status = 'ending' THEN sp.market_start_at AT TIME ZONE 'Europe/Stockholm' END) AS start_at,
            least(p_period_end::timestamp, (mp.end_date + 1)::timestamp, (sp.end_date + 1)::timestamp,
            CASE WHEN sp.status IN ('ending', 'ended') THEN sp.market_end_at AT TIME ZONE 'Europe/Stockholm' END) AS end_at
        ) AS bounds
        WHERE sp.company_id = mp.company_id AND sp.customer_id = mp.customer_id
          AND sp.metering_point_id = mp.id
          AND sp.start_date < p_period_end
          AND (sp.end_date IS NULL OR sp.end_date >= p_period_start)
          AND (
            sp.status IN ('active', 'confirmed_by_grid_owner')
            OR (sp.status = 'ended' AND sp.market_end_at IS NOT NULL)
            OR (sp.status = 'ending' AND sp.source_end_message_id IS NOT NULL
                AND sp.end_date IS NOT NULL AND sp.market_start_at < sp.market_end_at)
          )
          AND bounds.start_at < bounds.end_at
      )) AS intervals(delivery)
    ) AS supply
    WHERE mp.company_id = p_company_id AND mp.status = 'closed'
      AND mp.end_date >= p_period_start AND supply.fraction > 0
      AND EXISTS (
        SELECT FROM public.customer_lifecycle_events AS event
        WHERE event.company_id = mp.company_id AND event.customer_id = mp.customer_id
          AND event.event_type IN ('move_out', 'terminate') AND event.event_status = 'completed'
          AND event.effective_date = mp.end_date AND event.created_at = mp.closed_at
      )
  ), bounded_points AS (
    SELECT sp.* FROM scoped_points AS sp ORDER BY sp.id LIMIT 10000
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', bp.id, 'customer_id', bp.customer_id, 'site_id', bp.site_id,
    'grid_owner_id', bp.grid_owner_id, 'bidding_zone_code', bp.bidding_zone_code,
    'lifecycle_supply_fraction', bp.lifecycle_supply_fraction,
    'metering_point_status', bp.status, 'metering_method', bp.metering_method,
    'customer_type', c.customer_type,
    'source_customer', CASE WHEN c.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
      'company_id', c.company_id, 'source', c.source) END
  ) ORDER BY bp.id), '[]'::jsonb),
    (SELECT pg_catalog.count(*) FROM scoped_points)
  INTO points, total_count
  FROM bounded_points AS bp
  LEFT JOIN public.customers AS c ON c.company_id = bp.company_id AND c.id = bp.customer_id;

  IF total_count > 10000 THEN
    RAISE EXCEPTION 'forecast_point_inventory_limit_exceeded' USING ERRCODE = '22023';
  END IF;
  RETURN NEXT;
END
$function$;

-- Alla förekommande filterval för bolaget, oberoende av antalet mätpunkter.
CREATE FUNCTION public.gridex_analytics_filter_options_v1(p_company_id uuid) RETURNS jsonb
 LANGUAGE sql STABLE
 SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'bidding_zones', coalesce(pg_catalog.jsonb_agg(DISTINCT mp.bidding_zone_code) FILTER (WHERE mp.bidding_zone_code <> ''), '[]'::jsonb),
    'metering_methods', coalesce(pg_catalog.jsonb_agg(DISTINCT mp.metering_method) FILTER (WHERE mp.metering_method <> ''), '[]'::jsonb),
    'statuses', coalesce(pg_catalog.jsonb_agg(DISTINCT mp.status) FILTER (WHERE mp.status <> ''), '[]'::jsonb))
  FROM public.metering_points AS mp WHERE mp.company_id = p_company_id
$function$;
REVOKE ALL ON FUNCTION public.gridex_analytics_filter_options_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_analytics_filter_options_v1(uuid) TO service_role;
COMMIT;
