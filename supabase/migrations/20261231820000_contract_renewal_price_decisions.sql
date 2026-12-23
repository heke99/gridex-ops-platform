-- QB23 renewal pricing (owner decision 2026-12-20): an expired fixed price must not continue.
--
-- When a renewing fixed-price contract (contract_type 'fixed', auto_renew_enabled, no ends_at,
-- binding_months > 0) reaches its binding end, it moves to a new price from that day. The new
-- price is chosen per contract by the company, or by its default, before the customer's
-- 12 kap. 11 § notice is sent, so the notice always states the actual price.
--
-- Timing per contract (E = binding end = the first day after the binding, as in
-- gridex_contract_binding_ends_on_v1 and the renewal notices; L = the company's notice lead
-- days, 65..90; R = the company's choice lead days, 14..60, default 30):
--   E - L - R   the company is reminded (internal e-mail and an operator task) with two choices:
--               (a) new_prices: the company enters the new fixed price (öre/kWh, optional
--                   monthly fee) the contract moves to at E;
--               (b) area_product: the company's active fixed-price product for the contract's
--                   elområde (contract_price_options + contract_price_option_area_prices,
--                   the price rows quotes and signed contracts already freeze).
--   E - L - 1   last day of the company's choice.
--   E - L       lock day (the day the customer notice is scheduled): without a choice the
--               default applies (below); the decision is locked and the successor price
--               version (contract_price_snapshots, valid_from = E) is written. The customer
--               notice of the same run reads the locked price. A choice made earlier by the
--               company may be locked earlier, from E - 90, when staff send the notice early.
-- Default without a choice (explicit, in gridex_lock_contract_renewal_price_v1):
--   1. the company's configured renewal product (company_contract_renewal_settings
--      .renewal_price_option_id) when it has an active price row for the contract's area on E;
--   2. else the company's only active fixed-price product for the area on E (or the only one
--      marked is_default among several);
--   3. else the decision is blocked: a blocking operator task (raised on the lock day, at
--      least 65 days before E) and the customer notice is not sent with an unknown price.
-- The customer notice decides whether a price may be locked at all (12 kap. 11 §, SFS 2026:1281:
-- the customer is told at least 60 days before E). A choice or default is lockable only when
--   (a) the binding_end_notice for E is not sent and today is E - 60 or earlier, so the notice
--       can carry the price; or
--   (b) the notice was sent (e-mail) or posted (letter) on E - 60 or earlier and stated exactly
--       this price and monthly fee (contract_renewal_notices.details.renewal_price).
--   Otherwise the decision is blocked ('notice_deadline_passed' or 'notice_sent_without_price'),
--   no price version is written and the choice function refuses a new choice with the same code.
--   What the customer then pays is not decided here (owner question).
-- Billing: the successor price version takes effect on E. Already invoiced periods are never
-- changed: a lock is refused (blocked) when an exported or locked billing underlay or a
-- customer invoice of the contract covers a day on or after E. Until the successor exists the
-- existing engine rule (lib/billing/underlayContractCoverage.ts fixedPriceBindingEndedReview)
-- keeps holding every billing segment on or after E that is priced by the old fixed price.
-- A locked successor prices a segment only when the customer notice was sent in time with exactly
-- that price (gridex_check_contract_renewal_price_notice_v1, read by the billing engine); a notice
-- that got stuck holds the period for review instead of billing the new price.
-- A successor price version with source 'contract_renewal_price_v1' can only be inserted by
-- the lock function of this migration (insert-origin trigger, same pattern as the unsigned
-- revision origin), so the billing engine can trust it as a renewal successor.
--
-- What this adds (forward only; no existing row, function or grant is changed):
--   * company_contract_renewal_settings: renewal_price_option_id (the configured default
--     product) and renewal_choice_lead_days (R); changed only by the owner-only
--     gridex_update_contract_renewal_price_settings_v1.
--   * public.contract_renewal_price_decisions: one row per company, contract and binding end.
--   * SECURITY DEFINER functions, service_role only; every write audited.
-- RLS: members of the company read its decisions (gridex_can_read_company), restrictive
-- company guard for every command, no client writes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.company_contract_renewal_settings
  add column renewal_price_option_id uuid,
  add column renewal_choice_lead_days integer not null default 30
    check (renewal_choice_lead_days between 14 and 60),
  add constraint company_contract_renewal_settings_price_option_fkey
    foreign key (company_id, renewal_price_option_id) references public.contract_price_options(company_id, id);
comment on column public.company_contract_renewal_settings.renewal_price_option_id is
  'QB23 renewal pricing: the company''s default fixed-price product for renewing fixed-price contracts (its price per elområde on the binding end).';
comment on column public.company_contract_renewal_settings.renewal_choice_lead_days is
  'QB23 renewal pricing: days before the customer notice that the company is reminded to choose the price after the binding end (14..60, default 30).';

