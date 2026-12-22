-- FK-07 / N18: the facts an electricity supplier must give on or with the invoice that only the company knows.
--
-- company_energy_mixes: the mix of energy sources, carbon dioxide and spent nuclear fuel per company and year
-- (förordning 2023:242 16 §, from 2027 förordning 2026:1522 19 §; EIFS 2025:4 2 kap.).
-- company_invoice_information: other services, compensation terms, and the average electricity user the
-- comparison on the invoice refers to (förordning 2023:242 9-10 §§).
--
-- Nothing is seeded: a company without values stays without values, and the application reports what is missing.
-- Both tables are written only by the two SECURITY DEFINER commands below, which check the actor's permission
-- billing.settings.manage in exactly this company, validate, version and write one audit row in the same
-- transaction. RLS is on without any policy, and anon/authenticated have no grants.
begin;
set local lock_timeout = '3s';

create table public.company_energy_mixes (
  company_id uuid not null references public.companies(id) on delete restrict,
  energy_year integer not null,
  revision integer not null default 1,
  no_sales boolean not null default false,
  renewable_percent numeric(5,2),
  nuclear_percent numeric(5,2),
  fossil_percent numeric(5,2),
  co2_g_per_kwh numeric(10,3),
  nuclear_waste_g_per_kwh numeric(10,3),
  -- EIFS 2025:4 2 kap. 2 § second paragraph: how much of the sold electricity rests on cancelled guarantees of origin.
  guarantees_of_origin_percent numeric(5,2),
  -- Owner decision 2026-12-22: the company chooses per year whether it reports its own guarantees of origin (EIFS 2025:4
  -- 2 kap. 3 and 4 §§) or the residual mix published by Energimarknadsinspektionen (5 §).
  disclosure_basis text,
  source text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  primary key (company_id, energy_year),
  constraint company_energy_mixes_year_check check (energy_year between 2020 and 2100),
  constraint company_energy_mixes_source_check check (length(btrim(source)) between 3 and 500),
  constraint company_energy_mixes_values_check check (
    (no_sales and renewable_percent is null and nuclear_percent is null and fossil_percent is null
      and co2_g_per_kwh is null and nuclear_waste_g_per_kwh is null and guarantees_of_origin_percent is null and disclosure_basis is null)
    or (not no_sales
      and coalesce(renewable_percent between 0 and 100, false)
      and coalesce(nuclear_percent between 0 and 100, false)
      and coalesce(fossil_percent between 0 and 100, false)
      and coalesce(abs(renewable_percent + nuclear_percent + fossil_percent - 100) <= 0.1, false)
      and coalesce(co2_g_per_kwh between 0 and 2000, false)
      and coalesce(nuclear_waste_g_per_kwh between 0 and 100, false)
      and coalesce(guarantees_of_origin_percent between 0 and 100, false)
      and coalesce(disclosure_basis = 'residual_mix' and guarantees_of_origin_percent = 0
        or disclosure_basis = 'guarantees_of_origin' and guarantees_of_origin_percent > 0, false)))
);

create table public.company_invoice_information (
  company_id uuid primary key references public.companies(id) on delete restrict,
  revision integer not null default 1,
  other_services text,
  compensation_terms text,
  average_consumer_kwh integer,
  average_business_kwh integer,
  average_user_basis text,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  constraint company_invoice_information_text_check check (
    length(coalesce(other_services, '')) <= 4000 and length(coalesce(compensation_terms, '')) <= 4000
    and length(coalesce(average_user_basis, '')) <= 300),
  constraint company_invoice_information_average_check check (
    (average_consumer_kwh is null or average_consumer_kwh between 1 and 10000000)
    and (average_business_kwh is null or average_business_kwh between 1 and 10000000)
    and ((average_consumer_kwh is null and average_business_kwh is null) or nullif(btrim(average_user_basis), '') is not null))
);

alter table public.company_energy_mixes enable row level security;
alter table public.company_invoice_information enable row level security;
revoke all on public.company_energy_mixes, public.company_invoice_information from public, anon, authenticated, service_role;
grant select on public.company_energy_mixes, public.company_invoice_information to service_role;

