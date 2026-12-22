-- AVT-020: a new price version on a signed contract could be written without any notice to the
-- customer (row level security allows company staff to insert into contract_price_snapshots), and the
-- billing engine prices the month from that version. The registered notice about changed terms now
-- decides: without it, or before its time has passed, the price version is refused.
--
-- Not affected: the first price version of a contract, a contract that is not signed, ordinary variation
-- under the same price formula (no new version is written), a new price after the binding period
-- (own notice, 20261222880000), and an addendum the customer signed. Those two have their own origin guards.
create function public.gridex_contract_price_change_notice_guard_v1()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_consumer boolean;
begin
  if new.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1',
                    'staff_manually_verified_signed_addendum_v1', 'customer_contract_unsigned_edit') then
    return new;
  end if;
  -- An unknown customer kind gets the consumer's longer time.
  select coalesce(cu.customer_type, 'private') <> 'business' into v_consumer
    from public.customer_contracts c
    left join public.customers cu on cu.company_id = c.company_id and cu.id = c.customer_id
   where c.company_id = new.company_id and c.id = new.contract_id and c.status in ('signed', 'active');
  if not found or not exists (select 1 from public.contract_price_snapshots s
                               where s.company_id = new.company_id and s.contract_id = new.contract_id) then
    return new;
  end if;
  if new.valid_from is null or not exists (
    select 1 from public.customer_legal_records r
     where r.company_id = new.company_id and r.contract_id = new.contract_id and r.kind = 'terms_change_notice'
       and r.closed_at is null and nullif(btrim(r.details->>'noticeReference'), '') is not null
       and r.due_by <= new.valid_from
       and new.valid_from >= case when v_consumer then (r.occurred_on + interval '2 months')::date else r.occurred_on + 14 end) then
    raise exception using errcode = '23514', message = 'contract_price_change_notice_required';
  end if;
  return new;
end
$body$;
revoke all on function public.gridex_contract_price_change_notice_guard_v1() from public, anon, authenticated;
create trigger aabe_contract_price_change_notice_v1
  before insert on public.contract_price_snapshots
  for each row execute function public.gridex_contract_price_change_notice_guard_v1();
