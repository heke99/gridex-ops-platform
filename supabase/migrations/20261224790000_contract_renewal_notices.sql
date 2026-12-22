-- QB23 (owner request 2026-12-20): notices before a contract's binding or term ends.
--
-- What this adds (forward only; no existing table, function, grant or row is changed):
--
--   * public.company_contract_renewal_settings: one row per company. Optional extra
--     reminder (on/off, 7-59 days before the end), the lead time of the 11 § notice
--     (65-90 days before the end, default 75, so the first attempt always lands inside the
--     60-90 day window with at least five days left for the manual-post fallback) and the
--     follow-on product after a fixed price or a fixed term ends (product, price-list
--     reference, notice period, short description). Without a row the defaults apply;
--     without a follow-on product a notice that needs "pris efter avtalets slut" goes to an
--     operator.
--   * public.contract_renewal_notices: one row per company, contract, kind and term end.
--     Kinds:
--       binding_end_notice   SFS 2026:1281 12 kap. 11 § (ellagen 9 kap. 15 § before
--                            2027-01-01) for a contract that renews automatically
--                            (auto_renew_enabled, no ends_at, AVT-016): the end of the
--                            binding is read as "löper ut" (owner decision, cautious
--                            reading). Window: 90..60 days before the binding end.
--       term_end_reminder    optional extra reminder, renewing contracts and fixed-term
--                            contracts (ends_at) alike.
--       renewal_confirmation on or just after the binding end (0..30 days): the contract now
--                            runs on; 12 kap. 15 § (the renewal carries the summary).
--       fixed_term_end_notice the prepared 11 § notice for a fixed-term contract (ends_at),
--                            sent only by staff from the existing producer's manual task
--                            (contract_end_notice_manual); never listed for the runner.
--     A fixed-term contract's 11 § obligation stays with the existing producer
--     (gridex_list_due_contract_end_notices_v1, contracts with ends_at).
--   * Dates: customer_contracts.starts_at, ends_at and termination_notice_date are date in
--     the repository schema and timestamptz in some environments. Every day is taken as
--     (x::timestamptz at time zone 'Europe/Stockholm')::date inside functions that run with
--     TimeZone Europe/Stockholm, which gives the same Swedish calendar day for both types
--     (also inside gridex_contract_binding_ends_on_v1). No arithmetic on the raw columns.
--   * Reads: gridex_list_due_contract_renewal_notices_v1 (the runner's due list),
--     gridex_list_contract_term_overview_v1 (the admin list) and
--     gridex_get_contract_notice_source_v1 (one contract: staff send, preview, customer card)
--     and gridex_list_pending_contract_end_notice_receipts_v1 (legal records still to write). Writes: gridex_record_contract_renewal_notice_v1,
--     gridex_cancel_stale_contract_renewal_notices_v1 and the owner-only
--     gridex_update_contract_renewal_settings_v1. All SECURITY DEFINER, service_role only.
--   * 12 kap. 17 § note: a renewal that only follows the contract's own renewal clause is
--     not a change of terms; this migration never changes a contract.
--
-- RLS: members of the company read its rows (gridex_can_read_company), with a restrictive
-- company guard for every command; no client writes. service_role reads; writes go through
-- the functions below.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table public.company_contract_renewal_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  reminder_enabled boolean not null default true,
  reminder_days_before_end integer not null default 30
    check (reminder_days_before_end between 7 and 59),
  notice_lead_days integer not null default 75
    check (notice_lead_days between 65 and 90),
  follow_on_product_name text
    check (follow_on_product_name is null or (char_length(follow_on_product_name) between 2 and 120
      and follow_on_product_name = btrim(follow_on_product_name) and follow_on_product_name !~ '[[:cntrl:]]')),
  follow_on_price_reference text
    check (follow_on_price_reference is null or (char_length(follow_on_price_reference) between 5 and 300
      and follow_on_price_reference = btrim(follow_on_price_reference) and follow_on_price_reference !~ '[[:cntrl:]]')),
  follow_on_description text
    check (follow_on_description is null or (char_length(follow_on_description) between 2 and 500
      and follow_on_description = btrim(follow_on_description) and follow_on_description !~ '[[:cntrl:]]')),
  follow_on_notice_months integer check (follow_on_notice_months is null or follow_on_notice_months between 0 and 12),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_contract_renewal_settings_follow_on_pair check (
    (follow_on_product_name is null) = (follow_on_price_reference is null)
    and (follow_on_description is null or follow_on_product_name is not null)
    and (follow_on_notice_months is null or follow_on_product_name is not null))
);
comment on table public.company_contract_renewal_settings is
  'QB23: per-company settings for contract renewal and end notices. Defaults (no row): reminder on, 30 days; 11 § notice 75 days before the end; no follow-on product.';

