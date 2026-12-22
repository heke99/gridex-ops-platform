-- A notice about changed terms could be registered, but nothing put the new price on the contract: the old price was
-- billed for ever. Staff now enter the price the notice stated, and approve it when the day has come. Until then the old
-- price applies. Ellagen (2026:1281) 9 kap. 18 b §: notice two months before for a consumer, two weeks for others.
--
-- The terms can be changed only with support in the contract itself (elmarknadslagen 2026:1281 12 kap. 17 §: "med stöd av
-- avtalet"). The right is read from the frozen document the customer signed, per amount; without it nothing is changed.
-- A price is never changed during the binding period.
--
-- The new price version copies the version that applies and changes only the entered amounts. The price versions are
-- immutable and open-ended, so the billing timeline check (renewal_price_applies_v1) is told that the new version takes over.
begin;
set local lock_timeout = '5s';

create table gridex_billing_source.terms_change_prices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  contract_id uuid not null,
  customer_id uuid not null,
  notice_id uuid not null unique references public.customer_legal_records(id) on delete restrict,
  effective_on date not null,
  fixed_price_ore_per_kwh numeric,
  monthly_fee_sek numeric,
  spot_markup_ore_per_kwh numeric,
  status text not null default 'planned' check (status in ('planned', 'applied')),
  planned_by uuid not null,
  planned_at timestamptz not null default now(),
  approved_by uuid,
  approved_at timestamptz,
  valid_from date,
  snapshot_id uuid,
  applying_txid bigint,
  foreign key (company_id, contract_id) references public.customer_contracts(company_id, id),
  check (coalesce(fixed_price_ore_per_kwh, monthly_fee_sek, spot_markup_ore_per_kwh) is not null),
  check (fixed_price_ore_per_kwh > 0 and fixed_price_ore_per_kwh <= 1000),
  check (monthly_fee_sek >= 0 and monthly_fee_sek <= 10000),
  check (spot_markup_ore_per_kwh >= 0 and spot_markup_ore_per_kwh <= 1000),
  check ((status = 'applied') = (snapshot_id is not null and valid_from is not null and approved_by is not null and approved_at is not null))
);
create index terms_change_prices_contract_idx on gridex_billing_source.terms_change_prices (company_id, contract_id);
alter table gridex_billing_source.terms_change_prices enable row level security;
revoke all on table gridex_billing_source.terms_change_prices from public, anon, authenticated, service_role;

-- Which amounts the signed document lets the company change. A sentence gives a right when the company "får" or "förbehåller
-- sig rätten att" justera or ändra the amount (section 4 of the contract templates). A sentence that only says how a change is
-- notified gives none, and neither does a contract without a frozen signed document.
create function gridex_billing_source.signed_price_change_rights_v1(p_company uuid, p_contract uuid)
returns jsonb
language sql stable
set search_path = pg_catalog, pg_temp
as $body$
  with signed as (
    select r.contract_document from public.customer_contract_signature_requests r
     where r.company_id = p_company and r.customer_contract_id = p_contract and r.used_at is not null and r.revoked_at is null
     order by r.used_at desc, r.id limit 1
  ), paragraphs as (
    select lower(case when jsonb_typeof(b->'lines') = 'array'
        then (select string_agg((select string_agg(case when t->>'field' like 'bolag.%' then 'bolaget' else t->>'text' end, '' order by o)
                                         from jsonb_path_query(l, 'strict $.** ? (@.text.type() == "string")') with ordinality x(t, o)), ' ' order by n)
                from jsonb_array_elements(b->'lines') with ordinality y(l, n))
        else (select string_agg(case when t->>'field' like 'bolag.%' then 'bolaget' else t->>'text' end, '' order by o)
                from jsonb_path_query(b, 'strict $.** ? (@.text.type() == "string")') with ordinality x(t, o)) end) as body
      from signed cross join lateral jsonb_array_elements(case when jsonb_typeof(contract_document->'blocks') = 'array' then contract_document->'blocks' else '[]' end) b
     where b->>'type' in ('paragraph', 'list')
  ), sentences as (
    select substring(s from '^(.*?)\m(?:justera|ändra)\M') as before, substring(s from '\m(?:justera|ändra)\M(.*)$') as change
      from paragraphs cross join lateral regexp_split_to_table(body, '(?<=[.!?])\s+') s
  ), rights as (
    -- What comes after the reason ("med anledning av ...") is not what is changed.
    select regexp_replace(change, '\m(med anledning|vid|utifrån|på grund|när|om|för att)\M.*$', '') as amount, change
      from sentences
     where before ~ '\m(får|förbehåller sig\M.*\mrätten att)\M' and before !~ '\m(inte|ej|aldrig|kunden|kundens)\M'
  )
  select jsonb_build_object(
    'spot_markup_ore_per_kwh', coalesce(bool_or(amount ~ '\mpåslag'), false),
    'monthly_fee_sek', coalesce(bool_or(amount ~ '\m(månadsavgift|fasta avgift)'), false),
    'fixed_price_ore_per_kwh', coalesce(bool_or(amount ~ '\mfasta (prisdelen|elpriset)\M' and change ~ '\mårsdag'), false))
    from rights
