-- R9: a contract offer may state its notice period in days. The days are a term of the
-- offer's price version (price_plan_versions.snapshot_json -> 'notice_days'); the price
-- option column notice_months is NOT NULL and is 0 for such an offer.
--
-- Every path that creates a contract from an offer (internal sale, intake, website, partner
-- API) copies notice_months only. Instead of changing each of those functions, one BEFORE
-- INSERT trigger gives the new contract the days of the price version it is bound to:
--   * an offer without notice_days changes nothing, so existing offers keep their months;
--   * no months, or the option's 0 months: notice_days is set and notice_months cleared
--     (a contract has one unit, customer_contracts_notice_one_unit_check);
--   * more than 0 months together with an offer in days is refused: two notice periods;
--   * an unreadable notice_days value is refused instead of being dropped.
-- Months are never converted to days. Only the company's own price version is read.
--
-- The trigger name sorts after customer_contracts_bind_* (which sets price_plan_version_id)
-- and before trg_gridex_customer_contracts_auto_renew_guard. New object only; no function is
-- replaced and no stored contract is changed. Requires notice_days from 20261222620000.
begin;
set local lock_timeout = '3s';

create function public.gridex_customer_contract_offer_notice_days_v1()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := new.company_id;
  v_price_plan_version_id uuid := new.price_plan_version_id;
  v_days jsonb;
begin
  if new.notice_days is not null then
    return new;
  end if;
  if v_company_id is null then
    select customer.company_id into v_company_id
      from public.customers customer where customer.id = new.customer_id;
  end if;
  if v_price_plan_version_id is null and new.contract_offer_id is not null then
    select offer.price_plan_version_id into v_price_plan_version_id
      from public.contract_offers offer
     where offer.id = new.contract_offer_id and offer.company_id = v_company_id;
  end if;
  if v_price_plan_version_id is null then
    return new;
  end if;

  select version.snapshot_json -> 'notice_days' into v_days
    from public.price_plan_versions version
   where version.id = v_price_plan_version_id and version.company_id = v_company_id;
  if v_days is null or v_days = 'null'::jsonb then
    return new;
  end if;
  if jsonb_typeof(v_days) <> 'number' or (v_days #>> '{}') !~ '^[0-9]{1,4}$'
     or (v_days #>> '{}')::integer > 3650 then
    raise exception using errcode = '23514', message = 'contract_offer_notice_days_invalid';
  end if;
  if coalesce(new.notice_months, 0) <> 0 then
    raise exception using errcode = '23514', message = 'contract_notice_period_conflict',
      detail = 'The offer states its notice period in days; the contract states months.';
  end if;

  new.notice_days := (v_days #>> '{}')::integer;
  new.notice_months := null;
  return new;
end
$$;

comment on function public.gridex_customer_contract_offer_notice_days_v1() is
  'R9: gives a new contract the notice period in days of the price version it is bound to. Mirrored by offerNoticeDays in lib/contracts/offerNotice.ts.';
revoke all on function public.gridex_customer_contract_offer_notice_days_v1()
  from public, anon, authenticated, service_role;

create trigger customer_contracts_offer_notice_days_v1
  before insert on public.customer_contracts
  for each row execute function public.gridex_customer_contract_offer_notice_days_v1();

commit;