create function public.gridex_save_company_energy_mix_v1(
  p_company_id uuid, p_actor_user_id uuid, p_energy_year integer, p_expected_revision integer, p_values jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  current_row public.company_energy_mixes%rowtype;
  next_row public.company_energy_mixes%rowtype;
  before_values jsonb;
  key text;
begin
  if p_company_id is null or p_actor_user_id is null then
    raise exception 'invoice_information_actor_required' using errcode = '22023';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') is not true then
    raise exception 'invoice_information_permission_denied' using errcode = '42501';
  end if;
  perform 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding') for update;
  if not found then
    raise exception 'invoice_information_company_not_operational' using errcode = '55000';
  end if;
  -- A year can be reported only after it has ended.
  if p_energy_year is null or p_energy_year < 2020
     or p_energy_year >= extract(year from (now() at time zone 'Europe/Stockholm'))::integer
     or p_expected_revision is null or p_expected_revision < 0
     or jsonb_typeof(p_values) is distinct from 'object'
     or exists (select from jsonb_object_keys(p_values) k where k not in ('no_sales', 'renewable_percent',
       'nuclear_percent', 'fossil_percent', 'co2_g_per_kwh', 'nuclear_waste_g_per_kwh',
       'guarantees_of_origin_percent', 'disclosure_basis', 'source'))
     or coalesce(jsonb_typeof(p_values -> 'disclosure_basis'), 'null') not in ('string', 'null')
     or jsonb_typeof(p_values -> 'no_sales') is distinct from 'boolean'
     or jsonb_typeof(p_values -> 'source') is distinct from 'string' then
    raise exception 'invoice_information_invalid' using errcode = '22023';
  end if;
  foreach key in array array['renewable_percent', 'nuclear_percent', 'fossil_percent', 'co2_g_per_kwh', 'nuclear_waste_g_per_kwh',
                           'guarantees_of_origin_percent'] loop
    if coalesce(jsonb_typeof(p_values -> key), 'null') not in ('number', 'null') then
      raise exception 'invoice_information_invalid' using errcode = '22023';
    end if;
  end loop;

  select * into current_row from public.company_energy_mixes m
   where m.company_id = p_company_id and m.energy_year = p_energy_year for update;
  if coalesce(current_row.revision, 0) <> p_expected_revision then
    raise exception 'invoice_information_revision_conflict' using errcode = '40001';
  end if;
  next_row.company_id := p_company_id;
  next_row.energy_year := p_energy_year;
  next_row.revision := coalesce(current_row.revision, 0) + 1;
  next_row.no_sales := (p_values ->> 'no_sales')::boolean;
  next_row.renewable_percent := (p_values ->> 'renewable_percent')::numeric;
  next_row.nuclear_percent := (p_values ->> 'nuclear_percent')::numeric;
  next_row.fossil_percent := (p_values ->> 'fossil_percent')::numeric;
  next_row.co2_g_per_kwh := (p_values ->> 'co2_g_per_kwh')::numeric;
  next_row.nuclear_waste_g_per_kwh := (p_values ->> 'nuclear_waste_g_per_kwh')::numeric;
  next_row.guarantees_of_origin_percent := (p_values ->> 'guarantees_of_origin_percent')::numeric;
  next_row.disclosure_basis := p_values ->> 'disclosure_basis';
  next_row.source := btrim(p_values ->> 'source');
  next_row.updated_at := clock_timestamp();
  next_row.updated_by := p_actor_user_id;
  before_values := case when current_row.company_id is null then null
    else to_jsonb(current_row) - array['updated_at', 'updated_by'] end;
  if before_values is not null
     and before_values - 'revision' = to_jsonb(next_row) - array['revision', 'updated_at', 'updated_by'] then
    return jsonb_build_object('revision', current_row.revision, 'changed', false);
  end if;
  begin
    insert into public.company_energy_mixes values (next_row.*)
    on conflict (company_id, energy_year) do update set
      revision = excluded.revision, no_sales = excluded.no_sales, renewable_percent = excluded.renewable_percent,
      nuclear_percent = excluded.nuclear_percent, fossil_percent = excluded.fossil_percent,
      co2_g_per_kwh = excluded.co2_g_per_kwh, nuclear_waste_g_per_kwh = excluded.nuclear_waste_g_per_kwh,
      guarantees_of_origin_percent = excluded.guarantees_of_origin_percent,
      disclosure_basis = excluded.disclosure_basis,
      source = excluded.source, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    returning * into next_row;
  exception when check_violation or numeric_value_out_of_range then
    raise exception 'invoice_information_invalid' using errcode = '22023';
  end;
  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company_energy_mix', p_company_id::text || ':' || p_energy_year::text,
          'company_energy_mix_saved', before_values, to_jsonb(next_row) - array['updated_at', 'updated_by'],
          jsonb_build_object('source', 'ops_invoice_information'), 'company', p_company_id::text);
  return jsonb_build_object('revision', next_row.revision, 'changed', true);