$body$;
revoke all on function gridex_billing_source.signed_price_change_rights_v1(uuid, uuid) from public, anon, authenticated, service_role;

-- What the notice can change, and why not when it cannot. Amounts exclude VAT, as on the price version.
create function gridex_billing_source.terms_change_price_basis_v1(p_company uuid, p_notice uuid)
returns jsonb
language plpgsql stable
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_notice public.customer_legal_records%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_version public.contract_price_snapshots%rowtype;
  v_consumer boolean;
  v_earliest date;
  v_bound_until date;
  v_base jsonb;
  v_components jsonb;
  v_amounts jsonb;
  v_rights jsonb;
  v_started date;
  v_result jsonb;
begin
  select * into v_notice from public.customer_legal_records r
   where r.company_id = p_company and r.id = p_notice and r.kind = 'terms_change_notice' and r.contract_id is not null and r.due_by is not null;
  if not found then return null; end if;
  select * into v_contract from public.customer_contracts c where c.company_id = p_company and c.id = v_notice.contract_id;
  if not found then return null; end if;
  v_result := jsonb_build_object('notice_id', v_notice.id, 'contract_id', v_contract.id, 'customer_id', v_contract.customer_id,
    'contract_number', v_contract.contract_number, 'contract_name', v_contract.contract_name,
    'sent_on', v_notice.occurred_on, 'effective_on', v_notice.due_by, 'problem', null);
  select public.gridex_customer_type_is_consumer_v1(cu.customer_type) into v_consumer
    from public.customers cu where cu.company_id = p_company and cu.id = v_contract.customer_id;
  -- Ellagen 9 kap. 18 b §: a consumer two months, others two weeks after the notice.
  v_earliest := case when coalesce(v_consumer, true) then v_notice.occurred_on + interval '2 months' else v_notice.occurred_on + 14 end;
  if v_notice.closed_at is not null or nullif(btrim(v_notice.details->>'noticeReference'), '') is null
     or v_notice.due_by < v_earliest then
    return v_result || jsonb_build_object('problem', 'terms_change_price_notice_not_valid');
  end if;
  if v_contract.status not in ('signed', 'active') then
    return v_result || jsonb_build_object('problem', 'terms_change_price_contract_not_active');
  end if;
  if v_contract.termination_notice_date is not null then
    return v_result || jsonb_build_object('problem', 'terms_change_price_contract_terminated');
  end if;
  -- Only a contract that runs until further notice can be changed this way.
  v_bound_until := public.gridex_contract_binding_ends_on_v1(v_contract);
  if (coalesce(v_contract.binding_months, 0) > 0 and (v_bound_until is null or v_bound_until > v_notice.due_by))
     or (v_contract.ends_at is not null and not coalesce(v_contract.auto_renew_enabled, false)) then
    return v_result || jsonb_build_object('problem', 'terms_change_price_contract_bound');
  end if;

  if (select count(*) from public.contract_price_snapshots s where s.company_id = p_company and s.contract_id = v_contract.id
       and s.source not in ('contract_renewal_price_v1', 'contract_old_price_continued_v1', 'contract_terms_change_price_v1')) <> 1 then
    return v_result || jsonb_build_object('problem', 'terms_change_price_version_unclear');
  end if;
  -- The version that applies on the day. A continued old price can be dated the day before it takes over.
  select * into v_version from public.contract_price_snapshots s
   where s.company_id = p_company and s.contract_id = v_contract.id
     and (s.valid_from is null or case when s.source = 'contract_old_price_continued_v1' then (s.snapshot_json->>'effective_on')::date else s.valid_from end <= v_notice.due_by)
   order by case when s.source = 'contract_old_price_continued_v1' then (s.snapshot_json->>'effective_on')::date else s.valid_from end desc nulls last,
            (s.source = 'contract_old_price_continued_v1') desc
   limit 1;
  if v_version.id is null or v_version.valid_to is not null then
    return v_result || jsonb_build_object('problem', 'terms_change_price_version_unclear');
  end if;
  if v_version.source = 'contract_renewal_price_v1' and not coalesce((
       select (public.gridex_contract_renewal_price_notice_v2(d.company_id, d.contract_id, d.effective_on,
                 d.fixed_price_ore_per_kwh, d.monthly_fee_sek, d.spot_markup_ore_per_kwh)->>'notice_stated')::boolean
         from public.contract_renewal_price_decisions d where d.company_id = p_company and d.successor_snapshot_id = v_version.id), false) then
    return v_result || jsonb_build_object('problem', 'terms_change_price_renewal_unsettled');
  end if;

  v_base := case when jsonb_array_length(coalesce(v_version.base_price_components_snapshot, '[]')) > 0
                 then v_version.base_price_components_snapshot else coalesce(v_version.snapshot_json->'base_price_components_snapshot', '[]') end;
  v_components := case when jsonb_array_length(coalesce(v_version.price_components_snapshot, '[]')) > 0
                       then v_version.price_components_snapshot else coalesce(v_version.snapshot_json->'price_components_snapshot', '[]') end;
  if jsonb_typeof(v_base) <> 'array' or jsonb_typeof(v_components) <> 'array' then
    return v_result || jsonb_build_object('problem', 'terms_change_price_version_unclear');
  end if;
  -- A fixed price from the binding period does not apply after it: the price after the binding period must be settled first.
  if v_bound_until is not null and v_version.source not in ('contract_renewal_price_v1', 'contract_old_price_continued_v1', 'contract_terms_change_price_v1')
     and exists (select 1 from jsonb_array_elements(v_base) b where b->>'source_type' = 'fixed') then
    return v_result || jsonb_build_object('problem', 'terms_change_price_renewal_unsettled');
  end if;
  -- An amount can be changed when exactly one row of the price version holds it.
  select jsonb_build_object(
      'fixed_price_ore_per_kwh', (select case when count(*) = 1 then max((b->>'fixed_price_sek_per_kwh')::numeric) * 100 end
         from jsonb_array_elements(v_base) b where b->>'source_type' = 'fixed' and jsonb_typeof(b->'fixed_price_sek_per_kwh') = 'number'),
      'monthly_fee_sek', (select case when count(*) = 1 then max((c->>'amount')::numeric) end
         from jsonb_array_elements(v_components) c where gridex_billing_source.terms_change_price_part_v1(c) = 'monthly_fee_sek'),
      'spot_markup_ore_per_kwh', (select case when count(*) = 1 then max((c->>'amount')::numeric) end
         from jsonb_array_elements(v_components) c where gridex_billing_source.terms_change_price_part_v1(c) = 'spot_markup_ore_per_kwh'))
    into v_amounts;
  if jsonb_strip_nulls(v_amounts) = '{}'::jsonb then
    return v_result || jsonb_build_object('problem', 'terms_change_price_version_unclear');
  end if;
  -- The fixed share of a mix without a binding period: only on the yearly day the contract names, never in the first twelve months.
  v_rights := gridex_billing_source.signed_price_change_rights_v1(p_company, v_contract.id);
  v_started := coalesce(v_contract.actual_start_date, v_contract.actual_start_at, v_contract.confirmed_start_date);
  if (v_rights->>'fixed_price_ore_per_kwh')::boolean and not coalesce(
       (select bool_or((v_started + make_interval(years => n))::date = v_notice.due_by) from generate_series(1, 60) n), false) then
    v_rights := v_rights || '{"fixed_price_ore_per_kwh": false}';
  end if;
  v_result := v_result || jsonb_build_object('current', v_amounts, 'rights', v_rights);
  if not exists (select 1 from jsonb_each_text(v_amounts) a where a.value is not null and (v_rights->>a.key)::boolean) then
    return v_result || jsonb_build_object('problem', 'terms_change_price_right_missing');
  end if;
  return v_result || jsonb_build_object( 'version_id', v_version.id, 'base', v_base, 'components', v_components,
    -- Can a month be billed in two parts with this price? The same rule as splittableRenewalPrice in lib/billing/renewalPriceTimeline.ts,
    -- never wider: otherwise the change starts with a month.
    'splittable', v_version.pricing_model in ('fixed', 'spot', 'mixed')
      and jsonb_array_length(v_base) > 0
      and not exists (select 1 from jsonb_array_elements(v_base) b where b->>'source_type' is distinct from 'fixed'
        and not (b->>'source_type' = 'spot' and v_version.pricing_model <> 'fixed'
                 and coalesce(v_version.snapshot_json->>'interval_resolution', '') = 'monthly'))
      and not exists (select 1 from jsonb_array_elements(v_components) c
        where gridex_billing_source.terms_change_price_part_v1(c) is null
          and coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event')
          and not (c->>'unit' = 'sek_invoice' and c->'amount' = '0'::jsonb)
          and not (c->>'calculation_type' = 'per_kwh' and c->>'unit' in ('ore_per_kwh', 'sek_per_kwh'))));
