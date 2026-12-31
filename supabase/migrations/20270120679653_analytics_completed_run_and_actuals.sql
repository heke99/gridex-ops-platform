-- Statistiken väljer samma färdiga prognoskörning som sidan. Sena mätvärden når
-- även äldre månaders nyckeltal utan att dagens antal kunder skrivs in i historiken.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Bara två ställen byts. Resten av funktionen läses ur databasen, så att andra ändringar står kvar.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_rebuild_company_analytics_month(uuid,date)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$    and fr.period_end >= v_month
$a$, $b$    and fr.status = 'completed'
    and fr.period_end > v_month
$b$),
    ($a$  order by fr.created_at desc
$a$, $b$  order by fr.created_at desc, fr.id desc
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'company_analytics_month_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

CREATE FUNCTION public.gridex_refresh_metering_actuals_v1(p_company_id uuid, p_from_month date, p_to_month date) RETURNS date[]
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_from date := date_trunc('month', p_from_month)::date;
  v_to date := date_trunc('month', p_to_month)::date;
  v_month date;
  v_changed date[] := '{}';
BEGIN
  IF p_company_id IS NULL OR v_from IS NULL OR v_to IS NULL OR v_from > v_to OR v_to-v_from > 800 THEN
    RAISE EXCEPTION 'Invalid company or month range' USING ERRCODE = '22023';
  END IF;
  -- Samma låsordning som månadsbygget: analysmånaderna först, sedan förbrukningen.
  FOR v_month IN SELECT generate_series(v_from, v_to, interval '1 month')::date LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('company_analytics:'||p_company_id::text||':'||v_month::text,0));
  END LOOP;
  PERFORM public.gridex_rebuild_metering_monthly_consumption(p_company_id, v_from, v_to);

  FOR v_month IN
    SELECT m.month FROM public.company_monthly_metrics m
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(x.kwh),0) AS kwh, coalesce(sum(x.value_count),0) AS readings
      FROM public.gridex_analytics_point_month_internal(p_company_id, m.month) x
    ) now_known
    WHERE m.company_id = p_company_id AND m.month BETWEEN v_from AND v_to
      AND (m.actual_kwh, m.metering_values_received::numeric) IS DISTINCT FROM (now_known.kwh, now_known.readings::numeric)
    ORDER BY m.month
  LOOP
    -- Kund, elområde och nätägare tas från mätvärdena och leveransperioden, aldrig bara från
    -- mätpunkten som den ser ut i dag. Punkten kan ha flyttats sedan dess. Går det inte att
    -- avgöra entydigt lämnas raden som den är.
    WITH window_of AS MATERIALIZED (
      SELECT v_month::timestamp AT TIME ZONE 'Europe/Stockholm' AS opens,
        (v_month + interval '1 month') AT TIME ZONE 'Europe/Stockholm' AS closes
    ), stored AS MATERIALIZED (
      SELECT mv.metering_point_id AS point_id, mv.customer_id, mv.grid_owner_id,
        upper(nullif(btrim(coalesce(mv.bidding_zone_code, mv.price_area)), '')) AS zone,
        min(mv.period_start) AS first_at, max(coalesce(mv.period_end, mv.period_start)) AS last_at,
        sum(coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity)) AS kwh, count(*) AS readings
      FROM window_of w JOIN public.metering_values_readable_v1 mv
        ON mv.company_id = p_company_id AND mv.period_start >= w.opens AND mv.period_start < w.closes
      WHERE mv.metering_point_id IS NOT NULL AND coalesce(mv.is_current, true)
        AND coalesce(mv.reading_type, 'consumption') = 'consumption'
        AND coalesce(mv.value_kwh, mv.quantity_kwh, mv.quantity) IS NOT NULL
      GROUP BY 1, 2, 3, 4
    ), readings AS MATERIALIZED (
      SELECT s.*, false AS emptied FROM stored s
      UNION ALL
      -- Månaden hade värden förut men är nu tom, till exempel efter bytet till svensk månad.
      SELECT c.metering_point_id, NULL, NULL, NULL, w.opens, w.closes, 0, 0, true
      FROM public.metering_point_monthly_consumption c CROSS JOIN window_of w
      WHERE c.company_id = p_company_id AND c.month = v_month AND c.value_count = 0
        AND NOT EXISTS (SELECT FROM stored s WHERE s.point_id = c.metering_point_id)
    ), points AS MATERIALIZED (
      SELECT p.id, p.customer_id, p.grid_owner_id, upper(nullif(btrim(p.bidding_zone_code), '')) AS zone,
        coalesce(h.customer_moved, false) AS customer_moved, coalesce(h.owner_moved, false) AS owner_moved,
        coalesce(h.zone_moved, false) AS zone_moved
      FROM public.metering_points p CROSS JOIN window_of w
      LEFT JOIN LATERAL (
        SELECT bool_or(a.old_values->>'customer_id' <> coalesce(a.new_values->>'customer_id', '')) AS customer_moved,
          bool_or(a.old_values->>'grid_owner_id' <> coalesce(a.new_values->>'grid_owner_id', '')) AS owner_moved,
          bool_or(upper(nullif(btrim(a.old_values->>'bidding_zone_code'), ''))
            <> coalesce(upper(btrim(a.new_values->>'bidding_zone_code')), '')) AS zone_moved
        FROM public.audit_logs a
        WHERE a.company_id = p_company_id AND a.entity_type = 'metering_points' AND a.entity_id = p.id::text
          AND a.created_at >= w.opens AND a.old_values IS NOT NULL AND a.new_values IS NOT NULL
      ) h ON true
      WHERE p.company_id = p_company_id AND (p.id IN (SELECT point_id FROM readings)
        OR p.id IN (SELECT x.metering_point_id FROM public.gridex_missing_metering_points_v1(p_company_id, v_month) x))
    ), missing AS MATERIALIZED (
      SELECT x.metering_point_id, x.grid_owner_id, p.owner_moved
      FROM public.gridex_missing_metering_points_v1(p_company_id, v_month) x JOIN points p ON p.id = x.metering_point_id
    ), customer_parts AS MATERIALIZED (
      SELECT g.*, count(*) OVER (PARTITION BY g.point_id) AS customers_in_month
      FROM (SELECT r.point_id, CASE WHEN r.emptied THEN p.customer_id ELSE r.customer_id END AS customer_id, r.emptied,
          p.customer_id AS now_customer, p.customer_moved, min(r.first_at) AS first_at, max(r.last_at) AS last_at,
          sum(r.kwh) AS kwh
        FROM readings r JOIN points p ON p.id = r.point_id GROUP BY 1, 2, 3, 4, 5) g
    ), customer_judged AS MATERIALIZED (
      SELECT c.*, m.found->>'status' = 'matched' AND m.found->>'customerId' = c.customer_id::text AS proven,
        c.customer_id IS NOT NULL AND CASE m.found->>'status'
          WHEN 'matched' THEN m.found->>'customerId' = c.customer_id::text
          WHEN 'none' THEN c.customers_in_month = 1
            AND NOT EXISTS (SELECT FROM public.customer_supply_periods sp
              WHERE sp.company_id = p_company_id AND sp.metering_point_id = c.point_id AND sp.customer_id <> c.customer_id
                AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
                AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') < c.last_at
                AND coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity') > c.first_at)
            -- Ett värde som bara följer dagens ägare är inget bevis när punkten har haft en annan kund.
            AND (c.customer_id <> c.now_customer OR c.now_customer IS NULL OR (NOT c.customer_moved
              AND NOT EXISTS (SELECT FROM public.metering_values o WHERE o.company_id = p_company_id
                AND o.metering_point_id = c.point_id AND o.customer_id <> c.customer_id)))
          ELSE false END AS certain
      FROM customer_parts c CROSS JOIN LATERAL (
        SELECT public.gridex_metering_supply_period_match_v1(p_company_id, c.point_id, c.first_at, c.last_at) AS found) m
    ), unclear_points AS MATERIALIZED (
      SELECT point_id, now_customer FROM customer_judged WHERE NOT certain
    ), unclear_customers AS MATERIALIZED (
      SELECT u.now_customer::text AS id FROM unclear_points u
      UNION SELECT o.customer_id::text FROM unclear_points u JOIN public.metering_values o
        ON o.company_id = p_company_id AND o.metering_point_id = u.point_id
      UNION SELECT sp.customer_id::text FROM unclear_points u JOIN public.customer_supply_periods sp
        ON sp.company_id = p_company_id AND sp.metering_point_id = u.point_id
      UNION SELECT a.old_values->>'customer_id' FROM unclear_points u JOIN public.audit_logs a
        ON a.company_id = p_company_id AND a.entity_type = 'metering_points' AND a.entity_id = u.point_id::text
    ), customer_totals AS MATERIALIZED (
      SELECT customer_id, sum(kwh) AS kwh, bool_and(proven) AS proven, count(DISTINCT point_id) AS points
      FROM customer_judged j WHERE certain
        AND NOT EXISTS (SELECT FROM unclear_customers u WHERE u.id = j.customer_id::text) GROUP BY 1
    ), area_parts AS MATERIALIZED (
      -- Saknar värdet uppgiften gäller punktens egen, om inget visar att den har bytts.
      SELECT r.point_id, r.kwh, r.readings,
        coalesce(r.zone, CASE WHEN NOT p.zone_moved AND NOT EXISTS (SELECT FROM stored o
          WHERE o.point_id = r.point_id AND o.zone <> p.zone) THEN p.zone END) AS zone,
        r.zone IS NOT NULL AS zone_stated, r.zone IS NULL AND (p.zone_moved OR EXISTS (SELECT FROM stored o
          WHERE o.point_id = r.point_id AND o.zone IS DISTINCT FROM p.zone AND o.zone IS NOT NULL)) AS zone_unclear,
        coalesce(r.grid_owner_id, CASE WHEN NOT p.owner_moved AND NOT EXISTS (SELECT FROM stored o
          WHERE o.point_id = r.point_id AND o.grid_owner_id <> p.grid_owner_id) THEN p.grid_owner_id END) AS grid_owner_id,
        r.grid_owner_id IS NOT NULL AS owner_stated, r.grid_owner_id IS NULL AND (p.owner_moved OR EXISTS (SELECT FROM stored o
          WHERE o.point_id = r.point_id AND o.grid_owner_id IS DISTINCT FROM p.grid_owner_id AND o.grid_owner_id IS NOT NULL)) AS owner_unclear
      FROM readings r JOIN points p ON p.id = r.point_id
    ), zone_totals AS MATERIALIZED (
      SELECT zone, sum(kwh) AS kwh, count(DISTINCT point_id) FILTER (WHERE NOT zone_stated) AS assumed
      FROM area_parts WHERE zone IS NOT NULL GROUP BY 1
    ), owner_totals AS MATERIALIZED (
      SELECT grid_owner_id, sum(kwh) AS kwh, sum(readings)::integer AS readings,
        count(DISTINCT point_id) FILTER (WHERE NOT owner_stated) AS assumed
      FROM area_parts WHERE grid_owner_id IS NOT NULL GROUP BY 1
    ), clear_areas AS MATERIALIZED (
      -- Fler punkter än månaden hade betyder att någon har kommit dit senare. Då är fördelningen okänd.
      SELECT NOT EXISTS (SELECT FROM area_parts WHERE zone_unclear) AND NOT EXISTS (SELECT FROM zone_totals t
          JOIN public.bidding_zone_monthly_metrics b ON b.company_id = p_company_id AND b.month = v_month AND b.bidding_zone_code = t.zone
          WHERE t.assumed > b.metering_points_count) AS zones,
        NOT EXISTS (SELECT FROM area_parts WHERE owner_unclear) AND NOT EXISTS (SELECT FROM owner_totals t
          JOIN public.grid_owner_monthly_metrics g ON g.company_id = p_company_id AND g.month = v_month AND g.grid_owner_id = t.grid_owner_id
          WHERE t.assumed > g.metering_points_count) AS owners
    ), company_total AS (
      UPDATE public.company_monthly_metrics m SET
        actual_kwh = t.kwh, metering_values_received = t.readings,
        -- Sena värden kan bara minska antalet som saknades då.
        metering_values_missing = least(m.metering_values_missing, (SELECT count(*) FROM missing)::integer),
        diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM (SELECT coalesce(sum(kwh),0) AS kwh, coalesce(sum(value_count),0)::integer AS readings
        FROM public.gridex_analytics_point_month_internal(p_company_id, v_month)) t
      WHERE m.company_id = p_company_id AND m.month = v_month
    ), customers AS (
      UPDATE public.customer_monthly_metrics m SET
        actual_kwh = t.kwh, diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM customer_totals t
      WHERE m.company_id = p_company_id AND m.month = v_month AND m.customer_id = t.customer_id
        AND (t.proven OR t.points <= m.metering_points_count) AND m.actual_kwh IS DISTINCT FROM t.kwh
    ), zones AS (
      UPDATE public.bidding_zone_monthly_metrics m SET
        actual_kwh = t.kwh, diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM zone_totals t CROSS JOIN clear_areas c
      WHERE c.zones AND m.company_id = p_company_id AND m.month = v_month AND m.bidding_zone_code = t.zone
        AND m.actual_kwh IS DISTINCT FROM t.kwh
    )
    UPDATE public.grid_owner_monthly_metrics m SET
      actual_kwh = t.kwh, metering_values_received = t.readings,
      metering_values_missing = CASE WHEN EXISTS (SELECT FROM missing WHERE owner_moved) THEN m.metering_values_missing
        ELSE least(m.metering_values_missing, (SELECT count(*) FROM missing x WHERE x.grid_owner_id = m.grid_owner_id)::integer) END,
      updated_at = now()
    FROM owner_totals t CROSS JOIN clear_areas c
    WHERE c.owners AND m.company_id = p_company_id AND m.month = v_month AND m.grid_owner_id = t.grid_owner_id;
    v_changed := v_changed || v_month;
  END LOOP;
  RETURN v_changed;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_refresh_metering_actuals_v1(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_refresh_metering_actuals_v1(uuid,date,date) TO service_role;
COMMIT;
