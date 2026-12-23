-- N37 / F9 for contracts from the website and the partner API: how the contract was sold.
--
-- 20261231930000 registers the sales channel of contracts staff send or upload. The same law (lag
-- 2005:59, 2 kap. 2, 2 a, 3 a and 5 §§) applies when a partner sold the contract, by phone or at the
-- customer's home. This migration:
--   * lets an active API client of the company register the channel; created_by stays null and
--     created_by_api_client_id names the client (exactly one of them is set). order_source keeps what
--     the caller stated (web, a call from the customer, ...), which the four legal channels group;
--   * adds the method api_agreement: the customer accepted the contract on the website or at the
--     partner. The evidence constraints of 20261231930000 apply unchanged to it: a call on the
--     company's initiative needs the written offer after the call and an acceptance after the offer,
--     a sale outside business premises needs paper or the consumer's agreement to a digital form;
--   * requires the registration before a signing link is sent without a staff member;
--   * creates a partner contract and its registration in one transaction, so a refused registration
--     leaves no contract.
-- Existing rows, contracts and links are not changed. Staff registration is unchanged.
-- Forward only. gridex_contract_sales_channel_guard_v1 gets one new branch, at its exact place; the
-- migration stops if the place is not found.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.customer_contract_sales_channels
  alter column created_by drop not null,
  add column created_by_api_client_id uuid,
  add column order_source text,
  drop constraint customer_contract_sales_channels_method_check,
  add constraint customer_contract_sales_channels_method_check
    check (method in ('signing_link', 'uploaded_agreement', 'recorded_afterwards', 'api_agreement')),
  add constraint contract_sales_channels_one_creator check (num_nonnulls(created_by, created_by_api_client_id) = 1),
  add constraint contract_sales_channels_api_method check (method <> 'api_agreement' or created_by_api_client_id is not null),
  -- What the caller stated and the legal channel it belongs to.
  add constraint contract_sales_channels_order_source check (
    (created_by_api_client_id is null and order_source is null)
    or (created_by_api_client_id is not null and coalesce(case order_source
      when 'web' then sales_channel = 'distance_customer_initiative'
      when 'telephone_customer_initiative' then sales_channel = 'distance_customer_initiative'
      when 'telephone_company_initiative' then sales_channel = 'telephone_company_initiative'
      when 'off_premises' then sales_channel = 'off_premises'
      when 'business_premises' then sales_channel = 'company_premises' end, false)));
comment on column public.customer_contract_sales_channels.created_by_api_client_id is
  'The API client that stated the channel (website or partner); null when staff did (20261231991000).';
comment on column public.customer_contract_sales_channels.order_source is
  'What the API client stated: web, telephone_customer_initiative, telephone_company_initiative, off_premises or business_premises (20261231991000).';