create table public.contract_renewal_notices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  customer_id uuid not null,
  contract_id uuid not null,
  kind text not null check (kind in ('binding_end_notice', 'term_end_reminder', 'renewal_confirmation', 'fixed_term_end_notice')),
  term_end_on date not null,
  due_by date not null,
  status text not null default 'scheduled' check (status in
    ('scheduled', 'sent', 'held_unverified_sender', 'manual_post_required', 'manual_review_required', 'failed', 'cancelled')),
  channel text check (channel is null or channel in ('email', 'post')),
  communication_log_id uuid,
  operator_task_id uuid,
  held_reason text check (held_reason is null or char_length(held_reason) between 1 and 300),
  sent_at timestamptz,
  sent_by uuid,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and pg_column_size(details) < 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contract_renewal_notices_identity_key unique (company_id, contract_id, kind, term_end_on),
  constraint contract_renewal_notices_contract_fkey foreign key (company_id, contract_id)
    references public.customer_contracts(company_id, id),
  constraint contract_renewal_notices_customer_fkey foreign key (company_id, customer_id)
    references public.customers(company_id, id),
  constraint contract_renewal_notices_sent_check check (
    (status = 'sent') = (sent_at is not null)
    and (status <> 'sent' or channel is not null)
    and (status <> 'sent' or channel <> 'email' or communication_log_id is not null))
);
create index contract_renewal_notices_company_status_idx
  on public.contract_renewal_notices (company_id, status, due_by);
comment on table public.contract_renewal_notices is
  'QB23: one notice per company, contract, kind and term end (binding_end_notice = 12 kap. 11 § for renewing contracts; term_end_reminder; renewal_confirmation). A sent row is never changed again.';

alter table public.company_contract_renewal_settings enable row level security;
alter table public.company_contract_renewal_settings force row level security;
alter table public.contract_renewal_notices enable row level security;
alter table public.contract_renewal_notices force row level security;
revoke all on table public.company_contract_renewal_settings from public, anon, authenticated, service_role;
revoke all on table public.contract_renewal_notices from public, anon, authenticated, service_role;
grant select on table public.company_contract_renewal_settings to authenticated, service_role;
grant select on table public.contract_renewal_notices to authenticated, service_role;

create policy company_contract_renewal_settings_company_read on public.company_contract_renewal_settings
  as permissive for select to authenticated using (public.gridex_can_read_company(company_id));
create policy company_contract_renewal_settings_company_guard on public.company_contract_renewal_settings
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (public.gridex_can_read_company(company_id));
create policy contract_renewal_notices_company_read on public.contract_renewal_notices
  as permissive for select to authenticated using (public.gridex_can_read_company(company_id));
create policy contract_renewal_notices_company_guard on public.contract_renewal_notices
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (public.gridex_can_read_company(company_id));
-- Samma radregel som kundens övriga tabeller (20261223520000): skyddad kund syns bara för behörig handläggare.
CREATE POLICY protected_customer_select_guard ON public.contract_renewal_notices AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));

insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
values
  ('company_contract_renewal_settings', 'tenant',
   'QB23: one row of contract renewal and end notice settings per company; company_id is the primary key.', null,
   'migration:20261219790000'),
  ('contract_renewal_notices', 'tenant',
   'QB23: renewal and end notices per company, contract, kind and term end; company_id NOT NULL with composite keys to the contract and customer.', null,
   'migration:20261219790000')
