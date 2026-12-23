-- The payment methods a company offers its customers.
--
-- Law: ellagen 9 kap. 29 § (from 2027 elmarknadslagen 12 kap. 30 §): an electricity supplier offers
-- several payment methods, does not disadvantage a customer for the chosen method, and any fee is at
-- most the payee's cost. No fee is stored or charged for a payment method here.
--
-- * company_payment_method_settings: one ordered list per company, chosen by the company.
-- * gridex_save_company_payment_methods_v1: the only writer (service_role). The actor must have the
--   company settings right (tenants.invite or users.write) in the company, checked in the database.
--   Optimistic lock on version. An active company keeps at least two methods. One audit row per change.
-- * companies.contract_payment_method (the text the contract and the summary print) is derived from
--   the list by the writer. A free text saved earlier stays until the company saves its list, so no
--   contract loses its text by this migration; the free text can no longer be edited.
-- * A company cannot go from onboarding to active with fewer than two methods.
-- The payment method is not the invoice delivery method (e-mail, paper, e-invoice).
-- Forward only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.gridex_payment_methods_valid_v1(p_methods text[])
returns boolean language sql immutable
set search_path = pg_catalog, pg_temp as $$
  select p_methods is not null
    and p_methods <@ array['bankgiro_ocr', 'direct_debit', 'e_invoice_bank', 'swish', 'card']::text[]
    and array_position(p_methods, null) is null
    and cardinality(p_methods) = (select count(distinct m) from unnest(p_methods) m)
$$;

-- The Swedish text the contract prints. The same words as lib/billing/paymentMethods/catalog.ts.
create function public.gridex_payment_methods_contract_text_v1(p_methods text[])
returns text language plpgsql immutable
set search_path = pg_catalog, pg_temp as $$
declare
  v_parts text[];
  v_count integer;
  v_text text;
begin
  select array_agg(case m
      when 'bankgiro_ocr' then 'faktura via bankgiro med OCR-nummer'
      when 'direct_debit' then 'autogiro (efter kundens medgivande)'
      when 'e_invoice_bank' then 'e-faktura i internetbanken'
      when 'swish' then 'Swish'
      when 'card' then 'kort' end order by position)
    into v_parts from unnest(p_methods) with ordinality listed(m, position);
  v_count := coalesce(cardinality(v_parts), 0);
  if v_count = 0 then return null; end if;
  v_text := case when v_count = 1 then v_parts[1]
    else array_to_string(v_parts[1:v_count - 1], ', ') || ' eller ' || v_parts[v_count] end;
  return upper(left(v_text, 1)) || substr(v_text, 2);
end $$;

create table public.company_payment_method_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  methods text[] not null default '{}',
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint company_payment_method_settings_methods_check check (public.gridex_payment_methods_valid_v1(methods))
);
comment on table public.company_payment_method_settings is
  'The payment methods a company offers its customers, in the order they are shown (ellagen 9 kap. 29 §). Not the invoice delivery method.';
alter table public.company_payment_method_settings enable row level security;
alter table public.company_payment_method_settings force row level security;
create policy company_payment_method_settings_company_read on public.company_payment_method_settings
  for select to authenticated using (public.gridex_can_read_company(company_id));
create policy company_payment_method_settings_company_guard on public.company_payment_method_settings
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (false);
create policy company_payment_method_settings_service_read on public.company_payment_method_settings
  for select to service_role using (true);
revoke all on public.company_payment_method_settings from public, anon, authenticated, service_role;
grant select on public.company_payment_method_settings to authenticated, service_role;

insert into public.platform_table_classification(table_name, kind, rationale, null_company_meaning, classified_by)
values ('company_payment_method_settings', 'tenant', 'The payment methods one company offers its customers', null, '20261231940000')
on conflict (table_name) do nothing;

create function public.gridex_save_company_payment_methods_v1(
  p_company_id uuid, p_actor_user_id uuid, p_methods text[], p_expected_version integer)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_company public.companies%rowtype;
  v_old public.company_payment_method_settings%rowtype;
  v_version integer;
  v_text text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'company_payment_methods_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'company_payment_methods_input_invalid';
  end if;
  if not (coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'tenants.invite'), false)
    or coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'users.write'), false)) then
    raise exception using errcode = '42501', message = 'company_payment_methods_not_authorized';
  end if;
  select * into v_company from public.companies where id = p_company_id for update;
  if not found or v_company.status not in ('active', 'onboarding') then
    raise exception using errcode = '55000', message = 'company_payment_methods_company_not_operational';
  end if;
  if not public.gridex_payment_methods_valid_v1(p_methods) then
    raise exception using errcode = '22023', message = 'company_payment_methods_invalid';
  end if;
  select * into v_old from public.company_payment_method_settings where company_id = p_company_id for update;
  if coalesce(v_old.version, 0) <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'company_payment_methods_version_conflict';
  end if;
  if v_company.status = 'active' and cardinality(p_methods) < 2 then
    raise exception using errcode = '23514', message = 'company_payment_methods_two_required';
  end if;
  v_text := public.gridex_payment_methods_contract_text_v1(p_methods);
  if v_old.company_id is not null and v_old.methods = p_methods
    and v_company.contract_payment_method is not distinct from v_text then
    return jsonb_build_object('company_id', p_company_id, 'methods', to_jsonb(v_old.methods), 'version', v_old.version,
      'contract_text', v_text, 'unchanged', true);
  end if;

  insert into public.company_payment_method_settings(company_id, methods, updated_by)
    values (p_company_id, p_methods, p_actor_user_id)
    on conflict (company_id) do update set methods = excluded.methods, updated_by = excluded.updated_by,
      version = company_payment_method_settings.version + 1, updated_at = now()
    returning version into v_version;
  update public.companies set contract_payment_method = v_text where id = p_company_id;

  insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company', p_company_id::text, 'company.payment_methods_updated',
    jsonb_build_object('methods', to_jsonb(coalesce(v_old.methods, '{}')), 'version', coalesce(v_old.version, 0),
      'contract_payment_method', v_company.contract_payment_method),
    jsonb_build_object('methods', to_jsonb(p_methods), 'version', v_version, 'contract_payment_method', v_text),
    jsonb_build_object('source', 'company_payment_methods'),
    gen_random_uuid()::text, 'company-payment-methods:' || p_company_id::text, 'company', p_company_id::text);
  return jsonb_build_object('company_id', p_company_id, 'methods', to_jsonb(p_methods), 'version', v_version,
    'contract_text', v_text, 'unchanged', false);