create function public.gridex_register_api_contract_sales_channel_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_api_client_id uuid, p_method text, p_registration jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_contract public.customer_contracts%rowtype;
  v_latest public.customer_contract_sales_channels%rowtype;
  v_row public.customer_contract_sales_channels%rowtype;
  v_signed boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'sales_channel_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_contract_id is null
     or (p_method in ('signing_link', 'api_agreement')) is not true
     or jsonb_typeof(p_registration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'sales_channel_input_invalid';
  end if;
  if not exists (select 1 from public.integration_api_clients c
      where c.id = p_api_client_id and c.company_id = p_company_id and c.status = 'active') then
    raise exception using errcode = '42501', message = 'sales_channel_api_client_not_active';
  end if;
  -- Only contracts that came from the website or the partner API; staff register the others.
  select * into v_contract from public.customer_contracts
    where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id
      and agreement_channel in ('external_website', 'api') for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'sales_channel_contract_not_found';
  end if;
  select public.gridex_sales_channel_customer_kind_v1(c.customer_type, c.org_number) into v_row.customer_kind
    from public.customers c where c.id = p_customer_id and c.company_id = p_company_id;
  if v_row.customer_kind is null then
    raise exception using errcode = 'P0002', message = 'sales_channel_contract_not_found';
  end if;

  v_row.order_source := p_registration->>'order_source';
  v_row.sales_channel := case v_row.order_source
    when 'web' then 'distance_customer_initiative'
    when 'telephone_customer_initiative' then 'distance_customer_initiative'
    when 'telephone_company_initiative' then 'telephone_company_initiative'
    when 'off_premises' then 'off_premises'
    when 'business_premises' then 'company_premises' end;
  -- Never assumed: without the caller's own statement nothing is registered.
  if v_row.sales_channel is null then
    raise exception using errcode = '22023', message = 'sales_channel_required';
  end if;
  begin
    if v_row.sales_channel = 'telephone_company_initiative' then
      v_row.call_at := (p_registration->>'call_at')::timestamptz;
      if p_method = 'api_agreement' then
        v_row.offer_sent_at := (p_registration->>'offer_sent_at')::timestamptz;
        v_row.offer_sent_method := p_registration->>'offer_sent_method';
        v_row.invalidity_notice_confirmed := (p_registration->>'invalidity_notice_confirmed')::boolean;
      end if;
    end if;
    if p_method = 'api_agreement' then
      if v_row.sales_channel = 'off_premises' then v_row.information_form := p_registration->>'information_form'; end if;
      v_row.withdrawal_information_confirmed := (p_registration->>'withdrawal_information_confirmed')::boolean;
      v_row.customer_signed_at := (p_registration->>'customer_signed_at')::timestamptz;
      v_row.customer_signed_on := (v_row.customer_signed_at at time zone 'Europe/Stockholm')::date;
    end if;
  exception when others then
    raise exception using errcode = '22023', message = 'sales_channel_input_invalid';
  end;
  v_row.invalidity_notice_confirmed := coalesce(v_row.invalidity_notice_confirmed, false);
  v_row.withdrawal_information_confirmed := coalesce(v_row.withdrawal_information_confirmed, false);
  if p_method = 'api_agreement' and v_row.customer_signed_at is null then
    raise exception using errcode = '22023', message = 'sales_channel_signed_day_required';
  end if;
  if v_row.call_at > clock_timestamp() or v_row.offer_sent_at > clock_timestamp()
     or v_row.customer_signed_at > clock_timestamp() + interval '5 minutes' then
    raise exception using errcode = '23514', message = 'sales_channel_time_in_future';
  end if;

  select * into v_latest from public.customer_contract_sales_channels
    where company_id = p_company_id and customer_contract_id = p_contract_id order by seq desc limit 1;
  if v_latest.id is not null
     and (v_latest.method, v_latest.order_source, v_latest.sales_channel, v_latest.customer_kind, v_latest.call_at, v_latest.offer_sent_at,
          v_latest.offer_sent_method, v_latest.invalidity_notice_confirmed, v_latest.information_form,
          v_latest.withdrawal_information_confirmed, v_latest.customer_signed_at)
       is not distinct from (p_method, v_row.order_source, v_row.sales_channel, v_row.customer_kind, v_row.call_at, v_row.offer_sent_at,
          v_row.offer_sent_method, v_row.invalidity_notice_confirmed, v_row.information_form,
          v_row.withdrawal_information_confirmed, v_row.customer_signed_at) then
    return jsonb_build_object('id', v_latest.id, 'created', false, 'customer_kind', v_row.customer_kind);
  end if;
  v_signed := v_contract.signed_at is not null or v_contract.status not in ('draft', 'pending_signature', 'signature_failed');
  if v_signed then
    -- A repeated website application after the signature: the first registration stands.
    if v_latest.method = 'api_agreement' and v_latest.order_source = 'web' and v_row.order_source = 'web' and p_method = 'api_agreement' then
      return jsonb_build_object('id', v_latest.id, 'created', false, 'customer_kind', v_latest.customer_kind);
    end if;
    if v_latest.id is not null then
      raise exception using errcode = '55000', message = 'sales_channel_locked';
    end if;
    -- A partner contract is created signed; the statement must be about that signature.
    if p_method <> 'api_agreement' then
      raise exception using errcode = '55000', message = 'sales_channel_contract_signed';
    end if;
    if date_trunc('milliseconds', v_contract.signed_at) is distinct from date_trunc('milliseconds', v_row.customer_signed_at) then
      raise exception using errcode = '23514', message = 'sales_channel_signed_day_mismatch';
    end if;
  end if;

  begin
    insert into public.customer_contract_sales_channels(company_id, customer_contract_id, method, sales_channel, order_source, customer_kind,
      call_at, offer_sent_at, offer_sent_method, invalidity_notice_confirmed, information_form, withdrawal_information_confirmed,
      customer_signed_on, customer_signed_at, created_by_api_client_id)
    values (p_company_id, p_contract_id, p_method, v_row.sales_channel, v_row.order_source, v_row.customer_kind, v_row.call_at, v_row.offer_sent_at,
      v_row.offer_sent_method, v_row.invalidity_notice_confirmed, v_row.information_form, v_row.withdrawal_information_confirmed,
      v_row.customer_signed_on, v_row.customer_signed_at, p_api_client_id)
    returning * into v_row;
  exception when check_violation then
    -- The caller checks each rule and explains it; the constraints are the last stop.
    raise exception using errcode = '23514', message = 'sales_channel_evidence_incomplete';
  end;

  insert into public.audit_logs(company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, old_values, new_values,
    metadata, request_id, correlation_id, resource_type, resource_id)
  values (p_company_id, null, 'system', 'api_client:' || p_api_client_id::text, 'customer_contract', p_contract_id::text,
    'customer_contract.sales_channel_registered',
    case when v_latest.id is null then null else to_jsonb(v_latest) end, to_jsonb(v_row),
    jsonb_build_object('customer_id', p_customer_id, 'registration_id', v_row.id, 'method', p_method, 'api_client_id', p_api_client_id),
    gen_random_uuid()::text, 'contract-sales-channel:' || p_contract_id::text, 'customer_contract', p_contract_id::text);
  return jsonb_build_object('id', v_row.id, 'created', true, 'customer_kind', v_row.customer_kind);
end $$;
comment on function public.gridex_register_api_contract_sales_channel_v1(uuid, uuid, uuid, uuid, text, jsonb) is
  'N37: how a website or partner contract was sold, stated by an active API client of the company (20261231991000).';
revoke all on function public.gridex_register_api_contract_sales_channel_v1(uuid, uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_register_api_contract_sales_channel_v1(uuid, uuid, uuid, uuid, text, jsonb) to service_role;

-- The contract takes effect only with the acceptance the registration is about.
do $patch$
declare
  v_oid oid := to_regprocedure('public.gridex_contract_sales_channel_guard_v1()');
  v_definition text;
  v_anchor constant text := '  if v_reg.method = ''uploaded_agreement'' then';
begin
  if v_oid is null then
    raise exception using errcode = '55000', message = 'sales_channel_guard_missing';
  end if;
  v_definition := pg_get_functiondef(v_oid);
  if (length(v_definition) - length(replace(v_definition, v_anchor, ''))) <> length(v_anchor) then
    raise exception using errcode = '55000', message = 'sales_channel_guard_place_not_found';
  end if;
  execute replace(v_definition, v_anchor, $branch$  if v_reg.method = 'api_agreement' then
    if v_imported or date_trunc('milliseconds', new.signed_at) is distinct from date_trunc('milliseconds', v_reg.customer_signed_at) then
      raise exception using errcode = '23514', message = 'sales_channel_signed_day_mismatch';
    end if;
    return null;
  end if;
$branch$ || v_anchor);
end $patch$;

-- A link sent without a staff member needs the registration first, as a staff link does.
create trigger customer_contract_signature_requests_api_sales_channel_tg
  before insert on public.customer_contract_signature_requests
  for each row when (new.channel in ('website', 'partner_api') and new.created_by is null)
  execute function public.gridex_signature_request_sales_channel_guard_v1();

-- Creates the partner contract with the function its content needs, and registers how it was sold.
create function public.gridex_create_partner_contract_with_sales_channel_v1(
  p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb, p_poa_facility_lookup boolean, p_price_consent jsonb,
  p_sales_method text, p_sales_registration jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_result jsonb;
  v_contract_id uuid;
  v_customer_id uuid;
begin
  if p_company_id is null or p_api_client_id is null then
    raise exception using errcode = '22023', message = 'partner_api_company_required';
  end if;
  if p_price_consent is not null then
    v_result := public.gridex_create_partner_contract_with_price_consent_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity,
      p_poa_facility_lookup, p_price_consent);
  elsif coalesce(p_poa_facility_lookup, false) then
    v_result := public.gridex_create_partner_contract_with_poa_scope_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity);
  elsif p_poa_validity is not null then
    v_result := public.gridex_create_partner_contract_with_poa_validity_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity);
  else
    v_result := public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload);
  end if;
  select c.id, c.customer_id into v_contract_id, v_customer_id from public.customer_contracts c
    where c.company_id = p_company_id and c.customer_contract_reference = v_result->>'contract_reference';
  perform public.gridex_register_api_contract_sales_channel_v1(p_company_id, v_customer_id, v_contract_id, p_api_client_id,
    p_sales_method, p_sales_registration);
  return v_result;
end $$;
comment on function public.gridex_create_partner_contract_with_sales_channel_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb, text, jsonb) is
  'Partner contract and the statement of how it was sold, in one transaction (20261231991000).';
revoke all on function public.gridex_create_partner_contract_with_sales_channel_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_create_partner_contract_with_sales_channel_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb, text, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