on conflict (table_name) do nothing;

-- The runner's due list. Renewing contracts: signed or active, automatic renewal, no
-- ends_at and no registered notice, a known binding end (gridex_contract_binding_ends_on_v1).
-- Fixed-term contracts (ends_at) appear only for the optional reminder. p_include_early lists
-- every 11 § notice inside the legal window (the admin "Skicka nu"); without it only notices
-- whose scheduled day (end minus the company's lead days) has come. A sent or cancelled
-- notice is never listed; a manual-post notice only with p_include_early.
create function public.gridex_list_due_contract_renewal_notices_v1(
  p_today date, p_limit integer, p_company_id uuid default null, p_contract_id uuid default null,
  p_include_early boolean default false)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with settings as (
    select co.id as company_id,
           coalesce(s.reminder_enabled, true) as reminder_enabled,
           coalesce(s.reminder_days_before_end, 30) as reminder_days,
           coalesce(s.notice_lead_days, 75) as lead_days,
           s.follow_on_product_name, s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months
      from public.companies co
      left join public.company_contract_renewal_settings s on s.company_id = co.id
     where p_company_id is null or co.id = p_company_id
  ), base as (
    select c.*,
           case when c.ends_at is null then 'renewing' else 'fixed_term' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id is not null and c.customer_id is not null
       and c.status in ('signed', 'active') and c.termination_notice_date is null
       and (p_company_id is null or c.company_id = p_company_id)
       and (p_contract_id is null or c.id = p_contract_id)
       and ((c.ends_at is null and c.auto_renew_enabled and coalesce(c.binding_months, 0) > 0) or c.ends_at is not null)
  ), candidates as (
    select b.*, s.reminder_enabled, s.reminder_days, s.lead_days, s.follow_on_product_name,
           s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months,
           k.kind, k.window_from, k.due_by, k.scheduled_on
      from base b
      join settings s on s.company_id = b.company_id
      cross join lateral (values
        ('binding_end_notice'::text, b.term_end_on - 90, b.term_end_on - 60, b.term_end_on - s.lead_days),
        ('renewal_confirmation'::text, b.term_end_on, b.term_end_on + 30, b.term_end_on),
        ('term_end_reminder'::text, b.term_end_on - s.reminder_days, b.term_end_on - 1, b.term_end_on - s.reminder_days)
      ) as k(kind, window_from, due_by, scheduled_on)
     where b.term_end_on is not null
       and p_today between k.window_from and k.due_by
       and (k.kind = 'term_end_reminder' or b.source = 'renewing')
       and (k.kind <> 'term_end_reminder' or s.reminder_enabled)
       and (k.kind <> 'binding_end_notice' or p_include_early or p_today >= k.scheduled_on)
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.due_by, d.contract_id, d.kind), '[]'::jsonb) from (
    select x.company_id, x.customer_id, x.id as contract_id, x.kind, x.source, x.term_end_on, x.window_from,
           x.due_by, x.scheduled_on, n.id as notice_id, n.status as notice_status, n.operator_task_id,
           cu.customer_type, coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           cu.email as customer_email, cu.invoice_email as customer_invoice_email,
           x.invoice_email as contract_invoice_email,
           x.contract_name, x.contract_number, x.customer_contract_reference, x.contract_type,
           x.binding_months, x.auto_renew_term_months, x.notice_days, x.notice_months, x.break_fee_sek,
           x.fixed_price_ore_per_kwh, x.spot_markup_ore_per_kwh, x.markup_ore_per_kwh, x.monthly_fee_sek, x.vat_rate,
           x.price_snapshot as contract_price_snapshot,
           ps.id as price_snapshot_id, ps.pricing_model as price_snapshot_pricing_model,
           ps.invoice_delivery_method as price_snapshot_invoice_delivery_method, ps.snapshot_json as price_snapshot_json,
           x.reminder_days, x.lead_days, x.follow_on_product_name, x.follow_on_price_reference, x.follow_on_description,
           x.follow_on_notice_months
      from candidates x
      join public.customers cu on cu.id = x.customer_id and cu.company_id = x.company_id
      left join public.contract_price_snapshots ps
        on ps.id = x.contract_price_snapshot_id and ps.company_id = x.company_id and ps.contract_id = x.id
      left join public.contract_renewal_notices n
        on n.company_id = x.company_id and n.contract_id = x.id and n.kind = x.kind and n.term_end_on = x.term_end_on
     where n.id is null
        or n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
        or (p_include_early and n.status = 'manual_post_required')
     order by x.due_by, x.id, x.kind
     limit greatest(1, least(coalesce(p_limit, 100), 500))) d
