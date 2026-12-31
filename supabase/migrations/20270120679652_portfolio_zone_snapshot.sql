-- Elområdestabellen räknades om med dagens underlag medan totalen för samma äldre
-- månad var fryst. Fördelningen sparas nu i samma rad som totalen. En redan fryst
-- månad utan fördelning visar inget värde i stället för en ny beräkning.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

ALTER TABLE public.customer_portfolio_forecast_snapshots
  ADD COLUMN zone_forecast_kwh jsonb CHECK (jsonb_typeof(zone_forecast_kwh) = 'object');

CREATE OR REPLACE FUNCTION public.gridex_customer_portfolio_bidding_zones(p_company_id uuid, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(bidding_zone_code text, active_customers integer, metering_points integer, forecast_12m_kwh numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_at date := coalesce(p_as_of, current_date);
  v_month date := date_trunc('month', coalesce(p_as_of, current_date))::date;
  v_frozen boolean;
  v_complete boolean;
begin
  perform public.gridex_customer_portfolio_assert_read(p_company_id);

  -- Samma frysta underlag som totalprognosen läser för en äldre månad.
  select count(*) > 0, count(s.zone_forecast_kwh) = count(*) into v_frozen, v_complete
  from public.customer_portfolio_forecast_snapshots s
  where s.company_id = p_company_id and s.as_of_month = v_month
    and v_month < date_trunc('month', current_date)::date;

  return query
  with active as (
    select sp.customer_id, sp.metering_point_id,
           coalesce(nullif(upper(trim(mp.bidding_zone_code)), ''), 'UNKNOWN') as zone
    from public.customer_supply_periods sp
    left join public.metering_points mp on mp.id = sp.metering_point_id
    where sp.company_id = p_company_id and sp.status <> 'cancelled'
      and sp.start_date <= v_at and (sp.end_date is null or sp.end_date > v_at)
  ),
  fc as (
    select coalesce(nullif(upper(trim(mp.bidding_zone_code)), ''), 'UNKNOWN') as zone, sum(pf.kwh) as kwh
    from public.gridex_customer_portfolio_point_forecast_internal(p_company_id, v_at, 12) pf
    left join public.metering_points mp on mp.id = pf.metering_point_id
    where not v_frozen
    group by 1
    union all
    select z.key, sum(z.value::numeric)
    from public.customer_portfolio_forecast_snapshots s
    cross join lateral jsonb_each_text(s.zone_forecast_kwh) z
    where v_frozen and v_complete and s.company_id = p_company_id and s.as_of_month = v_month
    group by 1
  )
  select z.zone,
         count(distinct a.customer_id)::integer,
         count(distinct a.metering_point_id)::integer,
         case when not v_frozen or v_complete then round(coalesce(max(fc.kwh), 0), 3) end
  from (select zone from active union select zone from fc) z
  left join active a on a.zone = z.zone
  left join fc on fc.zone = z.zone
  group by z.zone
  order by z.zone;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_snapshot_customer_portfolio_month(p_company_id uuid, p_month date)
 RETURNS company_monthly_metrics
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_current date := date_trunc('month', current_date)::date;
  v_row public.company_monthly_metrics;
begin
    if p_company_id is null or p_month is null then raise exception 'company_id and month are required' using errcode='22023';end if;
    if not public.gridex_company_has_customer_data(p_company_id) then return null; end if;
  if p_company_id is null or p_month is null then
    raise exception 'company_id and month are required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('customer_portfolio:' || p_company_id::text || ':' || v_month::text, 0));

  insert into public.company_monthly_metrics as cmm (
    company_id, month, active_customers, new_customers, ended_customers, churned_customers,
    net_change, churn_rate, poa_requested, poa_signed, poa_active,
    metering_requests_total, metering_requests_historical, metering_requests_ongoing,
    metering_requests_failed, portfolio_source_version, portfolio_computed_at, updated_at
  )
  select p_company_id, v_month, s.active_customers, s.new_customers, s.churned_customers, s.churned_customers,
         s.active_customers - s.active_customers_start,
         case when s.active_customers_start > 0 then round(s.churned_customers::numeric / s.active_customers_start, 4) end,
         s.poa_requested, s.poa_signed, s.poa_active,
         s.metering_requests_total, s.metering_requests_historical, s.metering_requests_ongoing,
         s.metering_requests_failed,
         'customer_portfolio_v2', now(), now()
  from public.gridex_customer_portfolio_monthly_internal(p_company_id, v_month, v_month) s
  on conflict (company_id, month) do update set
    active_customers = excluded.active_customers,
    new_customers = excluded.new_customers,
    ended_customers = excluded.ended_customers,
    churned_customers = excluded.churned_customers,
    net_change = excluded.net_change,
    churn_rate = excluded.churn_rate,
    poa_requested = excluded.poa_requested,
    poa_signed = excluded.poa_signed,
    poa_active = excluded.poa_active,
    metering_requests_total = excluded.metering_requests_total,
    metering_requests_historical = excluded.metering_requests_historical,
    metering_requests_ongoing = excluded.metering_requests_ongoing,
    metering_requests_failed = excluded.metering_requests_failed,
    portfolio_source_version = excluded.portfolio_source_version,
    portfolio_computed_at = excluded.portfolio_computed_at,
    updated_at = excluded.updated_at
  returning cmm.* into v_row;

  if v_month >= v_current or not exists (
    select 1 from public.customer_portfolio_forecast_snapshots s
    where s.company_id = p_company_id and s.as_of_month = v_month
  ) then
    -- Områdesfördelningen kommer ur samma beräkning och fryses tillsammans med totalen.
    -- The horizon is always the same 12 months for a given as_of_month, so an upsert
    -- replaces the whole run without removing rows.
    insert into public.customer_portfolio_forecast_snapshots as fs (
      company_id, as_of_month, month, month_index, forecast_kwh, low_kwh, high_kwh,
      metering_points, points_with_history, zone_forecast_kwh, computed_at
    )
    select p_company_id, v_month, f.month, f.month_index, f.forecast_kwh, f.low_kwh, f.high_kwh,
           f.metering_points, f.points_with_history, coalesce(z.zones, '{}'::jsonb), now()
    from public.gridex_customer_portfolio_forecast_internal(p_company_id, v_month, 12) f
    left join (
      select per.month, jsonb_object_agg(per.zone, per.kwh) as zones
      from (
        select pf.month, coalesce(nullif(upper(trim(mp.bidding_zone_code)), ''), 'UNKNOWN') as zone, sum(pf.kwh) as kwh
        from public.gridex_customer_portfolio_point_forecast_internal(p_company_id, v_month, 12) pf
        left join public.metering_points mp on mp.id = pf.metering_point_id and mp.company_id = p_company_id
        group by 1, 2
      ) per group by per.month
    ) z on z.month = f.month
    on conflict (company_id, as_of_month, month) do update set
      month_index = excluded.month_index,
      forecast_kwh = excluded.forecast_kwh,
      low_kwh = excluded.low_kwh,
      high_kwh = excluded.high_kwh,
      metering_points = excluded.metering_points,
      points_with_history = excluded.points_with_history,
      zone_forecast_kwh = excluded.zone_forecast_kwh,
      computed_at = excluded.computed_at;
  end if;

  return v_row;
end;
$function$;
COMMIT;