create table public.contract_renewal_price_decisions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  customer_id uuid not null,
  contract_id uuid not null,
  effective_on date not null,
  price_area text check (price_area is null or price_area in ('SE1', 'SE2', 'SE3', 'SE4')),
  status text not null default 'awaiting_company'
    check (status in ('awaiting_company', 'decided', 'locked', 'blocked', 'cancelled')),
  choice text check (choice is null or choice in ('new_prices', 'area_product')),
  decided_by text check (decided_by is null or decided_by in ('company', 'default_settings', 'default_area_product')),
  fixed_price_ore_per_kwh numeric(12, 4) check (fixed_price_ore_per_kwh is null or fixed_price_ore_per_kwh between 0 and 1000),
  monthly_fee_sek numeric(12, 2) check (monthly_fee_sek is null or monthly_fee_sek between 0 and 10000),
  price_option_id uuid,
  area_price_id uuid,
  product_name text check (product_name is null or char_length(product_name) between 1 and 200),
  choice_due_by date not null,
  lock_on date not null,
  reminder_sent_at timestamptz,
  reminder_task_id uuid,
  reminder_communication_log_id uuid,
  blocking_task_id uuid,
  blocked_reason text check (blocked_reason is null or blocked_reason in ('no_default_price', 'area_product_ambiguous',
    'price_area_unknown', 'notice_sent_without_price', 'notice_deadline_passed', 'invoiced_after_effective_date', 'price_version_after_effective_date_exists')),
  decided_at timestamptz,
  decided_by_user_id uuid,
  locked_at timestamptz,
  locked_on date,
  successor_snapshot_id uuid,
  locking_txid bigint,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and pg_column_size(details) < 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contract_renewal_price_decisions_successor_snapshot_id_key unique (company_id, successor_snapshot_id),
  constraint contract_renewal_price_decisions_identity_key unique (company_id, contract_id, effective_on),
  constraint contract_renewal_price_decisions_contract_fkey foreign key (company_id, contract_id)
    references public.customer_contracts(company_id, id),
  constraint contract_renewal_price_decisions_customer_fkey foreign key (company_id, customer_id)
    references public.customers(company_id, id),
  constraint contract_renewal_price_decisions_state_check check (
    (choice is null) = (decided_by is null)
    and (choice is null or fixed_price_ore_per_kwh is not null)
    and (choice is distinct from 'area_product' or (price_option_id is not null and area_price_id is not null and monthly_fee_sek is null))
    and (status not in ('decided', 'locked') or choice is not null)
    and ((status = 'locked') = (locked_at is not null))
    and (status <> 'locked' or (successor_snapshot_id is not null and locked_on is not null))
    and ((status = 'blocked') = (blocked_reason is not null)))
);
create index contract_renewal_price_decisions_company_status_idx
  on public.contract_renewal_price_decisions (company_id, status, lock_on);
comment on table public.contract_renewal_price_decisions is
  'QB23 renewal pricing: the price a renewing fixed-price contract moves to at its binding end (company choice or default), locked before the customer notice; a locked row is final and names its successor price version.';

alter table public.contract_renewal_price_decisions enable row level security;
alter table public.contract_renewal_price_decisions force row level security;
revoke all on table public.contract_renewal_price_decisions from public, anon, authenticated, service_role;
grant select on table public.contract_renewal_price_decisions to authenticated, service_role;
create policy contract_renewal_price_decisions_company_read on public.contract_renewal_price_decisions
  as permissive for select to authenticated using (public.gridex_can_read_company(company_id));
create policy contract_renewal_price_decisions_company_guard on public.contract_renewal_price_decisions
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (public.gridex_can_read_company(company_id));
-- Samma radregel som kundens övriga tabeller (20261223520000): skyddad kund syns bara för behörig handläggare.
CREATE POLICY protected_customer_select_guard ON public.contract_renewal_price_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));

insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
values ('contract_renewal_price_decisions', 'tenant',
  'QB23 renewal pricing: one price decision per company, contract and binding end; company_id NOT NULL with composite keys to the contract and customer.',
  null, 'migration:20261219820000')
on conflict (table_name) do nothing;

-- One contract's renewal-pricing scope: a qualifying renewing fixed-price contract of the
-- company, its binding end, area, customer type and the company's settings. Null otherwise.
create function public.gridex_contract_renewal_price_scope_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select jsonb_build_object(
           'company_id', c.company_id, 'contract_id', c.id, 'customer_id', c.customer_id,
           'effective_on', e.ends_on,
           'price_area', case when upper(btrim(coalesce(c.price_area_used, ''))) in ('SE1', 'SE2', 'SE3', 'SE4')
                              then upper(btrim(c.price_area_used)) end,
           'customer_type', case when cu.customer_type = 'private' then 'private' else 'business' end,
           'lead_days', coalesce(s.notice_lead_days, 75),
           'choice_lead_days', coalesce(s.renewal_choice_lead_days, 30),
           'preferred_option_id', s.renewal_price_option_id,
           'lock_on', e.ends_on - coalesce(s.notice_lead_days, 75),
           'reminder_on', e.ends_on - coalesce(s.notice_lead_days, 75) - coalesce(s.renewal_choice_lead_days, 30),
           'choice_due_by', e.ends_on - coalesce(s.notice_lead_days, 75) - 1)
    from public.customer_contracts c
    join public.customers cu on cu.id = c.customer_id and cu.company_id = c.company_id
    left join public.company_contract_renewal_settings s on s.company_id = c.company_id
    cross join lateral (select public.gridex_contract_binding_ends_on_v1(c) as ends_on) e
   where c.company_id = p_company_id and c.id = p_contract_id
     and c.status in ('signed', 'active') and c.termination_notice_date is null
     and c.ends_at is null and c.auto_renew_enabled and coalesce(c.binding_months, 0) > 0
     and c.contract_type = 'fixed' and e.ends_on is not null
$body$;

-- The company's active fixed-price products with an active price row for an area on a day
-- (contract_price_options + contract_price_option_area_prices). Prices in sek_per_kwh are
-- returned in öre/kWh.
create function public.gridex_contract_renewal_area_product_candidates_v1(
  p_company_id uuid, p_price_area text, p_on date, p_customer_type text)
returns table (option_id uuid, area_price_id uuid, product_name text, option_reference text, area_price_reference text,
  fixed_price_ore_per_kwh numeric, is_default boolean)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select o.id, ap.id, o.customer_name, o.option_reference, ap.price_row_reference,
         case when ap.unit = 'sek_per_kwh' then ap.amount * 100 else ap.amount end, coalesce(o.is_default, false)
    from public.contract_price_options o
    cross join lateral (
      select a.* from public.contract_price_option_area_prices a
       where a.company_id = o.company_id and a.contract_price_option_id = o.id and a.price_area = p_price_area
         and a.status = 'active' and (a.valid_from is null or a.valid_from <= p_on) and (a.valid_to is null or a.valid_to >= p_on)
       order by a.valid_from desc nulls last, a.created_at desc, a.id
       limit 1) ap
   where o.company_id = p_company_id and o.contract_type = 'fixed' and o.status = 'active'
     and o.contract_publication_version_id is not null
     and (o.valid_from is null or o.valid_from <= p_on) and (o.valid_to is null or o.valid_to >= p_on)
     and (o.customer_type is null or o.customer_type = 'both' or o.customer_type = p_customer_type)