$body$;
comment on function public.gridex_list_due_contract_renewal_notices_v1(date, integer, uuid, uuid, boolean) is
  'QB23: due renewal and end notices (binding_end_notice 90..60 days before a renewing contract''s binding end, from the company''s lead day unless p_include_early; renewal_confirmation 0..30 days after; term_end_reminder when enabled). Fixed-term 11 § notices stay with gridex_list_due_contract_end_notices_v1.';

-- The admin list and the read function for one contract: signed or active contracts whose
-- binding end (renewing) or last day (fixed term) lies from 30 days ago to p_horizon_days
-- ahead, with their notices and the existing producer's 11 § record for a fixed term.
create function public.gridex_list_contract_term_overview_v1(
  p_company_id uuid, p_today date, p_horizon_days integer, p_limit integer, p_contract_id uuid default null)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with base as (
    select c.*,
           case when c.ends_at is null then 'renewing' else 'fixed_term' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id = p_company_id and c.customer_id is not null
       and c.status in ('signed', 'active')
       and (p_contract_id is null or c.id = p_contract_id)
       and ((c.ends_at is null and c.auto_renew_enabled and coalesce(c.binding_months, 0) > 0) or c.ends_at is not null)
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.term_end_on, d.contract_id), '[]'::jsonb) from (
    select b.company_id, b.customer_id, b.id as contract_id, b.source, b.term_end_on, b.contract_name, b.contract_number,
           b.customer_contract_reference, b.contract_type, b.binding_months, b.auto_renew_term_months, b.notice_days,
           b.notice_months, (b.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date as termination_notice_date,
           b.status, b.auto_renew_enabled, b.break_fee_sek,
           coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name, cu.customer_type,
           coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'status', n.status, 'channel', n.channel,
                       'due_by', n.due_by, 'sent_at', n.sent_at, 'held_reason', n.held_reason, 'operator_task_id', n.operator_task_id,
                       'communication_log_id', n.communication_log_id, 'reasons', n.details->'reasons', 'updated_at', n.updated_at)
                       order by n.kind)
                       from public.contract_renewal_notices n
                      where n.company_id = b.company_id and n.contract_id = b.id and n.term_end_on = b.term_end_on), '[]'::jsonb) as notices,
           (select jsonb_build_object('occurred_on', r.occurred_on, 'due_by', r.due_by, 'channel', r.details->>'channel',
                     'notice_reference', r.details->>'noticeReference')
              from public.customer_legal_records r
             where r.company_id = b.company_id and r.contract_id = b.id and r.kind = 'contract_end_notice'
             order by r.occurred_on desc limit 1) as end_notice_record
      from base b
      join public.customers cu on cu.id = b.customer_id and cu.company_id = b.company_id
     where b.term_end_on is not null
       and (p_contract_id is not null
            or b.term_end_on between p_today - 30 and p_today + greatest(1, least(coalesce(p_horizon_days, 120), 400)))
     order by b.term_end_on, b.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d
$body$;