end $$;

create function public.gridex_save_company_invoice_information_v1(
  p_company_id uuid, p_actor_user_id uuid, p_expected_revision integer, p_values jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  current_row public.company_invoice_information%rowtype;
  next_row public.company_invoice_information%rowtype;
  before_values jsonb;
begin
  if p_company_id is null or p_actor_user_id is null then
    raise exception 'invoice_information_actor_required' using errcode = '22023';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') is not true then
    raise exception 'invoice_information_permission_denied' using errcode = '42501';
  end if;
  perform 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding') for update;
  if not found then
    raise exception 'invoice_information_company_not_operational' using errcode = '55000';
  end if;
  if p_expected_revision is null or p_expected_revision < 0
     or jsonb_typeof(p_values) is distinct from 'object'
     or exists (select from jsonb_each(p_values) e where e.key not in ('other_services', 'compensation_terms',
          'average_consumer_kwh', 'average_business_kwh', 'average_user_basis')
        or (e.key in ('average_consumer_kwh', 'average_business_kwh')
            and jsonb_typeof(e.value) <> 'null' and (jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}') !~ '^[0-9]{1,8}$'))
        or (e.key in ('other_services', 'compensation_terms', 'average_user_basis')
            and jsonb_typeof(e.value) not in ('string', 'null'))) then
    raise exception 'invoice_information_invalid' using errcode = '22023';
  end if;
  select * into current_row from public.company_invoice_information i where i.company_id = p_company_id for update;
  if coalesce(current_row.revision, 0) <> p_expected_revision then
    raise exception 'invoice_information_revision_conflict' using errcode = '40001';
  end if;
  next_row.company_id := p_company_id;
  next_row.revision := coalesce(current_row.revision, 0) + 1;
  next_row.other_services := nullif(btrim(p_values ->> 'other_services'), '');
  next_row.compensation_terms := nullif(btrim(p_values ->> 'compensation_terms'), '');
  next_row.average_consumer_kwh := (p_values ->> 'average_consumer_kwh')::integer;
  next_row.average_business_kwh := (p_values ->> 'average_business_kwh')::integer;
  next_row.average_user_basis := nullif(btrim(p_values ->> 'average_user_basis'), '');
  next_row.updated_at := clock_timestamp();
  next_row.updated_by := p_actor_user_id;
  before_values := case when current_row.company_id is null then null
    else to_jsonb(current_row) - array['updated_at', 'updated_by'] end;
  if before_values is not null
     and before_values - 'revision' = to_jsonb(next_row) - array['revision', 'updated_at', 'updated_by'] then
    return jsonb_build_object('revision', current_row.revision, 'changed', false);
  end if;
  begin
    insert into public.company_invoice_information values (next_row.*)
    on conflict (company_id) do update set
      revision = excluded.revision, other_services = excluded.other_services,
      compensation_terms = excluded.compensation_terms, average_consumer_kwh = excluded.average_consumer_kwh,
      average_business_kwh = excluded.average_business_kwh, average_user_basis = excluded.average_user_basis,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  exception when check_violation then
    raise exception 'invoice_information_invalid' using errcode = '22023';
  end;
  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action,
                                 old_values, new_values, metadata, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company_invoice_information', p_company_id::text,
          'company_invoice_information_saved', before_values, to_jsonb(next_row) - array['updated_at', 'updated_by'],
          jsonb_build_object('source', 'ops_invoice_information'), 'company', p_company_id::text);
  return jsonb_build_object('revision', next_row.revision, 'changed', true);
end $$;

revoke all on function public.gridex_save_company_energy_mix_v1(uuid, uuid, integer, integer, jsonb) from public, anon, authenticated;
revoke all on function public.gridex_save_company_invoice_information_v1(uuid, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_save_company_energy_mix_v1(uuid, uuid, integer, integer, jsonb) to service_role;
grant execute on function public.gridex_save_company_invoice_information_v1(uuid, uuid, integer, jsonb) to service_role;

commit;