end $$;
revoke all on function public.gridex_save_company_payment_methods_v1(uuid, uuid, text[], integer) from public, anon, authenticated;
grant execute on function public.gridex_save_company_payment_methods_v1(uuid, uuid, text[], integer) to service_role;

-- Going live needs at least two methods. The message is shown to the person who activates the company.
create function public.gridex_company_activation_payment_methods_v1()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
begin
  if coalesce((select cardinality(s.methods) from public.company_payment_method_settings s where s.company_id = new.id), 0) < 2 then
    raise exception using errcode = '23514',
      message = 'Bolaget kan inte tas i drift: välj minst två betalsätt under Bolagsinställningar, Betalsätt. Ellagen 9 kap. 29 § kräver att en elleverantör erbjuder kunden flera betalningssätt.',
      detail = 'company_payment_methods_two_required';
  end if;
  return new;
end $$;
revoke all on function public.gridex_company_activation_payment_methods_v1() from public, anon, authenticated;
create trigger companies_activation_payment_methods
  before update of status on public.companies
  for each row when (old.status = 'onboarding' and new.status = 'active')
  execute function public.gridex_company_activation_payment_methods_v1();

-- The contract settings writer (20261231750000) no longer accepts a payment text: the text is derived
-- from the list above. The signature is kept; p_payment_method is ignored and the current text is kept.
create or replace function public.gridex_update_company_contract_document_settings_v1(
  p_company_id uuid, p_actor_user_id uuid, p_withdrawal_info_url text, p_district_court text, p_payment_method text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  -- A null, empty or blank value clears the setting.
  v_url text := case when p_withdrawal_info_url is null or p_withdrawal_info_url !~ '[^[:space:]]' then null else p_withdrawal_info_url end;
  v_court text := case when p_district_court is null or p_district_court !~ '[^[:space:]]' then null else p_district_court end;
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
begin
  perform public.gridex_contract_document_template_require_owner_v1(p_company_id, p_actor_user_id);

  if v_url is not null and not (
    char_length(v_url) between 12 and 500
    and v_url ~ '^https://[^[:space:][:cntrl:]/?#]+\.[^[:space:][:cntrl:]/?#.]+([/?#][^[:space:][:cntrl:]]*)?$') then
    raise exception using errcode = '22023', message = 'company_contract_document_settings_withdrawal_url_invalid';
  end if;
  if v_court is not null and not (
    char_length(v_court) between 12 and 120
    and v_court = btrim(v_court)
    and v_court !~ '[[:cntrl:]]'
    and v_court ~ '^[^[:space:]].* tingsrätt$') then
    raise exception using errcode = '22023', message = 'company_contract_document_settings_district_court_invalid';
  end if;

  select jsonb_build_object('contract_withdrawal_info_url', c.contract_withdrawal_info_url,
      'contract_district_court', c.contract_district_court, 'contract_payment_method', c.contract_payment_method)
    into v_old
    from public.companies c where c.id = p_company_id for update;
  if v_old is null then
    raise exception using errcode = 'P0002', message = 'company_contract_document_settings_company_not_found';
  end if;
  v_new := jsonb_build_object('contract_withdrawal_info_url', v_url, 'contract_district_court', v_court,
    'contract_payment_method', v_old -> 'contract_payment_method');
  select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
    from jsonb_each(v_new) n where n.value is distinct from v_old -> n.key;

  if cardinality(v_changed) > 0 then
    update public.companies
      set contract_withdrawal_info_url = v_url, contract_district_court = v_court
      where id = p_company_id;
    insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
    values (p_company_id, p_actor_user_id, 'user', 'company', p_company_id::text, 'company.contract_document_settings_updated',
      v_old, v_new, jsonb_build_object('source', 'contract_document_settings', 'changed_fields', to_jsonb(v_changed)),
      gen_random_uuid()::text, 'company-contract-document-settings:' || p_company_id::text, 'company', p_company_id::text);
  end if;

  return v_new || jsonb_build_object('company_id', p_company_id, 'unchanged', cardinality(v_changed) = 0,
    'changed_fields', to_jsonb(v_changed));
end $$;
revoke all on function public.gridex_update_company_contract_document_settings_v1(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.gridex_update_company_contract_document_settings_v1(uuid, uuid, text, text, text)
  to service_role;

commit;