-- One contract's notice facts (the same fields as the due list, without a kind or window):
-- the staff send of a fixed-term contract's prepared notice, the admin preview and the read
-- function for the customer card. Includes the contract's notices for its term end and its
-- contract_end_notice records (the existing producer's handoff and any recorded dispatch).
create function public.gridex_get_contract_notice_source_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with settings as (
    select coalesce(s.reminder_enabled, true) as reminder_enabled,
           coalesce(s.reminder_days_before_end, 30) as reminder_days,
           coalesce(s.notice_lead_days, 75) as lead_days,
           s.follow_on_product_name, s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months
      from public.companies co
      left join public.company_contract_renewal_settings s on s.company_id = co.id
     where co.id = p_company_id
  ), base as (
    select c.*,
           case when c.ends_at is null then 'renewing' else 'fixed_term' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id = p_company_id and c.id = p_contract_id and c.customer_id is not null
  )
  select to_jsonb(d) from (
    select x.company_id, x.customer_id, x.id as contract_id, x.source, x.term_end_on, x.status,
           x.auto_renew_enabled, (x.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date as termination_notice_date,
           cu.customer_type, coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           cu.email as customer_email, cu.invoice_email as customer_invoice_email,
           x.invoice_email as contract_invoice_email,
           x.contract_name, x.contract_number, x.customer_contract_reference, x.contract_type,
           x.binding_months, x.auto_renew_term_months, x.notice_days, x.notice_months, x.break_fee_sek,
           x.fixed_price_ore_per_kwh, x.spot_markup_ore_per_kwh, x.markup_ore_per_kwh, x.monthly_fee_sek, x.vat_rate,
           x.price_snapshot as contract_price_snapshot,
           ps.id as price_snapshot_id, ps.pricing_model as price_snapshot_pricing_model,
           ps.invoice_delivery_method as price_snapshot_invoice_delivery_method, ps.snapshot_json as price_snapshot_json,
           st.reminder_days, st.lead_days, st.follow_on_product_name, st.follow_on_price_reference, st.follow_on_description,
           st.follow_on_notice_months,
           coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'status', n.status, 'channel', n.channel,
                       'due_by', n.due_by, 'sent_at', n.sent_at, 'operator_task_id', n.operator_task_id,
                       'communication_log_id', n.communication_log_id, 'details', n.details) order by n.kind)
                       from public.contract_renewal_notices n
                      where n.company_id = x.company_id and n.contract_id = x.id and n.term_end_on = x.term_end_on), '[]'::jsonb) as notices,
           coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'occurred_on', r.occurred_on, 'due_by', r.due_by,
                       'channel', r.details->>'channel', 'contract_ends_on', r.details->>'contractEndsOn',
                       'notice_reference', r.details->>'noticeReference', 'closed_at', r.closed_at) order by r.occurred_on, r.id)
                       from public.customer_legal_records r
                      where r.company_id = x.company_id and r.contract_id = x.id and r.kind = 'contract_end_notice'), '[]'::jsonb)
             as end_notice_records
      from base x
      cross join settings st
      join public.customers cu on cu.id = x.customer_id and cu.company_id = x.company_id
      left join public.contract_price_snapshots ps
        on ps.id = x.contract_price_snapshot_id and ps.company_id = x.company_id and ps.contract_id = x.id) d
$body$;