end
$body$;

-- Which amount of the notice a row of the price version is; null for every other row.
create function gridex_billing_source.terms_change_price_part_v1(p_component jsonb)
returns text
language sql immutable
set search_path = pg_catalog
as $body$
  select case
    when jsonb_typeof(p_component->'amount') is distinct from 'number' or coalesce(p_component->>'status', 'active') <> 'active' then null
    when p_component->>'unit' = 'sek_month' and coalesce(p_component->>'calculation_type', 'fixed_monthly') = 'fixed_monthly'
     and (p_component->>'component_code' in ('monthly_fee', 'fixed_monthly_fee') or p_component->>'component_type' in ('monthly_fee', 'fixed_monthly_fee')) then 'monthly_fee_sek'
    when p_component->>'unit' = 'ore_per_kwh' and coalesce(p_component->>'calculation_type', 'per_kwh') in ('per_kwh', 'ore_per_kwh')
     and (p_component->>'component_code' in ('spot_markup', 'markup', 'markup_ore_per_kwh') or p_component->>'component_type' in ('spot_markup', 'markup')) then 'spot_markup_ore_per_kwh'
  end
$body$;
revoke all on function gridex_billing_source.terms_change_price_basis_v1(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function gridex_billing_source.terms_change_price_part_v1(jsonb) from public, anon, authenticated, service_role;

create function gridex_billing_source.audit_terms_change_price_v1(p_row gridex_billing_source.terms_change_prices, p_action text, p_actor uuid, p_old jsonb)
returns void
language sql
set search_path = pg_catalog, pg_temp
as $body$
  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata,
    request_id, correlation_id, resource_type, resource_id, new_status)
  values (p_row.company_id, p_actor, 'user', 'terms_change_price', p_row.id::text, p_action, p_old,
    to_jsonb(p_row) - 'applying_txid', jsonb_build_object('contract_id', p_row.contract_id, 'customer_id', p_row.customer_id, 'notice_id', p_row.notice_id),
    gen_random_uuid()::text, 'terms-change-price:' || p_row.id::text, 'terms_change_price', p_row.id::text, p_row.status)