$body$;

-- The company's fixed-price product for an area on a day: the preferred (configured) product
-- when it has an active price row for the area that day ('default_settings'), else the only
-- qualifying product, or the only one marked is_default among several ('default_area_product').
create function public.gridex_resolve_contract_renewal_area_product_v1(
  p_company_id uuid, p_price_area text, p_on date, p_customer_type text, p_preferred_option_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_found jsonb;
  v_count integer;
  v_defaults integer;
begin
  if p_company_id is null or p_on is null or p_price_area is null or p_price_area not in ('SE1', 'SE2', 'SE3', 'SE4') then
    return jsonb_build_object('kind', 'none');
  end if;
  if p_preferred_option_id is not null then
    select to_jsonb(x) || jsonb_build_object('kind', 'found', 'source', 'default_settings') into v_found
      from public.gridex_contract_renewal_area_product_candidates_v1(p_company_id, p_price_area, p_on, p_customer_type) x
     where x.option_id = p_preferred_option_id;
    if v_found is not null then return v_found; end if;
  end if;
  select count(*), count(*) filter (where x.is_default) into v_count, v_defaults
    from public.gridex_contract_renewal_area_product_candidates_v1(p_company_id, p_price_area, p_on, p_customer_type) x;
  if v_count = 1 or (v_count > 1 and v_defaults = 1) then
    select to_jsonb(x) || jsonb_build_object('kind', 'found', 'source', 'default_area_product') into v_found
      from public.gridex_contract_renewal_area_product_candidates_v1(p_company_id, p_price_area, p_on, p_customer_type) x
     where v_count = 1 or x.is_default;
    return v_found;
  end if;
  return case when v_count = 0 then jsonb_build_object('kind', 'none')
              else jsonb_build_object('kind', 'ambiguous', 'count', v_count) end;
end
$body$;

-- The customer notice (binding_end_notice) for a binding end, judged against one price: its
-- status, the Swedish day it was sent (e-mail) or posted (letter), and whether it was sent at
-- least 60 days before the binding end stating exactly this price and monthly fee.
create function public.gridex_contract_renewal_price_notice_v1(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select coalesce((
    select jsonb_build_object('notice_status', n.status, 'notice_sent_on', d.sent_on,
             'notice_in_time', coalesce(d.sent_on <= p_effective_on - 60, false),
             'notice_stated', coalesce(d.sent_on <= p_effective_on - 60 and d.price = p_fixed_price_ore_per_kwh
                                       and d.fee = coalesce(p_monthly_fee_sek, 0), false))
      from public.contract_renewal_notices n
      cross join lateral (select
        case when n.status <> 'sent' then null
             when n.channel = 'post' and n.details->>'posted_on' ~ '^\d{4}-\d{2}-\d{2}$' then (n.details->>'posted_on')::date
             else (n.sent_at at time zone 'Europe/Stockholm')::date end as sent_on,
        case when jsonb_typeof(n.details#>'{renewal_price,fixed_price_ore_per_kwh}') = 'number'
             then (n.details#>>'{renewal_price,fixed_price_ore_per_kwh}')::numeric end as price,
        case when jsonb_typeof(n.details#>'{renewal_price,monthly_fee_sek}') = 'number'
             then (n.details#>>'{renewal_price,monthly_fee_sek}')::numeric else 0 end as fee) d
     where n.company_id = p_company_id and n.contract_id = p_contract_id
       and n.kind = 'binding_end_notice' and n.term_end_on = p_effective_on),
    jsonb_build_object('notice_status', null, 'notice_sent_on', null, 'notice_in_time', false, 'notice_stated', false))
$body$;

-- Why a price (null: no choice yet) cannot be locked on a day because of the customer notice,
-- or null when it can. See the header.
create function public.gridex_contract_renewal_price_notice_block_v1(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_today date, p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric)
returns text
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select case
           when (f.notice->>'notice_stated')::boolean then null
           when f.notice->>'notice_status' = 'sent' and (f.notice->>'notice_in_time')::boolean then 'notice_sent_without_price'
           when f.notice->>'notice_status' = 'sent' or p_today > p_effective_on - 60 then 'notice_deadline_passed'
         end
    from (select public.gridex_contract_renewal_price_notice_v1(p_company_id, p_contract_id, p_effective_on,
                   p_fixed_price_ore_per_kwh, p_monthly_fee_sek) as notice) f
$body$;

-- Billing: the customer notice of the locked decision behind a renewal successor price version.
-- Null when the version has no locked decision in the company (the caller then holds).
create function public.gridex_check_contract_renewal_price_notice_v1(p_company_id uuid, p_snapshot_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select public.gridex_contract_renewal_price_notice_v1(d.company_id, d.contract_id, d.effective_on,
           d.fixed_price_ore_per_kwh, d.monthly_fee_sek)
         || jsonb_build_object('company_id', d.company_id, 'contract_id', d.contract_id,
              'snapshot_id', d.successor_snapshot_id, 'effective_on', d.effective_on)
    from public.contract_renewal_price_decisions d
   where d.company_id = p_company_id and d.successor_snapshot_id = p_snapshot_id and d.status = 'locked'
$body$;

-- The work list: renewing fixed-price contracts from their reminder day whose decision is not
-- locked or cancelled (with p_include_settled: every decision, for the admin page), up to a
-- year after the binding end.
create function public.gridex_list_contract_renewal_price_work_v1(
  p_today date, p_limit integer, p_company_id uuid default null, p_include_settled boolean default false)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select coalesce(jsonb_agg(to_jsonb(d) order by d.lock_on, d.contract_id), '[]'::jsonb) from (
    select (sc.scope->>'company_id')::uuid as company_id, (sc.scope->>'customer_id')::uuid as customer_id,
           c.id as contract_id, (sc.scope->>'effective_on')::date as effective_on,
           (sc.scope->>'reminder_on')::date as reminder_on, (sc.scope->>'choice_due_by')::date as choice_due_by,
           (sc.scope->>'lock_on')::date as lock_on, sc.scope->>'price_area' as price_area,
           sc.scope->>'customer_type' as customer_type, (sc.scope->>'preferred_option_id')::uuid as preferred_option_id,
           c.contract_name, c.contract_number, c.customer_contract_reference,
           coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           dc.id as decision_id, dc.status as decision_status, dc.choice, dc.decided_by, dc.fixed_price_ore_per_kwh,
           dc.monthly_fee_sek, dc.product_name, dc.reminder_sent_at, dc.reminder_task_id, dc.blocking_task_id,
           dc.blocked_reason, dc.locked_on, dc.successor_snapshot_id,
           (sc.scope->>'effective_on')::date - 60 as last_choice_on, nt.notice->>'notice_status' as notice_status,
           (nt.notice->>'notice_sent_on')::date as notice_sent_on, (nt.notice->>'notice_stated')::boolean as notice_stated,
           case when dc.status is distinct from 'locked' and dc.status is distinct from 'cancelled' then
             public.gridex_contract_renewal_price_notice_block_v1(c.company_id, c.id, (sc.scope->>'effective_on')::date, p_today,
               dc.fixed_price_ore_per_kwh, dc.monthly_fee_sek) end as notice_block
      from public.customer_contracts c
      cross join lateral (select public.gridex_contract_renewal_price_scope_v1(c.company_id, c.id) as scope) sc
      join public.customers cu on cu.id = c.customer_id and cu.company_id = c.company_id
      left join public.contract_renewal_price_decisions dc
        on dc.company_id = c.company_id and dc.contract_id = c.id and dc.effective_on = (sc.scope->>'effective_on')::date
      cross join lateral (select public.gridex_contract_renewal_price_notice_v1(c.company_id, c.id,
        (sc.scope->>'effective_on')::date, dc.fixed_price_ore_per_kwh, dc.monthly_fee_sek) as notice) nt
     where (p_company_id is null or c.company_id = p_company_id)
       and c.contract_type = 'fixed' and c.ends_at is null and c.auto_renew_enabled
       and sc.scope is not null
       and p_today >= (sc.scope->>'reminder_on')::date
       and p_today <= (sc.scope->>'effective_on')::date + 365
       and (p_include_settled or dc.id is null or dc.status in ('awaiting_company', 'decided', 'blocked'))
     order by (sc.scope->>'lock_on')::date, c.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d
$body$;

-- The decision for the contract's current binding end (the notice facts read its locked price),
-- with notice_stated: the customer notice was sent in time with exactly this price.
create function public.gridex_get_contract_renewal_price_decision_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select to_jsonb(d) || public.gridex_contract_renewal_price_notice_v1(d.company_id, d.contract_id, d.effective_on,
           d.fixed_price_ore_per_kwh, d.monthly_fee_sek)
    from public.contract_renewal_price_decisions d
    join public.customer_contracts c on c.company_id = d.company_id and c.id = d.contract_id
   where d.company_id = p_company_id and d.contract_id = p_contract_id
     and d.effective_on = public.gridex_contract_binding_ends_on_v1(c)
     and d.status <> 'cancelled'
$body$;

-- Internal: one audit row of a decision.
create function public.gridex_audit_contract_renewal_price_v1(
  p_row public.contract_renewal_price_decisions, p_action text, p_actor_user_id uuid, p_old jsonb, p_previous_status text)
returns void
language sql security definer
set search_path = pg_catalog, pg_temp
as $body$
  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_row.company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
    case when p_actor_user_id is null then 'contract_renewal_prices' end,
    'contract_renewal_price_decision', p_row.id::text, p_action, p_old,
    jsonb_build_object('status', p_row.status, 'choice', p_row.choice, 'decided_by', p_row.decided_by,
      'fixed_price_ore_per_kwh', p_row.fixed_price_ore_per_kwh, 'monthly_fee_sek', p_row.monthly_fee_sek,
      'price_option_id', p_row.price_option_id, 'area_price_id', p_row.area_price_id, 'product_name', p_row.product_name,
      'blocked_reason', p_row.blocked_reason, 'successor_snapshot_id', p_row.successor_snapshot_id),
    jsonb_build_object('contract_id', p_row.contract_id, 'customer_id', p_row.customer_id, 'effective_on', p_row.effective_on,
      'price_area', p_row.price_area, 'lock_on', p_row.lock_on, 'rule', 'QB23-renewal-pricing'),
    gen_random_uuid()::text, 'contract-renewal-price:' || p_row.id::text, 'contract_renewal_price_decision', p_row.id::text,
    p_previous_status, p_row.status)
$body$;

-- Opens the contract's decision (awaiting the company) and records the reminder. Idempotent:
-- the first reminder time, task and log are kept.
create function public.gridex_open_contract_renewal_price_decision_v1(
  p_company_id uuid, p_contract_id uuid, p_today date, p_reminder_task_id uuid, p_communication_log_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_created boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_contract_id is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  if p_today < (v_scope->>'reminder_on')::date then
    raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
  end if;
  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, (v_scope->>'effective_on')::date,
    v_scope->>'price_area', (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date)
  on conflict (company_id, contract_id, effective_on) do nothing;
  v_created := found;
  update public.contract_renewal_price_decisions
     set reminder_task_id = coalesce(reminder_task_id, p_reminder_task_id),
         reminder_communication_log_id = coalesce(reminder_communication_log_id, p_communication_log_id),
         reminder_sent_at = case when reminder_sent_at is null and (p_reminder_task_id is not null or p_communication_log_id is not null)
                                 then statement_timestamp() else reminder_sent_at end,
         updated_at = statement_timestamp()
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = (v_scope->>'effective_on')::date
  returning * into v_row;
  if v_created then
    perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.opened', null, null, null);
  end if;
  return to_jsonb(v_row) || jsonb_build_object('created', v_created);
end
$body$;

-- The company's choice: (a) new_prices or (b) area_product. Needs the pricing.write permission
-- in the company. Allowed until the decision is locked (a locked price is in the customer
-- notice) and only while the customer notice can still carry the price, or already stated
-- exactly it. A decision blocked for another reason is resolved by a choice.
create function public.gridex_choose_contract_renewal_price_v1(
  p_company_id uuid, p_actor_user_id uuid, p_contract_id uuid, p_effective_on date, p_choice text,
  p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric, p_price_option_id uuid, p_today date)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_before public.contract_renewal_price_decisions%rowtype;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_product jsonb;
  v_effective date;
  v_block text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null or p_contract_id is null or p_effective_on is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'pricing.write') is not true then
    raise exception using errcode = '42501', message = 'contract_renewal_price_permission_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  v_effective := (v_scope->>'effective_on')::date;
  if p_effective_on <> v_effective then
    raise exception using errcode = '23514', message = 'contract_renewal_price_effective_date_mismatch';
  end if;
  if p_choice is null or p_choice not in ('new_prices', 'area_product') then
    raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
  end if;
  if p_choice = 'new_prices' then
    if p_fixed_price_ore_per_kwh is null or p_fixed_price_ore_per_kwh <= 0 or p_fixed_price_ore_per_kwh > 1000
       or p_fixed_price_ore_per_kwh <> round(p_fixed_price_ore_per_kwh, 4) then
      raise exception using errcode = '22023', message = 'contract_renewal_price_fixed_price_invalid';
    end if;
    if p_monthly_fee_sek is not null and (p_monthly_fee_sek < 0 or p_monthly_fee_sek > 10000
       or p_monthly_fee_sek <> round(p_monthly_fee_sek, 2)) then
      raise exception using errcode = '22023', message = 'contract_renewal_price_monthly_fee_invalid';
    end if;
    if p_price_option_id is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
  else
    if p_price_option_id is null or p_fixed_price_ore_per_kwh is not null or p_monthly_fee_sek is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
    v_product := public.gridex_resolve_contract_renewal_area_product_v1(p_company_id, v_scope->>'price_area', v_effective,
      v_scope->>'customer_type', p_price_option_id);
    if v_product->>'kind' is distinct from 'found' or (v_product->>'option_id')::uuid <> p_price_option_id then
      raise exception using errcode = '23514', message = 'contract_renewal_price_area_product_unavailable';
    end if;
  end if;

  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, v_effective, v_scope->>'price_area',
    (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date)
  on conflict (company_id, contract_id, effective_on) do nothing;
  select * into strict v_before from public.contract_renewal_price_decisions
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = v_effective for update;
  if v_before.status in ('locked', 'cancelled') then
    raise exception using errcode = '55000', message = 'contract_renewal_price_locked';
  end if;
  v_block := public.gridex_contract_renewal_price_notice_block_v1(p_company_id, p_contract_id, v_effective, p_today,
    case when p_choice = 'new_prices' then p_fixed_price_ore_per_kwh else (v_product->>'fixed_price_ore_per_kwh')::numeric end,
    case when p_choice = 'new_prices' then p_monthly_fee_sek end);
  if v_block is not null then
    raise exception using errcode = '55000', message = 'contract_renewal_price_' || v_block;
  end if;

  update public.contract_renewal_price_decisions
     set status = 'decided', choice = p_choice, decided_by = 'company',
         fixed_price_ore_per_kwh = case when p_choice = 'new_prices' then p_fixed_price_ore_per_kwh
                                        else (v_product->>'fixed_price_ore_per_kwh')::numeric end,
         monthly_fee_sek = case when p_choice = 'new_prices' then p_monthly_fee_sek end,
         price_option_id = case when p_choice = 'area_product' then p_price_option_id end,
         area_price_id = case when p_choice = 'area_product' then (v_product->>'area_price_id')::uuid end,
         product_name = case when p_choice = 'area_product' then v_product->>'product_name' end,
         blocked_reason = null, decided_at = statement_timestamp(), decided_by_user_id = p_actor_user_id,
         details = details || jsonb_build_object('option_reference', v_product->>'option_reference',
           'area_price_reference', v_product->>'area_price_reference'),
         updated_at = statement_timestamp()
   where id = v_before.id
  returning * into v_row;
  perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.chosen', p_actor_user_id,
    jsonb_build_object('status', v_before.status, 'choice', v_before.choice, 'decided_by', v_before.decided_by,
      'fixed_price_ore_per_kwh', v_before.fixed_price_ore_per_kwh, 'monthly_fee_sek', v_before.monthly_fee_sek,
      'price_option_id', v_before.price_option_id),
    v_before.status);
  return to_jsonb(v_row);
end
$body$;

-- Locks the decision and writes the successor price version (valid_from = the binding end).
-- Never when the customer notice cannot carry, or did not state, the price (see the header).
-- Without a choice on or after the lock day the default applies; without a default the
-- decision is blocked with p_blocking_task_id. Idempotent: a locked decision is
-- returned unchanged; a blocked decision is retried (a product may have been published).
create function public.gridex_lock_contract_renewal_price_v1(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_today date, p_blocking_task_id uuid,
  p_actor_user_id uuid default null)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_before public.contract_renewal_price_decisions%rowtype;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_original public.contract_price_snapshots%rowtype;
  v_product jsonb;
  v_block text;
  v_new_id uuid;
  v_price numeric;
  v_base jsonb;
  v_components jsonb;
  v_json jsonb;
  v_area text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_contract_id is null or p_effective_on is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  if p_effective_on <> (v_scope->>'effective_on')::date then
    raise exception using errcode = '23514', message = 'contract_renewal_price_effective_date_mismatch';
  end if;
  v_area := v_scope->>'price_area';
  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, p_effective_on, v_area,
    (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date)
  on conflict (company_id, contract_id, effective_on) do nothing;
  select * into strict v_before from public.contract_renewal_price_decisions
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = p_effective_on for update;
  if v_before.status = 'locked' then
    return to_jsonb(v_before) || jsonb_build_object('unchanged', true);
  end if;
  if v_before.status = 'cancelled' then
    raise exception using errcode = '55000', message = 'contract_renewal_price_cancelled';
  end if;
  v_row := v_before;

  if v_row.choice is not null then
    -- A choice locks from the start of the notice window (staff may send the notice early).
    if p_today < p_effective_on - 90 then
      raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
    end if;
  else
    if p_today < (v_scope->>'lock_on')::date then
      raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
    end if;
  end if;

  -- The customer notice first: without it no price, chosen or default, may start to apply.
  v_block := public.gridex_contract_renewal_price_notice_block_v1(p_company_id, p_contract_id, p_effective_on, p_today,
    v_row.fixed_price_ore_per_kwh, v_row.monthly_fee_sek);
  if v_block is null and v_row.choice is null then
    if v_area is null then
      v_block := 'price_area_unknown';
    else
      v_product := public.gridex_resolve_contract_renewal_area_product_v1(p_company_id, v_area, p_effective_on,
        v_scope->>'customer_type', (v_scope->>'preferred_option_id')::uuid);
      if v_product->>'kind' = 'found' then
        update public.contract_renewal_price_decisions
           set choice = 'area_product', decided_by = v_product->>'source',
               fixed_price_ore_per_kwh = (v_product->>'fixed_price_ore_per_kwh')::numeric, monthly_fee_sek = null,
               price_option_id = (v_product->>'option_id')::uuid, area_price_id = (v_product->>'area_price_id')::uuid,
               product_name = v_product->>'product_name', decided_at = statement_timestamp(), decided_by_user_id = null,
               details = details || jsonb_build_object('option_reference', v_product->>'option_reference',
                 'area_price_reference', v_product->>'area_price_reference'),
               updated_at = statement_timestamp()
         where id = v_row.id
        returning * into v_row;
      elsif v_product->>'kind' = 'ambiguous' then
        v_block := 'area_product_ambiguous';
      else
        v_block := 'no_default_price';
      end if;
    end if;
  end if;

  if v_block is null then
    -- Never change an invoiced period: no exported or locked underlay and no invoice of the
    -- contract may cover a day on or after the effective date (underlay ends are exclusive).
    if exists (select 1 from public.billing_underlays u
                where u.company_id = p_company_id and u.contract_id = p_contract_id
                  and u.billing_period_end > p_effective_on
                  and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null))
       or exists (select 1 from public.customer_invoices i
                   where i.company_id = p_company_id
                     and (i.contract_id = p_contract_id or i.customer_contract_id = p_contract_id
                          or i.billing_underlay_id in (select u.id from public.billing_underlays u
                                                        where u.company_id = p_company_id and u.contract_id = p_contract_id))
                     and coalesce(i.period_end, i.period_start) >= p_effective_on
                     and coalesce(i.status, '') not in ('cancelled', 'void', 'voided', 'deleted', 'rejected')) then
      v_block := 'invoiced_after_effective_date';
    elsif exists (select 1 from public.contract_price_snapshots s
                   where s.company_id = p_company_id and s.contract_id = p_contract_id and s.valid_from >= p_effective_on) then
      v_block := 'price_version_after_effective_date_exists';
    end if;
  end if;

  if v_block is not null then
    update public.contract_renewal_price_decisions
       set status = 'blocked', blocked_reason = v_block, blocking_task_id = coalesce(p_blocking_task_id, blocking_task_id),
           updated_at = statement_timestamp()
     where id = v_row.id
    returning * into v_row;
    if v_before.status is distinct from 'blocked' or v_before.blocked_reason is distinct from v_block then
      perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.blocked', p_actor_user_id,
        jsonb_build_object('status', v_before.status, 'blocked_reason', v_before.blocked_reason), v_before.status);
    end if;
    return to_jsonb(v_row) || jsonb_build_object('unchanged', false);
  end if;

  -- The successor price version. Copies the bound version's VAT, direction and channel facts.
  select * into v_contract from public.customer_contracts c where c.company_id = p_company_id and c.id = p_contract_id for update;
  select * into v_original from public.contract_price_snapshots s
   where s.company_id = p_company_id and s.contract_id = p_contract_id and s.valid_from < p_effective_on
   order by (s.id = v_contract.contract_price_snapshot_id) desc, s.valid_from desc, s.created_at desc
   limit 1;
  v_price := v_row.fixed_price_ore_per_kwh;
  v_base := jsonb_build_array(jsonb_build_object('source_type', 'fixed', 'label', 'Fast pris', 'weight_percent', 100,
    'fixed_price_sek_per_kwh', round(v_price / 100, 6), 'price_area', v_area));
  v_components := case when v_row.monthly_fee_sek is not null and v_row.monthly_fee_sek > 0 then
      jsonb_build_array(jsonb_build_object('name', 'Månadsavgift', 'component_code', 'monthly_fee',
        'component_type', 'fixed_monthly_fee', 'calculation_type', 'fixed_monthly', 'unit', 'sek_month',
        'status', 'active', 'amount', v_row.monthly_fee_sek, 'metadata', jsonb_build_object('lifecycle', 'per_month')))
    else
      jsonb_build_array(jsonb_build_object('name', 'Fakturaavgift', 'component_code', 'invoice_fee',
        'component_type', 'invoice_fee', 'calculation_type', 'per_invoice', 'unit', 'sek_invoice',
        'status', 'active', 'amount', 0, 'metadata', jsonb_build_object('lifecycle', 'per_invoice')))
    end;
  v_json := jsonb_strip_nulls(jsonb_build_object(
    'snapshot_schema', 'gridex_contract_renewal_price_v1',
    'source', 'contract_renewal_price_v1',
    'pricing_model', 'fixed',
    'contract_type', 'fixed',
    'price_area', v_area,
    'fixed_price_ore_per_kwh', v_price,
    'monthly_fee_sek', v_row.monthly_fee_sek,
    'vat_rate', coalesce(v_original.snapshot_json->'vat_rate', to_jsonb(v_contract.vat_rate), to_jsonb(0.25)),
    'energy_direction', coalesce(v_original.snapshot_json->>'energy_direction', v_contract.energy_direction, 'consumption'),
    'interval_resolution', v_original.snapshot_json->>'interval_resolution',
    'invoice_delivery_method', coalesce(v_original.invoice_delivery_method, v_original.snapshot_json->>'invoice_delivery_method'),
    'renewal_decision_id', v_row.id,
    'renewal_choice', v_row.choice,
    'renewal_decided_by', v_row.decided_by,
    'effective_on', p_effective_on,
    'previous_price_snapshot_id', v_original.id,
    'price_option_id', v_row.price_option_id,
    'area_price_id', v_row.area_price_id,
    'price_option_reference', v_row.details->>'option_reference',
    'area_price_reference', v_row.details->>'area_price_reference',
    'product_name', v_row.product_name,
    'base_price_components_snapshot', v_base,
    'price_components_snapshot', v_components));
  v_new_id := gen_random_uuid();
  update public.contract_renewal_price_decisions
     set successor_snapshot_id = v_new_id, locking_txid = txid_current(), status = 'decided', blocked_reason = null,
         updated_at = statement_timestamp()
   where id = v_row.id;
  insert into public.contract_price_snapshots (id, company_id, contract_id, customer_id, pricing_model,
    base_price_components_snapshot, price_components_snapshot, snapshot_json, valid_from, valid_to, source,
    contract_number, customer_number, snapshot_schema_version)
  values (v_new_id, p_company_id, p_contract_id, v_row.customer_id, 'fixed', v_base, v_components, v_json,
    p_effective_on, null, 'contract_renewal_price_v1', coalesce(v_original.contract_number, v_contract.contract_number),
    coalesce(v_original.customer_number, v_contract.customer_number), 'gridex_contract_renewal_price_v1');
  update public.contract_renewal_price_decisions
     set status = 'locked', locked_at = statement_timestamp(), locked_on = p_today, updated_at = statement_timestamp()
   where id = v_row.id
  returning * into v_row;

  perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.locked', p_actor_user_id,
    jsonb_build_object('status', v_before.status, 'choice', v_before.choice, 'decided_by', v_before.decided_by), v_before.status);
  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
    case when p_actor_user_id is null then 'contract_renewal_prices' end, 'customer_contract', p_contract_id::text,
    'customer_contract.renewal_price_applied',
    jsonb_build_object('price_snapshot_id', v_original.id,
      'fixed_price_ore_per_kwh', coalesce(v_original.snapshot_json->'fixed_price_ore_per_kwh', to_jsonb(v_contract.fixed_price_ore_per_kwh))),
    jsonb_build_object('price_snapshot_id', v_new_id, 'fixed_price_ore_per_kwh', v_price, 'monthly_fee_sek', v_row.monthly_fee_sek,
      'effective_on', p_effective_on, 'choice', v_row.choice, 'decided_by', v_row.decided_by),
    jsonb_build_object('renewal_price_decision_id', v_row.id, 'legal_note',
      'Price after the binding end, stated in the 12 kap. 11 § notice before it takes effect.'),
    gen_random_uuid()::text, 'customer-contract:' || p_contract_id::text, 'customer_contract', p_contract_id::text, null, null);
  return to_jsonb(v_row) || jsonb_build_object('unchanged', false);
end
$body$;

-- Only the lock function above may write a renewal successor price version.
create function public.gridex_contract_renewal_price_snapshot_origin_v1()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
begin
  if new.source = 'contract_renewal_price_v1' and (
    auth.role() is distinct from 'service_role' or new.valid_to is not null or new.pricing_model is distinct from 'fixed'
    or not exists (
      select 1 from public.contract_renewal_price_decisions d
       where d.successor_snapshot_id = new.id and d.company_id = new.company_id and d.contract_id = new.contract_id
         and d.customer_id = new.customer_id and d.effective_on = new.valid_from and d.status = 'decided'
         and d.locking_txid = txid_current()
         and (new.snapshot_json->>'fixed_price_ore_per_kwh')::numeric = d.fixed_price_ore_per_kwh
         and new.snapshot_json->>'renewal_decision_id' = d.id::text)) then
    raise exception using errcode = '42501', message = 'contract_renewal_price_snapshot_origin_required';
  end if;
  return new;
end
$body$;
create trigger aabd_contract_price_renewal_successor_origin_v1
  before insert on public.contract_price_snapshots
  for each row execute function public.gridex_contract_renewal_price_snapshot_origin_v1();

-- Cancels open decisions whose contract no longer qualifies (not signed or active, terminated,
-- no longer a renewing fixed price, or a moved binding end). Locked decisions are final.
create function public.gridex_cancel_stale_contract_renewal_price_decisions_v1(p_today date, p_limit integer)
returns integer
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_row public.contract_renewal_price_decisions%rowtype;
  v_count integer := 0;
  v_previous text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  for v_row in
    select d.* from public.contract_renewal_price_decisions d
     where d.status in ('awaiting_company', 'decided', 'blocked')
       and (public.gridex_contract_renewal_price_scope_v1(d.company_id, d.contract_id) is null
            or (public.gridex_contract_renewal_price_scope_v1(d.company_id, d.contract_id)->>'effective_on')::date <> d.effective_on)
     order by d.lock_on, d.id
     limit greatest(1, least(coalesce(p_limit, 500), 2000))
     for update
  loop
    v_previous := v_row.status;
    update public.contract_renewal_price_decisions
       set status = 'cancelled', blocked_reason = null, updated_at = statement_timestamp(),
           details = details || jsonb_build_object('cancelled_on', p_today)
     where id = v_row.id
    returning * into v_row;
    perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.cancelled', null,
      jsonb_build_object('status', v_previous), v_previous);
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$body$;

-- Owner-only renewal price settings (same owner rule as gridex_update_contract_renewal_settings_v1).
create function public.gridex_update_contract_renewal_price_settings_v1(
  p_company_id uuid, p_actor_user_id uuid, p_price_option_id uuid, p_choice_lead_days integer)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_before public.company_contract_renewal_settings%rowtype;
  v_after public.company_contract_renewal_settings%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_settings_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_scope_required';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding')) then
    raise exception using errcode = '55000', message = 'contract_renewal_settings_company_not_operational';
  end if;
  if not exists (
    select 1 from public.company_memberships m
     where m.company_id = p_company_id and m.user_id = p_actor_user_id
       and m.membership_role = 'owner' and m.status = 'active' and coalesce(m.is_active, false)
       and m.disabled_at is null and m.removed_at is null and m.suspended_at is null) then
    raise exception using errcode = '42501', message = 'contract_renewal_settings_owner_required';
  end if;
  if p_choice_lead_days is null or p_choice_lead_days not between 14 and 60 then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_choice_lead_days_invalid';
  end if;
  if p_price_option_id is not null and not exists (
    select 1 from public.contract_price_options o
     where o.company_id = p_company_id and o.id = p_price_option_id and o.contract_type = 'fixed'
       and o.status = 'active' and o.contract_publication_version_id is not null) then
    raise exception using errcode = '23514', message = 'contract_renewal_settings_price_option_invalid';
  end if;

  select * into v_before from public.company_contract_renewal_settings where company_id = p_company_id for update;
  insert into public.company_contract_renewal_settings as s (company_id, renewal_price_option_id, renewal_choice_lead_days, updated_by)
  values (p_company_id, p_price_option_id, p_choice_lead_days, p_actor_user_id)
  on conflict (company_id) do update set
    renewal_price_option_id = excluded.renewal_price_option_id,
    renewal_choice_lead_days = excluded.renewal_choice_lead_days,
    updated_by = excluded.updated_by, updated_at = statement_timestamp()
  returning * into v_after;

  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company_contract_renewal_settings', p_company_id::text,
    'contract_renewal_settings.price_updated',
    case when v_before.company_id is null then null
         else jsonb_build_object('renewal_price_option_id', v_before.renewal_price_option_id,
                                 'renewal_choice_lead_days', v_before.renewal_choice_lead_days) end,
    jsonb_build_object('renewal_price_option_id', v_after.renewal_price_option_id,
                       'renewal_choice_lead_days', v_after.renewal_choice_lead_days),
    jsonb_build_object('source', 'contract_renewal_price_settings'),
    gen_random_uuid()::text, 'contract-renewal-settings:' || p_company_id::text,
    'company_contract_renewal_settings', p_company_id::text);
  return to_jsonb(v_after);
