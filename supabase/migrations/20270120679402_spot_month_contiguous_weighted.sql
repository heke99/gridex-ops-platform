-- EX-06: månadspriset blev verifierat fast ett intervall saknade minuter, om ett annat överlappade lika många.
-- EX-07: med olika upplösning på olika dygn räknade databasen ett ovägt medel, medan appen räknar tidsvägt, och
-- källans kontrollsumma berodde på sessionens tidszon. Låsta månader räknas inte om (triggern lämnar dem orörda).
create or replace function private.gridex_calculate_spot_price_month_v1(
  p_source text,
  p_price_area text,
  p_billing_month text
)
returns table(
  period_start timestamptz,
  period_end timestamptz,
  average_sek_per_kwh numeric,
  min_sek_per_kwh numeric,
  max_sek_per_kwh numeric,
  interval_count integer,
  expected_interval_count integer,
  covered_duration_minutes bigint,
  expected_duration_minutes bigint,
  quality_issues jsonb,
  provider_fetched_at timestamptz,
  verified_at timestamptz,
  status text,
  source_checksum text,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path to 'public','extensions','pg_catalog','pg_temp'
as $$
declare
  v_month_start_date date;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_expected_days integer;
  v_verified_days integer;
  v_expected_intervals integer;
  v_actual_intervals integer;
  v_expected_minutes bigint;
  v_covered_minutes bigint;
  v_avg numeric;
  v_min numeric;
  v_max numeric;
  v_checksum text;
  v_contiguous boolean;
  v_complete boolean;
  v_now timestamptz := now();
begin
  if p_source is null or nullif(btrim(p_price_area),'') is null
     or p_billing_month !~ '^\d{4}-\d{2}$' then
    raise exception using errcode='22023',message='spot_month_scope_invalid';
  end if;

  v_month_start_date := to_date(p_billing_month || '-01','YYYY-MM-DD');
  v_period_start := (v_month_start_date::timestamp at time zone 'Europe/Stockholm');
  v_period_end := ((v_month_start_date + interval '1 month')::timestamp at time zone 'Europe/Stockholm');
  v_expected_minutes := extract(epoch from (v_period_end-v_period_start))::bigint / 60;

  select
    count(*)::integer,
    coalesce(sum(d.expected_interval_count),0)::integer,
    count(*) filter (where d.status in ('verified','locked'))::integer
  into v_expected_days,v_expected_intervals,v_verified_days
  from public.spot_price_daily_summaries d
  where d.source=p_source
    and d.price_area=p_price_area
    and d.price_date>=v_month_start_date
    and d.price_date<(v_month_start_date + interval '1 month')::date;

  select
    count(*)::integer,
    -- Tidsvägt som i appen: en timme väger fyra gånger en kvart när dygnen har olika upplösning.
    -- Är alla intervall lika långa är det samma sak som medelvärdet, som då behålls exakt.
    case when min(i.time_end-i.time_start)=max(i.time_end-i.time_start) then avg(i.sek_per_kwh)
      else sum(i.sek_per_kwh*extract(epoch from (i.time_end-i.time_start)))
        / nullif(sum(extract(epoch from (i.time_end-i.time_start))),0) end,
    min(i.sek_per_kwh),
    max(i.sek_per_kwh),
    coalesce(sum(extract(epoch from (
      least(i.time_end,v_period_end)-greatest(i.time_start,v_period_start)
    ))/60),0)::bigint,
    encode(
      digest(
        -- Räknesättet och tider i UTC ingår, så att summan inte beror på sessionens tidszon.
        'tidsvagt-v2|' || coalesce(string_agg(
          concat_ws('|',to_char(i.time_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
            to_char(i.time_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),i.sek_per_kwh::text),
          '||' order by i.time_start,i.time_end
        ),''),
        'sha256'
      ),
      'hex'
    )
  into v_actual_intervals,v_avg,v_min,v_max,v_covered_minutes,v_checksum
  from public.spot_price_intervals i
  where i.source=p_source
    and i.price_area=p_price_area
    and i.time_start>=v_period_start
    and i.time_start<v_period_end;

  -- Summan av minuter döljer en lucka som är lika lång som ett överlapp. Därför ska varje intervall börja där
  -- det förra slutade, från månadens början till dess slut.
  select coalesce(bool_and(s.time_end>s.time_start and s.time_start=s.expected_start)
      and max(s.time_end)=v_period_end,false)
  into v_contiguous
  from (
    select i.time_start,i.time_end,
      lag(i.time_end,1,v_period_start) over (order by i.time_start,i.time_end) expected_start
    from public.spot_price_intervals i
    where i.source=p_source
      and i.price_area=p_price_area
      and i.time_start>=v_period_start
      and i.time_start<v_period_end
  ) s;

  v_complete :=
    v_expected_days = extract(day from ((v_month_start_date + interval '1 month' - interval '1 day')::date))::integer
    and v_verified_days = v_expected_days
    and v_expected_intervals > 0
    and v_actual_intervals = v_expected_intervals
    and v_covered_minutes = v_expected_minutes
    and v_contiguous;

  return query select
    v_period_start,
    v_period_end,
    v_avg,
    v_min,
    v_max,
    v_actual_intervals,
    v_expected_intervals,
    v_covered_minutes,
    v_expected_minutes,
    case when v_complete then '[]'::jsonb else jsonb_build_array(jsonb_build_object('code','incomplete_month_coverage')) end,
    v_now,
    case when v_complete then v_now else null end,
    case when v_complete then 'verified' else 'incomplete' end,
    v_checksum,
    v_now;
end
$$;
revoke all on function private.gridex_calculate_spot_price_month_v1(text,text,text) from public,anon,authenticated,service_role;