-- Records the outcome of one notice. A sent notice is final: a later call returns it
-- unchanged (never sent twice, never downgraded). Every status change is audited; the first
-- renewal_confirmation also records that the binding ended and the contract runs on.
create function public.gridex_record_contract_renewal_notice_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_kind text, p_term_end_on date, p_due_by date,
  p_status text, p_channel text, p_communication_log_id uuid, p_operator_task_id uuid, p_held_reason text,
  p_details jsonb, p_actor_user_id uuid default null)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_existing public.contract_renewal_notices%rowtype;
  v_row public.contract_renewal_notices%rowtype;
  v_created boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_notice_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_contract_id is null or p_term_end_on is null or p_due_by is null then
    raise exception using errcode = '22023', message = 'contract_renewal_notice_scope_required';
  end if;
  if p_kind is null or p_kind not in ('binding_end_notice', 'term_end_reminder', 'renewal_confirmation', 'fixed_term_end_notice') then
    raise exception using errcode = '22023', message = 'contract_renewal_notice_kind_invalid';
  end if;
  if p_status is null or p_status not in ('scheduled', 'sent', 'held_unverified_sender', 'manual_post_required',
      'manual_review_required', 'failed', 'cancelled') then
    raise exception using errcode = '22023', message = 'contract_renewal_notice_status_invalid';
  end if;
  if p_status = 'sent' and (p_channel is null or (p_channel = 'email' and p_communication_log_id is null)) then
    raise exception using errcode = '22023', message = 'contract_renewal_notice_sent_evidence_required';
  end if;
  if p_details is not null and jsonb_typeof(p_details) <> 'object' then
    raise exception using errcode = '22023', message = 'contract_renewal_notice_details_invalid';
  end if;
  if not exists (select 1 from public.customer_contracts c
                  where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id) then
    raise exception using errcode = '23503', message = 'contract_renewal_notice_contract_not_found';
  end if;

  insert into public.contract_renewal_notices (company_id, customer_id, contract_id, kind, term_end_on, due_by, status)
  values (p_company_id, p_customer_id, p_contract_id, p_kind, p_term_end_on, p_due_by, 'scheduled')
  on conflict (company_id, contract_id, kind, term_end_on) do nothing;
  v_created := found;
  select * into strict v_existing from public.contract_renewal_notices
   where company_id = p_company_id and contract_id = p_contract_id and kind = p_kind and term_end_on = p_term_end_on
   for update;

  if v_existing.status = 'sent' then
    -- Final: only the details of a sent notice may be completed (sent again, e.g. the legal
    -- record written later); its status, channel, log and time never change.
    if p_status = 'sent' and p_details is not null and p_details <> '{}'::jsonb then
      update public.contract_renewal_notices
         set details = details || p_details, updated_at = statement_timestamp()
       where id = v_existing.id
       returning * into v_existing;
    end if;
    return to_jsonb(v_existing) || jsonb_build_object('unchanged', true);
  end if;

  update public.contract_renewal_notices
     set status = p_status,
         due_by = p_due_by,
         channel = case when p_status = 'sent' then p_channel else coalesce(p_channel, channel) end,
         communication_log_id = coalesce(p_communication_log_id, communication_log_id),
         operator_task_id = coalesce(p_operator_task_id, operator_task_id),
         held_reason = case when p_status = 'sent' then null else p_held_reason end,
         sent_at = case when p_status = 'sent' then statement_timestamp() else null end,
         sent_by = case when p_status = 'sent' then p_actor_user_id else null end,
         details = details || coalesce(p_details, '{}'::jsonb),
         updated_at = statement_timestamp()
   where id = v_existing.id
   returning * into v_row;

  if v_existing.status is distinct from v_row.status or v_created then
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
      case when p_actor_user_id is null then 'contract_renewal_notices' end,
      'contract_renewal_notice', v_row.id::text, 'contract_renewal_notice.status_changed',
      case when v_created then null else jsonb_build_object('status', v_existing.status) end,
      jsonb_build_object('status', v_row.status, 'channel', v_row.channel),
      jsonb_build_object('kind', v_row.kind, 'contract_id', v_row.contract_id, 'term_end_on', v_row.term_end_on,
        'due_by', v_row.due_by, 'held_reason', v_row.held_reason, 'communication_log_id', v_row.communication_log_id,
        'operator_task_id', v_row.operator_task_id),
      gen_random_uuid()::text, 'contract-renewal-notice:' || v_row.id::text, 'contract_renewal_notice', v_row.id::text,
      case when v_created then null else v_existing.status end, v_row.status);
  end if;

  if v_created and p_kind = 'renewal_confirmation' then
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, null, 'system', 'contract_renewal_notices', 'customer_contract', p_contract_id::text,
      'customer_contract.binding_ended_renewed', null,
      jsonb_build_object('binding_ended_on', p_term_end_on, 'runs_on', 'tills_vidare'),
      jsonb_build_object('renewal_notice_id', v_row.id, 'legal_note',
        'Renewal under the contract''s own renewal clause; not a change of terms (SFS 2026:1281 12 kap. 17 §).'),
      gen_random_uuid()::text, 'customer-contract:' || p_contract_id::text, 'customer_contract', p_contract_id::text, null, null);
  end if;

  return to_jsonb(v_row) || jsonb_build_object('unchanged', false);