$body$;
revoke all on function gridex_billing_source.audit_terms_change_price_v1(gridex_billing_source.terms_change_prices, text, uuid, jsonb) from public, anon, authenticated, service_role;

-- Step 1: the price the notice stated. It can be corrected until it is approved.
create function public.gridex_plan_terms_change_price_v1(
  p_company_id uuid, p_actor_user_id uuid, p_notice_id uuid, p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric, p_spot_markup_ore_per_kwh numeric)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_basis jsonb;
  v_current jsonb;
  v_before gridex_billing_source.terms_change_prices%rowtype;
  v_row gridex_billing_source.terms_change_prices%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'terms_change_price_service_role_required';
  end if;
  if not public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'pricing.write') then
    raise exception using errcode = '42501', message = 'terms_change_price_permission_required';
  end if;
  perform 1 from public.customer_legal_records r where r.company_id = p_company_id and r.id = p_notice_id for update;
  v_basis := gridex_billing_source.terms_change_price_basis_v1(p_company_id, p_notice_id);
  if v_basis is null then raise exception using errcode = 'P0002', message = 'terms_change_price_notice_not_found'; end if;
  select * into v_before from gridex_billing_source.terms_change_prices t where t.company_id = p_company_id and t.notice_id = p_notice_id for update;
  if v_before.status = 'applied' then raise exception using errcode = '55000', message = 'terms_change_price_already_applied'; end if;
  if v_basis->>'problem' is not null then raise exception using errcode = '23514', message = v_basis->>'problem'; end if;
  if coalesce(p_fixed_price_ore_per_kwh, p_monthly_fee_sek, p_spot_markup_ore_per_kwh) is null then
    raise exception using errcode = '22023', message = 'terms_change_price_amount_required';
  end if;
  if p_fixed_price_ore_per_kwh <= 0 or p_fixed_price_ore_per_kwh > 1000 or p_spot_markup_ore_per_kwh < 0 or p_spot_markup_ore_per_kwh > 1000
     or p_monthly_fee_sek < 0 or p_monthly_fee_sek > 10000 then
    raise exception using errcode = '22023', message = 'terms_change_price_amount_invalid';
  end if;
  v_current := v_basis->'current';
  if (p_fixed_price_ore_per_kwh is not null and v_current->>'fixed_price_ore_per_kwh' is null)
     or (p_monthly_fee_sek is not null and v_current->>'monthly_fee_sek' is null)
     or (p_spot_markup_ore_per_kwh is not null and v_current->>'spot_markup_ore_per_kwh' is null) then
    raise exception using errcode = '23514', message = 'terms_change_price_part_missing';
  end if;
  if (p_fixed_price_ore_per_kwh is not null and not (v_basis#>>'{rights,fixed_price_ore_per_kwh}')::boolean)
     or (p_monthly_fee_sek is not null and not (v_basis#>>'{rights,monthly_fee_sek}')::boolean)
     or (p_spot_markup_ore_per_kwh is not null and not (v_basis#>>'{rights,spot_markup_ore_per_kwh}')::boolean) then
    raise exception using errcode = '23514', message = 'terms_change_price_right_missing';
  end if;
  if coalesce(p_fixed_price_ore_per_kwh = (v_current->>'fixed_price_ore_per_kwh')::numeric, true)
     and coalesce(p_monthly_fee_sek = (v_current->>'monthly_fee_sek')::numeric, true)
     and coalesce(p_spot_markup_ore_per_kwh = (v_current->>'spot_markup_ore_per_kwh')::numeric, true) then
    raise exception using errcode = '23514', message = 'terms_change_price_unchanged';
  end if;
  insert into gridex_billing_source.terms_change_prices (company_id, contract_id, customer_id, notice_id, effective_on,
    fixed_price_ore_per_kwh, monthly_fee_sek, spot_markup_ore_per_kwh, planned_by)
  values (p_company_id, (v_basis->>'contract_id')::uuid, (v_basis->>'customer_id')::uuid, p_notice_id, (v_basis->>'effective_on')::date,
    p_fixed_price_ore_per_kwh, p_monthly_fee_sek, p_spot_markup_ore_per_kwh, p_actor_user_id)
  on conflict (notice_id) do update set fixed_price_ore_per_kwh = excluded.fixed_price_ore_per_kwh, monthly_fee_sek = excluded.monthly_fee_sek,
    spot_markup_ore_per_kwh = excluded.spot_markup_ore_per_kwh, planned_by = excluded.planned_by, planned_at = now()
  returning * into v_row;
  perform gridex_billing_source.audit_terms_change_price_v1(v_row, 'terms_change_price.planned', p_actor_user_id,
    case when v_before.id is not null then to_jsonb(v_before) - 'applying_txid' end);
  return jsonb_build_object('company_id', v_row.company_id, 'contract_id', v_row.contract_id, 'notice_id', v_row.notice_id, 'effective_on', v_row.effective_on, 'status', v_row.status);
end
$body$;

-- Step 2: a person approves on or after the day, and the new price version is written.
create function public.gridex_apply_terms_change_price_v1(p_company_id uuid, p_actor_user_id uuid, p_notice_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_today constant date := (now() at time zone 'Europe/Stockholm')::date;
  v_basis jsonb;
  v_row gridex_billing_source.terms_change_prices%rowtype;
  v_version public.contract_price_snapshots%rowtype;
  v_id constant uuid := gen_random_uuid();
  v_first date;
  v_billed_from date;
  v_lower boolean;
  v_base jsonb;
  v_components jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'terms_change_price_service_role_required';
  end if;
  if not public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'pricing.write') then
    raise exception using errcode = '42501', message = 'terms_change_price_permission_required';
  end if;
  select * into v_row from gridex_billing_source.terms_change_prices t where t.company_id = p_company_id and t.notice_id = p_notice_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'terms_change_price_amount_required'; end if;
  if v_row.status = 'applied' then
    return jsonb_build_object('company_id', v_row.company_id, 'contract_id', v_row.contract_id, 'notice_id', v_row.notice_id, 'valid_from', v_row.valid_from, 'unchanged', true);
  end if;
  -- Invoices take the same lock before they check the price versions.
  perform 1 from public.customer_contracts c where c.company_id = p_company_id and c.id = v_row.contract_id for update;
  v_basis := gridex_billing_source.terms_change_price_basis_v1(p_company_id, p_notice_id);
  if v_basis is null then raise exception using errcode = 'P0002', message = 'terms_change_price_notice_not_found'; end if;
  if v_basis->>'problem' is not null then raise exception using errcode = '23514', message = v_basis->>'problem'; end if;
  if (v_basis->>'effective_on')::date is distinct from v_row.effective_on then
    raise exception using errcode = '55000', message = 'terms_change_price_notice_not_valid';
  end if;
  if v_today < v_row.effective_on then raise exception using errcode = '55000', message = 'terms_change_price_not_due'; end if;
  if exists (select 1 from jsonb_each(jsonb_build_object('fixed_price_ore_per_kwh', v_row.fixed_price_ore_per_kwh,
               'monthly_fee_sek', v_row.monthly_fee_sek, 'spot_markup_ore_per_kwh', v_row.spot_markup_ore_per_kwh)) n
              where n.value <> 'null'::jsonb and v_basis->'current'->>n.key is null) then
    raise exception using errcode = '23514', message = 'terms_change_price_part_missing';
  end if;
  if exists (select 1 from jsonb_each(jsonb_build_object('fixed_price_ore_per_kwh', v_row.fixed_price_ore_per_kwh,
               'monthly_fee_sek', v_row.monthly_fee_sek, 'spot_markup_ore_per_kwh', v_row.spot_markup_ore_per_kwh)) n
              where n.value <> 'null'::jsonb and not (v_basis->'rights'->>n.key)::boolean) then
    raise exception using errcode = '23514', message = 'terms_change_price_right_missing';
  end if;
  v_lower := coalesce(v_row.fixed_price_ore_per_kwh < (v_basis#>>'{current,fixed_price_ore_per_kwh}')::numeric, false)
          or coalesce(v_row.monthly_fee_sek < (v_basis#>>'{current,monthly_fee_sek}')::numeric, false)
          or coalesce(v_row.spot_markup_ore_per_kwh < (v_basis#>>'{current,spot_markup_ore_per_kwh}')::numeric, false);

  -- What is already invoiced keeps the old price. A lower price the customer was promised is never postponed.
  select max(d.first_unbilled) into v_billed_from from (
    select coalesce(((u.payload->>'billing_period_end_instant')::timestamptz at time zone 'Europe/Stockholm')::date,
                    case when extract(day from u.billing_period_end) = 1 then u.billing_period_end else u.billing_period_end + 1 end) as first_unbilled
      from public.billing_underlays u
     where u.company_id = p_company_id and u.contract_id = v_row.contract_id
       and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null)
    union all
    select case when extract(day from i.period_end) = 1 and i.period_end > i.period_start then i.period_end else i.period_end + 1 end
      from public.customer_invoices i
     where i.company_id = p_company_id
       and (i.contract_id = v_row.contract_id or i.customer_contract_id = v_row.contract_id
            or i.billing_underlay_id in (select u.id from public.billing_underlays u where u.company_id = p_company_id and u.contract_id = v_row.contract_id))
       and coalesce(i.status, '') not in ('cancelled', 'void', 'voided', 'deleted', 'rejected')) d;
  v_first := greatest(v_row.effective_on, v_billed_from);
  if v_first > v_row.effective_on and v_lower then
    raise exception using errcode = '55000', message = 'terms_change_price_lower_already_invoiced';
  end if;
  if extract(day from v_first) <> 1 and not (v_basis->>'splittable')::boolean then
    if v_lower then raise exception using errcode = '55000', message = 'terms_change_price_lower_mid_month'; end if;
    v_first := (date_trunc('month', v_first) + interval '1 month')::date;
  end if;
  if exists (select 1 from public.contract_price_snapshots s where s.company_id = p_company_id and s.contract_id = v_row.contract_id
               and s.id <> (v_basis->>'version_id')::uuid
               and case when s.source = 'contract_old_price_continued_v1' then (s.snapshot_json->>'effective_on')::date else s.valid_from end > v_row.effective_on)
     or exists (select 1 from public.contract_price_snapshots s where s.company_id = p_company_id and s.contract_id = v_row.contract_id and s.valid_from >= v_first) then
    raise exception using errcode = '55000', message = 'terms_change_price_later_version_exists';
  end if;

  select * into strict v_version from public.contract_price_snapshots s where s.company_id = p_company_id and s.id = (v_basis->>'version_id')::uuid;
  select jsonb_agg(case when v_row.fixed_price_ore_per_kwh is not null and b->>'source_type' = 'fixed'
           then b || jsonb_build_object('fixed_price_sek_per_kwh', round(v_row.fixed_price_ore_per_kwh / 100, 6)) else b end order by ord)
    into v_base from jsonb_array_elements(v_basis->'base') with ordinality x(b, ord);
  select coalesce(jsonb_agg(case gridex_billing_source.terms_change_price_part_v1(c)
           when 'monthly_fee_sek' then c || jsonb_strip_nulls(jsonb_build_object('amount', v_row.monthly_fee_sek))
           when 'spot_markup_ore_per_kwh' then c || jsonb_strip_nulls(jsonb_build_object('amount', v_row.spot_markup_ore_per_kwh))
           else c end order by ord), '[]'::jsonb)
    into v_components from jsonb_array_elements(v_basis->'components') with ordinality x(c, ord);

  update gridex_billing_source.terms_change_prices set status = 'applied', approved_by = p_actor_user_id, approved_at = now(),
    valid_from = v_first, snapshot_id = v_id, applying_txid = txid_current() where id = v_row.id returning * into v_row;
  insert into public.contract_price_snapshots (id, company_id, contract_id, customer_id, price_plan_version_id, price_plan_id, price_book_id, pricing_model,
    base_price_components_snapshot, price_components_snapshot, snapshot_json, valid_from, valid_to, source, contract_number, customer_number,
    spot_weight_percent, portfolio_weight_percent, fixed_weight_percent, invoice_delivery_method, snapshot_schema_version)
  values (v_id, p_company_id, v_row.contract_id, v_row.customer_id, v_version.price_plan_version_id, v_version.price_plan_id, v_version.price_book_id, v_version.pricing_model,
    v_base, v_components,
    -- The quote, the text and the hashes of the earlier version describe the earlier price.
    (v_version.snapshot_json - array['base_price_components', 'price_components', 'quote_reference', 'quote_hash', 'public_price_text', 'snapshot_hash',
       'schema_version', 'renewal_decision_id', 'area_prices', 'optional_fee_lines'])
      || jsonb_strip_nulls(jsonb_build_object('snapshot_schema', 'gridex_contract_terms_change_price_v1', 'source', 'contract_terms_change_price_v1',
           'terms_change_price_id', v_row.id,
           -- A price after the binding period states its own complete fees (lib/pricing/frozenFeeCompleteness.ts).
           'after_binding_price', case when v_version.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1')
             or v_version.snapshot_json->'after_binding_price' = 'true'::jsonb then true end, 'notice_id', v_row.notice_id, 'effective_on', v_first, 'previous_price_snapshot_id', v_version.id,
           'fixed_price_ore_per_kwh', v_row.fixed_price_ore_per_kwh, 'monthly_fee_sek', v_row.monthly_fee_sek, 'spot_markup_ore_per_kwh', v_row.spot_markup_ore_per_kwh,
           'base_price_components_snapshot', v_base, 'price_components_snapshot', v_components)),
    v_first, null, 'contract_terms_change_price_v1', v_version.contract_number, v_version.customer_number,
    v_version.spot_weight_percent, v_version.portfolio_weight_percent, v_version.fixed_weight_percent, v_version.invoice_delivery_method, 'gridex_contract_terms_change_price_v1');
  perform gridex_billing_source.audit_terms_change_price_v1(v_row, 'terms_change_price.applied', p_actor_user_id,
    jsonb_build_object('price_snapshot_id', v_version.id, 'amounts', v_basis->'current'));
  return jsonb_build_object('company_id', v_row.company_id, 'contract_id', v_row.contract_id, 'notice_id', v_row.notice_id, 'valid_from', v_first, 'unchanged', false);
end
$body$;

-- The page: one row per registered notice, with what stops it or what remains.
create function public.gridex_list_terms_change_prices_v1(p_company_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select coalesce(jsonb_agg((b.basis - array['base', 'components', 'version_id', 'splittable']) || jsonb_build_object('company_id', p_company_id,
      'planned', case when t.id is not null then jsonb_build_object('fixed_price_ore_per_kwh', t.fixed_price_ore_per_kwh,
        'monthly_fee_sek', t.monthly_fee_sek, 'spot_markup_ore_per_kwh', t.spot_markup_ore_per_kwh) end,
      'valid_from', t.valid_from,
      'state', case when t.status = 'applied' then 'applied' when b.basis->>'problem' is not null then 'blocked' when t.id is null then 'price_missing'
        when (now() at time zone 'Europe/Stockholm')::date < n.due_by then 'waiting' else 'ready' end) order by n.due_by desc, n.id), '[]'::jsonb)
    from (select r.id, r.due_by from public.customer_legal_records r
           where r.company_id = p_company_id and r.kind = 'terms_change_notice' order by r.due_by desc nulls last, r.id limit 500) n
    cross join lateral (select gridex_billing_source.terms_change_price_basis_v1(p_company_id, n.id) as basis) b
    left join gridex_billing_source.terms_change_prices t on t.company_id = p_company_id and t.notice_id = n.id
   where b.basis is not null and auth.role() = 'service_role'
$body$;

revoke all on function public.gridex_plan_terms_change_price_v1(uuid, uuid, uuid, numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function public.gridex_apply_terms_change_price_v1(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_list_terms_change_prices_v1(uuid) from public, anon, authenticated;
grant execute on function public.gridex_plan_terms_change_price_v1(uuid, uuid, uuid, numeric, numeric, numeric) to service_role;
grant execute on function public.gridex_apply_terms_change_price_v1(uuid, uuid, uuid) to service_role;
grant execute on function public.gridex_list_terms_change_prices_v1(uuid) to service_role;

-- Only the approval writes this kind of price version. The notice guard (20261222891300) also applies.
create function public.gridex_contract_terms_change_price_origin_v1()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
begin
  if new.source = 'contract_terms_change_price_v1' and (auth.role() is distinct from 'service_role' or new.valid_to is not null or not exists (
       select 1 from gridex_billing_source.terms_change_prices t
        where t.company_id = new.company_id and t.contract_id = new.contract_id and t.customer_id = new.customer_id
          and t.snapshot_id = new.id and t.valid_from = new.valid_from and t.applying_txid = txid_current())) then
    raise exception using errcode = '42501', message = 'terms_change_price_origin_service_role_required';
  end if;
  return new;
end
$body$;
revoke all on function public.gridex_contract_terms_change_price_origin_v1() from public, anon, authenticated;
create trigger aabf_contract_terms_change_price_origin_v1
  before insert on public.contract_price_snapshots
  for each row execute function public.gridex_contract_terms_change_price_origin_v1();

-- Billing: the approved version takes over from its first day, as a renewal version does.
do $patch$
declare
  v_body text := pg_get_functiondef('gridex_billing_source.renewal_price_applies_v1(uuid,uuid,uuid,timestamptz,timestamptz)'::regprocedure);
  v_change record;
begin
  for v_change in select * from (values
    ('select s.id, s.valid_from, d.effective_on,', $n$select s.id, s.valid_from, case when s.source = 'contract_terms_change_price_v1' then s.valid_from else d.effective_on end as effective_on,$n$),
    ($o$s.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1') as renewal$o$,
     $n$s.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1', 'contract_terms_change_price_v1') as renewal$n$),
    ('coalesce(case s.source
             when ''contract_old_price_continued_v1'' then
               d.continued_snapshot_id', 'coalesce(case s.source
             when ''contract_terms_change_price_v1'' then s.valid_to is null and exists (
               select 1 from gridex_billing_source.terms_change_prices t where t.company_id = s.company_id and t.contract_id = s.contract_id
                  and t.snapshot_id = s.id and t.valid_from = s.valid_from and t.status = ''applied'')
             when ''contract_old_price_continued_v1'' then
               d.continued_snapshot_id'),
    ($o$when 'contract_old_price_continued_v1' then true$o$, $n$when 'contract_terms_change_price_v1' then true
             when 'contract_old_price_continued_v1' then true$n$)) x(old_text, new_text)
  loop
    if length(v_body) - length(replace(v_body, v_change.old_text, '')) <> length(v_change.old_text) then
      raise exception 'terms_change_price_timeline_anchor_missing' using errcode = '55000';
    end if;
    v_body := replace(v_body, v_change.old_text, v_change.new_text);
  end loop;
  execute v_body;
end
$patch$;
commit;
