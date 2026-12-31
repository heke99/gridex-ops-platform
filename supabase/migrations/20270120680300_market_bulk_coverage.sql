-- Ett bekräftat marknadsdygn börjar vid midnatt i fast svensk normaltid.
-- Välj månad per mätpunkt. Behåll de exakta leveranstiderna och granskningen av luckor.
begin;
set local lock_timeout = '5s';
do $patch$
declare
  target regprocedure := 'public.gridex_read_bulk_metering_coverage_v1(uuid,uuid[],date,text)';
  src text := pg_get_functiondef(target);
  old_join text := 'cross join month_window mw';
begin
  if array_length(string_to_array(src, old_join), 1) <> 2 then
    raise exception 'bulk_coverage_predecessor_changed';
  end if;
  src := replace(src, old_join, $new$
  cross join month_window civil
  cross join lateral (
    select exists (
      select 1 from public.customer_supply_periods s
      where s.company_id=p_company_id and s.customer_id=sp.customer_id and s.metering_point_id=sp.id
        and s.status in ('active','confirmed_by_grid_owner','ending','ended')
        and s.actual_start_date <= p_month
        and s.market_start_at = (s.actual_start_date::timestamp at time zone interval '+01:00')
        and ((s.actual_start_date = p_month and s.market_start_at <> civil.starts_at) or (
          s.source = 'ediel_qualified_source' and s.source_message_id is not null
          and coalesce(s.market_end_at, 'infinity'::timestamptz) > (p_month::timestamp at time zone interval '+01:00')
          and coalesce(s.actual_end_date, s.end_date, 'infinity'::date) >= p_month
        ))
    ) as market
  ) clock
  cross join lateral (
    select case when clock.market then p_month::timestamp at time zone interval '+01:00' else civil.starts_at end as starts_at,
           case when clock.market then (p_month + interval '1 month') at time zone interval '+01:00' else civil.ends_at end as ends_at,
           civil.last_date
  ) mw$new$);
  -- Ett inkluderande slutdatum får inte kapa sista timmen när exakt
  -- marknadsslut också är känt. Det tidigare exakta slutet har alltid företräde.
  if position($a$(s.actual_end_date + 1)::timestamp at time zone 'Europe/Stockholm'$a$ in src) = 0 or
     position($a$(s.end_date + 1)::timestamp at time zone 'Europe/Stockholm'$a$ in src) = 0 then
    raise exception 'bulk_coverage_end_predecessor_changed';
  end if;
  src := replace(src, $a$(s.actual_end_date + 1)::timestamp at time zone 'Europe/Stockholm'$a$,
    $a$case when clock.market and s.market_end_at is not null then (s.actual_end_date + 1)::timestamp at time zone interval '+01:00'
            else (s.actual_end_date + 1)::timestamp at time zone 'Europe/Stockholm' end$a$);
  src := replace(src, $a$(s.end_date + 1)::timestamp at time zone 'Europe/Stockholm'$a$,
    $a$case when clock.market and s.market_end_at is not null then (s.end_date + 1)::timestamp at time zone interval '+01:00'
            else (s.end_date + 1)::timestamp at time zone 'Europe/Stockholm' end$a$);
  execute src;
end $patch$;
commit;