end
$body$;

-- Cancels open notices whose contract no longer qualifies: terminated or noticed, no longer
-- signed or active, a moved binding end, or an optional reminder whose window has passed.
create function public.gridex_cancel_stale_contract_renewal_notices_v1(p_today date, p_limit integer)
returns integer
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_notice_service_role_required';
  end if;
  with stale as (
    select n.id,
           case
             when c.id is null or c.status not in ('signed', 'active') then 'contract_not_active'
             when c.termination_notice_date is not null then 'contract_terminated'
             when n.kind in ('binding_end_notice', 'renewal_confirmation') and (c.ends_at is not null or not c.auto_renew_enabled)
               then 'contract_not_renewing'
             when n.kind = 'fixed_term_end_notice' and c.ends_at is null then 'contract_not_fixed_term'
             when (case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                        else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end)
                  is distinct from n.term_end_on then 'term_end_moved'
             when n.kind = 'term_end_reminder' and p_today > n.due_by then 'window_passed'
           end as reason
      from public.contract_renewal_notices n
      left join public.customer_contracts c on c.id = n.contract_id and c.company_id = n.company_id
     where n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
     order by n.due_by, n.id
     limit greatest(1, least(coalesce(p_limit, 500), 2000))
  ), cancelled as (
    update public.contract_renewal_notices n
       set status = 'cancelled', held_reason = s.reason, updated_at = statement_timestamp()
      from stale s
     where n.id = s.id and s.reason is not null
    returning n.*
  ), audited as (
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    select x.company_id, null, 'system', 'contract_renewal_notices', 'contract_renewal_notice', x.id::text,
           'contract_renewal_notice.status_changed', null, jsonb_build_object('status', 'cancelled'),
           jsonb_build_object('kind', x.kind, 'contract_id', x.contract_id, 'term_end_on', x.term_end_on, 'held_reason', x.held_reason),
           gen_random_uuid()::text, 'contract-renewal-notice:' || x.id::text, 'contract_renewal_notice', x.id::text, null, 'cancelled'
      from cancelled x
    returning 1
  )
  select count(*) into v_count from audited;
  return v_count;
end
$body$;

-- Sent fixed-term notices whose legal record (customer_legal_records, contract_end_notice)
-- could not be written at sending, e.g. because the existing producer recorded its handoff the
-- same day. The runner writes them on a later day.
create function public.gridex_list_pending_contract_end_notice_receipts_v1(p_limit integer)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select coalesce(jsonb_agg(to_jsonb(d) order by d.sent_at, d.id), '[]'::jsonb) from (
    select n.id, n.company_id, n.customer_id, n.contract_id, n.kind, n.term_end_on, n.due_by, n.channel,
           n.communication_log_id, n.operator_task_id, n.sent_at, n.sent_by
      from public.contract_renewal_notices n
     where n.kind = 'fixed_term_end_notice' and n.status = 'sent' and n.details->>'legal_record_pending' = 'true'
     order by n.sent_at, n.id
     limit greatest(1, least(coalesce(p_limit, 100), 500))) d
$body$;

