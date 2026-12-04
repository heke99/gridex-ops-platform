-- API01.03: one power-of-attorney validity boundary for reads, use paths and the sweep.
--
-- The rule already used by gridex_manual_reply_poa_current_v1,
-- gridex_read_supplier_switch_status_basis_v1 and the expiry sweep: a POA is
-- valid through its whole last Europe/Stockholm calendar day, so it stops at
-- the next Stockholm midnight. When valid_to and valid_until differ, the
-- earliest wins (both are checked by those use paths).
--
-- Before: the compatibility projection expires_at was written by
-- gridex_sync_poa_expires_at as coalesce(valid_to, ...), i.e. valid_to
-- 00:00 in the session time zone (UTC). Use paths that also test expires_at
-- therefore refused a POA from 01:00/02:00 on its last valid Swedish day,
-- while the dates and the API still said it was valid. Online-signature
-- capture already stored the correct boundary explicitly.
-- After: expires_at is always derived from the dates with the shared boundary
-- function, including when someone writes expires_at directly. The sweep uses
-- the same function (now also honouring valid_until). Same signatures/ACL.
--
-- Existing rows are not rewritten here: an UPDATE fires the other BEFORE
-- UPDATE triggers on powers_of_attorney (legal-reference normalisation,
-- website snapshot materialisation, online-capture guard). Legacy early
-- expires_at values stay fail-closed and the application rule reads the
-- earliest of valid_to/valid_until/expires_at, so read and enforcement agree.

create or replace function public.gridex_poa_validity_end_v1(p_valid_to date, p_valid_until date)
returns timestamptz
language sql
immutable
parallel safe
set search_path to 'pg_catalog', 'pg_temp'
as $function$
  select (least(p_valid_to, p_valid_until) + 1)::timestamp at time zone 'Europe/Stockholm'
$function$;

comment on function public.gridex_poa_validity_end_v1(date, date) is
  'Exclusive end of a POA: Stockholm midnight after the earliest of valid_to/valid_until (inclusive last day). NULL when both are NULL.';

revoke all on function public.gridex_poa_validity_end_v1(date, date) from public, anon;
grant execute on function public.gridex_poa_validity_end_v1(date, date) to authenticated, service_role;

create or replace function public.gridex_sync_poa_expires_at()
returns trigger
language plpgsql
set search_path to 'public', 'pg_catalog', 'pg_temp'
as $function$
begin
  new.expires_at := public.gridex_poa_validity_end_v1(new.valid_to, new.valid_until);
  return new;
end;
$function$;

drop trigger if exists powers_of_attorney_sync_expires_at_tg on public.powers_of_attorney;
create trigger powers_of_attorney_sync_expires_at_tg
before insert or update of valid_to, valid_until, expires_at
on public.powers_of_attorney
for each row execute function public.gridex_sync_poa_expires_at();

create or replace function public.gridex_expire_overdue_powers_of_attorney_v1(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions', 'pg_catalog', 'pg_temp'
as $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_expired integer := 0;
  v_now timestamptz := now();
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'poa_expiry_service_role_required';
  end if;

  with due as (
    select id
    from public.powers_of_attorney
    where status in ('signed', 'active', 'accepted', 'sent', 'draft')
      and (valid_to is not null or valid_until is not null)
      and public.gridex_poa_validity_end_v1(valid_to, valid_until) <= v_now
    order by least(valid_to, valid_until), id
    limit v_limit
    for update skip locked
  ),
  expired as (
    update public.powers_of_attorney poa
    set status = 'expired', updated_at = now()
    from due
    where poa.id = due.id
    returning poa.id, poa.company_id, poa.valid_to, poa.valid_until
  ),
  events as (
    insert into public.power_of_attorney_events (company_id, power_of_attorney_id, event_type, payload)
    select company_id, id, 'expired',
           jsonb_build_object('valid_to', valid_to, 'valid_until', valid_until, 'source', 'customer_operations_cron',
             'calendar', 'Europe/Stockholm', 'boundary', public.gridex_poa_validity_end_v1(valid_to, valid_until))
    from expired
    returning 1
  )
  select count(*) into v_expired from events;

  return jsonb_build_object('expired', v_expired);
end
$function$;

revoke all on function public.gridex_expire_overdue_powers_of_attorney_v1(integer) from public, anon, authenticated;
grant execute on function public.gridex_expire_overdue_powers_of_attorney_v1(integer) to service_role;