end
$body$;

revoke all on function public.gridex_contract_renewal_price_scope_v1(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.gridex_contract_renewal_area_product_candidates_v1(uuid, text, date, text) from public, anon, authenticated, service_role;
revoke all on function public.gridex_resolve_contract_renewal_area_product_v1(uuid, text, date, text, uuid) from public, anon, authenticated;
revoke all on function public.gridex_contract_renewal_price_notice_v1(uuid, uuid, date, numeric, numeric)
  from public, anon, authenticated, service_role;
revoke all on function public.gridex_contract_renewal_price_notice_block_v1(uuid, uuid, date, date, numeric, numeric)
  from public, anon, authenticated, service_role;
revoke all on function public.gridex_check_contract_renewal_price_notice_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_list_contract_renewal_price_work_v1(date, integer, uuid, boolean) from public, anon, authenticated;
revoke all on function public.gridex_get_contract_renewal_price_decision_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_audit_contract_renewal_price_v1(public.contract_renewal_price_decisions, text, uuid, jsonb, text)
  from public, anon, authenticated, service_role;
revoke all on function public.gridex_open_contract_renewal_price_decision_v1(uuid, uuid, date, uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_choose_contract_renewal_price_v1(uuid, uuid, uuid, date, text, numeric, numeric, uuid, date)
  from public, anon, authenticated;
revoke all on function public.gridex_lock_contract_renewal_price_v1(uuid, uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_contract_renewal_price_snapshot_origin_v1() from public, anon, authenticated;
revoke all on function public.gridex_cancel_stale_contract_renewal_price_decisions_v1(date, integer) from public, anon, authenticated;
revoke all on function public.gridex_update_contract_renewal_price_settings_v1(uuid, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.gridex_resolve_contract_renewal_area_product_v1(uuid, text, date, text, uuid) to service_role;
grant execute on function public.gridex_list_contract_renewal_price_work_v1(date, integer, uuid, boolean) to service_role;
grant execute on function public.gridex_get_contract_renewal_price_decision_v1(uuid, uuid) to service_role;
grant execute on function public.gridex_check_contract_renewal_price_notice_v1(uuid, uuid) to service_role;
grant execute on function public.gridex_open_contract_renewal_price_decision_v1(uuid, uuid, date, uuid, uuid) to service_role;
grant execute on function public.gridex_choose_contract_renewal_price_v1(uuid, uuid, uuid, date, text, numeric, numeric, uuid, date)
  to service_role;
grant execute on function public.gridex_lock_contract_renewal_price_v1(uuid, uuid, date, date, uuid, uuid) to service_role;
grant execute on function public.gridex_cancel_stale_contract_renewal_price_decisions_v1(date, integer) to service_role;
grant execute on function public.gridex_update_contract_renewal_price_settings_v1(uuid, uuid, uuid, integer) to service_role;

commit;