-- Owner-only settings (same owner rule as the company's contract templates): an active,
-- enabled owner membership of an active or onboarding company. Audited with old and new values.
create function public.gridex_update_contract_renewal_settings_v1(
  p_company_id uuid, p_actor_user_id uuid, p_reminder_enabled boolean, p_reminder_days_before_end integer,
  p_notice_lead_days integer, p_follow_on_product_name text, p_follow_on_price_reference text, p_follow_on_description text,
  p_follow_on_notice_months integer)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_before public.company_contract_renewal_settings%rowtype;
  v_after public.company_contract_renewal_settings%rowtype;
  v_product text := nullif(btrim(regexp_replace(coalesce(p_follow_on_product_name, ''), '[[:space:]]+', ' ', 'g')), '');
  v_price text := nullif(btrim(regexp_replace(coalesce(p_follow_on_price_reference, ''), '[[:space:]]+', ' ', 'g')), '');
  v_description text := nullif(btrim(regexp_replace(coalesce(p_follow_on_description, ''), '[[:space:]]+', ' ', 'g')), '');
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
  if p_reminder_enabled is null or p_reminder_days_before_end is null or p_notice_lead_days is null then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_value_required';
  end if;
  if p_reminder_days_before_end not between 7 and 59 then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_reminder_days_invalid';
  end if;
  if p_notice_lead_days not between 65 and 90 then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_lead_days_invalid';
  end if;
  if (v_product is null) <> (v_price is null) or (v_description is not null and v_product is null)
     or (p_follow_on_notice_months is not null and v_product is null) then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_follow_on_incomplete';
  end if;
  if p_follow_on_notice_months is not null and p_follow_on_notice_months not between 0 and 12 then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_notice_months_invalid';
  end if;

  select * into v_before from public.company_contract_renewal_settings where company_id = p_company_id for update;
  insert into public.company_contract_renewal_settings as s (company_id, reminder_enabled, reminder_days_before_end,
    notice_lead_days, follow_on_product_name, follow_on_price_reference, follow_on_description, follow_on_notice_months,
    updated_by)
  values (p_company_id, p_reminder_enabled, p_reminder_days_before_end, p_notice_lead_days, v_product, v_price,
    v_description, p_follow_on_notice_months, p_actor_user_id)
  on conflict (company_id) do update set
    reminder_enabled = excluded.reminder_enabled, reminder_days_before_end = excluded.reminder_days_before_end,
    notice_lead_days = excluded.notice_lead_days, follow_on_product_name = excluded.follow_on_product_name,
    follow_on_price_reference = excluded.follow_on_price_reference, follow_on_description = excluded.follow_on_description,
    follow_on_notice_months = excluded.follow_on_notice_months, updated_by = excluded.updated_by, updated_at = statement_timestamp()
  returning * into v_after;

  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company_contract_renewal_settings', p_company_id::text,
    'contract_renewal_settings.updated',
    case when v_before.company_id is null then null else to_jsonb(v_before) - 'created_at' - 'updated_at' - 'updated_by' end,
    to_jsonb(v_after) - 'created_at' - 'updated_at' - 'updated_by',
    jsonb_build_object('source', 'contract_renewal_settings'),
    gen_random_uuid()::text, 'contract-renewal-settings:' || p_company_id::text,
    'company_contract_renewal_settings', p_company_id::text);

  return to_jsonb(v_after);
end
$body$;

revoke all on function public.gridex_list_due_contract_renewal_notices_v1(date, integer, uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.gridex_list_contract_term_overview_v1(uuid, date, integer, integer, uuid) from public, anon, authenticated;
revoke all on function public.gridex_get_contract_notice_source_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_record_contract_renewal_notice_v1(uuid, uuid, uuid, text, date, date, text, text, uuid, uuid, text, jsonb, uuid)
  from public, anon, authenticated;
revoke all on function public.gridex_cancel_stale_contract_renewal_notices_v1(date, integer) from public, anon, authenticated;
revoke all on function public.gridex_list_pending_contract_end_notice_receipts_v1(integer) from public, anon, authenticated;
revoke all on function public.gridex_update_contract_renewal_settings_v1(uuid, uuid, boolean, integer, integer, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.gridex_list_due_contract_renewal_notices_v1(date, integer, uuid, uuid, boolean) to service_role;
grant execute on function public.gridex_list_contract_term_overview_v1(uuid, date, integer, integer, uuid) to service_role;
grant execute on function public.gridex_get_contract_notice_source_v1(uuid, uuid) to service_role;
grant execute on function public.gridex_record_contract_renewal_notice_v1(uuid, uuid, uuid, text, date, date, text, text, uuid, uuid, text, jsonb, uuid)
  to service_role;
grant execute on function public.gridex_cancel_stale_contract_renewal_notices_v1(date, integer) to service_role;
grant execute on function public.gridex_list_pending_contract_end_notice_receipts_v1(integer) to service_role;
grant execute on function public.gridex_update_contract_renewal_settings_v1(uuid, uuid, boolean, integer, integer, text, text, text, integer)
  to service_role;

commit;
