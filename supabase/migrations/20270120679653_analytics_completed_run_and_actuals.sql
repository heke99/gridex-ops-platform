-- Statistiken väljer samma färdiga prognoskörning som sidan. Sena mätvärden når
-- även äldre månaders nyckeltal utan att dagens antal kunder skrivs in i historiken.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION public.gridex_rebuild_company_analytics_month(p_company_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_next date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_run_id uuid;
  v_customers integer;
  v_zones integer;
  v_owners integer;
begin
    if p_company_id is null or p_month is null then raise exception 'company_id and month are required' using errcode='22023';end if;
    if not public.gridex_company_has_customer_data(p_company_id) then return jsonb_build_object('month',date_trunc('month',p_month)::date,'forecast_run_id',null,'customers',0,'bidding_zones',0,'grid_owners',0,'skipped','no_customer_data'); end if;
  if p_company_id is null or p_month is null then
    raise exception 'company_id and month are required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('company_analytics:' || p_company_id::text || ':' || v_month::text, 0));
  perform public.gridex_rebuild_metering_monthly_consumption(p_company_id, v_month, v_month);

  -- Same rule as the analytics forecast page: latest consumption run covering the month.
  select fr.id into v_run_id
  from public.forecast_runs fr
  where fr.company_id = p_company_id
    and fr.forecast_type = 'consumption'
    and fr.period_start <= v_month
    and fr.status = 'completed'
    and fr.period_end > v_month
  order by fr.created_at desc, fr.id desc
  limit 1;

  -- Company totals (customer counts are owned by the portfolio snapshot below).
  insert into public.company_monthly_metrics as cmm (
    company_id, month, total_customers, total_sites, active_sites, total_metering_points,
    active_metering_points, metering_values_received, metering_values_missing,
    requested_metering_values, successful_metering_requests, failed_metering_requests,
    forecast_kwh, actual_kwh, diff_kwh, diff_percent, updated_at
  )
  select p_company_id, v_month,
         (select count(*) from public.customers c where c.company_id = p_company_id),
         (select count(*) from public.customer_sites s where s.company_id = p_company_id),
         (select count(*) from public.customer_sites s where s.company_id = p_company_id and s.status in ('active', 'live', 'ongoing')),
         (select count(*) from public.metering_points mp where mp.company_id = p_company_id),
         (select count(*) from public.metering_points mp where mp.company_id = p_company_id and mp.status in ('active', 'live', 'ongoing')),
         (select coalesce(sum(a.value_count), 0) from public.gridex_analytics_point_month_internal(p_company_id, v_month) a),
         (select count(*) from public.gridex_missing_metering_points_v1(p_company_id,v_month)),
         (select count(*) from public.grid_owner_data_requests g
           where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next),
         (select count(*) from public.grid_owner_data_requests g
           where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next
             and g.status in ('completed', 'received', 'success', 'succeeded', 'done')),
         (select count(*) from public.grid_owner_data_requests g
           where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next
             and g.status in ('failed', 'error', 'rejected', 'blocked')),
         f.forecast_kwh, a.actual_kwh,
         a.actual_kwh - f.forecast_kwh,
         case when f.forecast_kwh <> 0 then (a.actual_kwh - f.forecast_kwh) / f.forecast_kwh * 100 end,
         now()
  from (select coalesce(sum(i.forecast_kwh), 0) as forecast_kwh
        from public.forecast_run_items i
        where i.company_id = p_company_id and i.forecast_run_id = v_run_id
          and i.period_start >= v_month and i.period_start < v_next) f,
       (select coalesce(sum(x.kwh), 0) as actual_kwh from public.gridex_analytics_point_month_internal(p_company_id, v_month) x) a
  on conflict (company_id, month) do update set
    total_customers = excluded.total_customers,
    total_sites = excluded.total_sites,
    active_sites = excluded.active_sites,
    total_metering_points = excluded.total_metering_points,
    active_metering_points = excluded.active_metering_points,
    metering_values_received = excluded.metering_values_received,
    metering_values_missing = excluded.metering_values_missing,
    requested_metering_values = excluded.requested_metering_values,
    successful_metering_requests = excluded.successful_metering_requests,
    failed_metering_requests = excluded.failed_metering_requests,
    forecast_kwh = excluded.forecast_kwh,
    actual_kwh = excluded.actual_kwh,
    diff_kwh = excluded.diff_kwh,
    diff_percent = excluded.diff_percent,
    updated_at = excluded.updated_at;

  -- Per customer (all customers, no cap).
  with sites as (
    select s.customer_id, count(*) as cnt from public.customer_sites s
    where s.company_id = p_company_id group by 1
  ),
  points as (
    select a.customer_id, count(*) as cnt, sum(a.kwh) as kwh from public.gridex_analytics_point_month_internal(p_company_id, v_month) a
    where a.customer_id is not null group by 1
  ),
  fc as (
    select i.customer_id, sum(i.forecast_kwh) as kwh from public.forecast_run_items i
    where i.company_id = p_company_id and i.forecast_run_id = v_run_id
      and i.period_start >= v_month and i.period_start < v_next and i.customer_id is not null
    group by 1
  ),
  rows_upserted as (
    insert into public.customer_monthly_metrics as m (
      company_id, customer_id, month, sites_count, metering_points_count,
      forecast_kwh, actual_kwh, diff_kwh, diff_percent, status, updated_at
    )
    select p_company_id, c.id, v_month, coalesce(s.cnt, 0), coalesce(p.cnt, 0),
           coalesce(f.kwh, 0), coalesce(p.kwh, 0),
           coalesce(p.kwh, 0) - coalesce(f.kwh, 0),
           case when coalesce(f.kwh, 0) <> 0 then (coalesce(p.kwh, 0) - f.kwh) / f.kwh * 100 end,
           c.status, now()
    from public.customers c
    left join sites s on s.customer_id = c.id
    left join points p on p.customer_id = c.id
    left join fc f on f.customer_id = c.id
    where c.company_id = p_company_id
    on conflict (company_id, customer_id, month) do update set
      sites_count = excluded.sites_count,
      metering_points_count = excluded.metering_points_count,
      forecast_kwh = excluded.forecast_kwh,
      actual_kwh = excluded.actual_kwh,
      diff_kwh = excluded.diff_kwh,
      diff_percent = excluded.diff_percent,
      status = excluded.status,
      updated_at = excluded.updated_at
    returning 1
  )
  select count(*) into v_customers from rows_upserted;

  -- Per bidding zone (SE1-SE4).
  with zones as (select unnest(array['SE1', 'SE2', 'SE3', 'SE4']) as zone),
  pts as (
    select a.bidding_zone_code as zone, count(*) as cnt, count(distinct a.customer_id) as customers, sum(a.kwh) as kwh
    from public.gridex_analytics_point_month_internal(p_company_id, v_month) a group by 1
  ),
  sites as (
    select upper(nullif(trim(s.bidding_zone_code), '')) as zone, count(*) as cnt
    from public.customer_sites s where s.company_id = p_company_id group by 1
  ),
  fc as (
    select upper(nullif(trim(i.bidding_zone_code), '')) as zone, sum(i.forecast_kwh) as kwh
    from public.forecast_run_items i
    where i.company_id = p_company_id and i.forecast_run_id = v_run_id
      and i.period_start >= v_month and i.period_start < v_next
    group by 1
  ),
  rows_upserted as (
    insert into public.bidding_zone_monthly_metrics as b (
      company_id, bidding_zone_code, month, customers_count, sites_count, metering_points_count,
      forecast_kwh, actual_kwh, diff_kwh, diff_percent, updated_at
    )
    select p_company_id, z.zone, v_month, coalesce(p.customers, 0), coalesce(s.cnt, 0), coalesce(p.cnt, 0),
           coalesce(f.kwh, 0), coalesce(p.kwh, 0),
           coalesce(p.kwh, 0) - coalesce(f.kwh, 0),
           case when coalesce(f.kwh, 0) <> 0 then (coalesce(p.kwh, 0) - f.kwh) / f.kwh * 100 end,
           now()
    from zones z
    left join pts p on p.zone = z.zone
    left join sites s on s.zone = z.zone
    left join fc f on f.zone = z.zone
    on conflict (company_id, bidding_zone_code, month) do update set
      customers_count = excluded.customers_count,
      sites_count = excluded.sites_count,
      metering_points_count = excluded.metering_points_count,
      forecast_kwh = excluded.forecast_kwh,
      actual_kwh = excluded.actual_kwh,
      diff_kwh = excluded.diff_kwh,
      diff_percent = excluded.diff_percent,
      updated_at = excluded.updated_at
    returning 1
  )
  select count(*) into v_zones from rows_upserted;

  -- Per grid owner.
  with owners as (select g.id,g.company_id from public.grid_owners g where (g.company_id = p_company_id or g.company_id is null)),
  pts as (
    select a.grid_owner_id, count(*) as cnt, count(distinct a.customer_id) as customers,
           sum(a.kwh) as kwh, sum(a.value_count) as values_received
    from public.gridex_analytics_point_month_internal(p_company_id, v_month) a where a.grid_owner_id is not null group by 1
  ),
  sites as (
    select s.grid_owner_id, count(*) as cnt from public.customer_sites s
    where s.company_id = p_company_id and s.grid_owner_id is not null group by 1
  ),
  reqs as (
    select g.grid_owner_id, count(*) as requested,
           count(*) filter (where g.status in ('failed', 'error', 'rejected', 'blocked')) as failed
    from public.grid_owner_data_requests g
    where g.company_id = p_company_id and g.grid_owner_id is not null
      and g.created_at >= v_month and g.created_at < v_next
    group by 1
  ),
  fc as (
    select i.grid_owner_id, sum(i.forecast_kwh) as kwh from public.forecast_run_items i
    where i.company_id = p_company_id and i.forecast_run_id = v_run_id
      and i.period_start >= v_month and i.period_start < v_next and i.grid_owner_id is not null
    group by 1
  ),
  missing as (
     select m.grid_owner_id,count(*) as cnt
     from public.gridex_missing_metering_points_v1(p_company_id,v_month) m
     where m.grid_owner_id is not null group by m.grid_owner_id
    ),
  rows_upserted as (
    insert into public.grid_owner_monthly_metrics as g (
      company_id, grid_owner_id, month, customers_count, sites_count, metering_points_count,
      metering_values_requested, metering_values_received, metering_values_missing,
      failed_requests_count, forecast_kwh, actual_kwh, updated_at
    )
    select p_company_id, o.id, v_month, coalesce(p.customers, 0), coalesce(s.cnt, 0), coalesce(p.cnt, 0),
           coalesce(r.requested, 0), coalesce(p.values_received, 0), coalesce(missing_counts.cnt,0),
           coalesce(r.failed, 0), coalesce(f.kwh, 0), coalesce(p.kwh, 0), now()
    from owners o
    left join pts p on p.grid_owner_id = o.id
    left join sites s on s.grid_owner_id = o.id
    left join reqs r on r.grid_owner_id = o.id
    left join fc f on f.grid_owner_id = o.id
    left join missing missing_counts on missing_counts.grid_owner_id = o.id
    where o.company_id is not null or coalesce(p.grid_owner_id,s.grid_owner_id,r.grid_owner_id,f.grid_owner_id,missing_counts.grid_owner_id) is not null
    on conflict (company_id, coalesce(grid_owner_id, '00000000-0000-0000-0000-000000000000'::uuid), month) do update set
      customers_count = excluded.customers_count,
      sites_count = excluded.sites_count,
      metering_points_count = excluded.metering_points_count,
      metering_values_requested = excluded.metering_values_requested,
      metering_values_received = excluded.metering_values_received,
      metering_values_missing = excluded.metering_values_missing,
      failed_requests_count = excluded.failed_requests_count,
      forecast_kwh = excluded.forecast_kwh,
      actual_kwh = excluded.actual_kwh,
      updated_at = excluded.updated_at
    returning 1
  )
  select count(*) into v_owners from rows_upserted;

  perform public.gridex_snapshot_customer_portfolio_month(p_company_id, v_month);

  return jsonb_build_object(
    'month', v_month,
    'forecast_run_id', v_run_id,
    'customers', v_customers,
    'bidding_zones', v_zones,
    'grid_owners', v_owners
  );
end;
$function$;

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
    WITH points AS MATERIALIZED (
      SELECT * FROM public.gridex_analytics_point_month_internal(p_company_id, v_month)
    ), missing AS MATERIALIZED (
      SELECT * FROM public.gridex_missing_metering_points_v1(p_company_id, v_month)
    ), company_total AS (
      UPDATE public.company_monthly_metrics m SET
        actual_kwh = t.kwh, metering_values_received = t.readings,
        -- Sena värden kan bara minska antalet som saknades då.
        metering_values_missing = least(m.metering_values_missing, (SELECT count(*) FROM missing)::integer),
        diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM (SELECT coalesce(sum(kwh),0) AS kwh, coalesce(sum(value_count),0)::integer AS readings FROM points) t
      WHERE m.company_id = p_company_id AND m.month = v_month
    ), customers AS (
      UPDATE public.customer_monthly_metrics m SET
        actual_kwh = t.kwh, diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM (SELECT customer_id, sum(kwh) AS kwh FROM points WHERE customer_id IS NOT NULL GROUP BY 1) t
      WHERE m.company_id = p_company_id AND m.month = v_month AND m.customer_id = t.customer_id
        AND m.actual_kwh IS DISTINCT FROM t.kwh
    ), zones AS (
      UPDATE public.bidding_zone_monthly_metrics m SET
        actual_kwh = t.kwh, diff_kwh = t.kwh - m.forecast_kwh,
        diff_percent = CASE WHEN m.forecast_kwh <> 0 THEN (t.kwh - m.forecast_kwh) / m.forecast_kwh * 100 END,
        updated_at = now()
      FROM (SELECT bidding_zone_code, sum(kwh) AS kwh FROM points WHERE bidding_zone_code IS NOT NULL GROUP BY 1) t
      WHERE m.company_id = p_company_id AND m.month = v_month AND m.bidding_zone_code = t.bidding_zone_code
        AND m.actual_kwh IS DISTINCT FROM t.kwh
    )
    UPDATE public.grid_owner_monthly_metrics m SET
      actual_kwh = t.kwh, metering_values_received = t.readings,
      metering_values_missing = least(m.metering_values_missing,
        (SELECT count(*) FROM missing x WHERE x.grid_owner_id = m.grid_owner_id)::integer),
      updated_at = now()
    FROM (SELECT grid_owner_id, sum(kwh) AS kwh, sum(value_count)::integer AS readings
      FROM points WHERE grid_owner_id IS NOT NULL GROUP BY 1) t
    WHERE m.company_id = p_company_id AND m.month = v_month AND m.grid_owner_id = t.grid_owner_id;
    v_changed := v_changed || v_month;
  END LOOP;
  RETURN v_changed;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_refresh_metering_actuals_v1(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_refresh_metering_actuals_v1(uuid,date,date) TO service_role;

-- Bygg om utfallet i sparad statistik efter bytet till svenska månader.
DO $actuals$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT m.company_id, m.month FROM public.company_monthly_metrics m
    WHERE EXISTS (SELECT FROM public.metering_point_monthly_consumption c
      WHERE c.company_id = m.company_id AND c.month = m.month)
    ORDER BY m.company_id, m.month
  LOOP
    PERFORM public.gridex_refresh_metering_actuals_v1(item.company_id, item.month, item.month);
  END LOOP;
END $actuals$;
COMMIT;
