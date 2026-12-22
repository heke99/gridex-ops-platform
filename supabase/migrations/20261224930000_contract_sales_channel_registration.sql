-- N37 / F9: how a contract was sold, and the proof the law asks for.
--
-- Lag (2005:59) om distansavtal och avtal utanför affärslokaler, 2 kap.:
--   3 a §  A call on the company's initiative: the company confirms its offer in writing and the
--          consumer accepts it in writing after the call. Otherwise the contract is void and the
--          consumer owes nothing, and the confirmation must say so.
--   5 §    Outside business premises: information and a copy of the contract on paper, or in another
--          durable form when the consumer agrees to that.
--   2, 2 a, 12 §§  Withdrawal information and the standard form before the contract; the withdrawal
--          period does not start without them.
--
-- customer_contract_sales_channels is append-only: one row per registration, the latest governs, and
-- each is written to audit_logs in the same transaction. A registration is locked by the signature.
-- customer_contract_sales_channel_acknowledgements holds what the customer was shown and agreed to on
-- the signing page before signing.
--
-- Enforced by the database:
--   * a staff signing link (channel internal) and an imported signed agreement need a registration;
--   * a contract does not become signed or active when its registered evidence does not hold.
-- Contracts already signed, links already sent, and website/API signings have no registration and are
-- not changed; staff see that the information is missing.
--
-- Consumer rules apply to private customers. A sole trader has the withdrawal right (owner decision
-- 2026-12-19) and gets the withdrawal information rule, not the phone and paper rules. Other
-- companies: only the channel is recorded.
-- Forward only. Replaces no existing function, table or trigger.
begin;
set local lock_timeout = '5s';

create table public.customer_contract_sales_channels (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  constraint customer_contract_sales_channels_seq_key unique (company_id, seq),
  company_id uuid not null references public.companies(id),
  customer_contract_id uuid not null,
  method text not null check (method in ('signing_link', 'uploaded_agreement', 'recorded_afterwards')),
  sales_channel text not null check (sales_channel in
    ('telephone_company_initiative', 'off_premises', 'distance_customer_initiative', 'company_premises')),
  customer_kind text not null check (customer_kind in ('consumer', 'sole_trader', 'business')),
  call_at timestamptz,
  offer_sent_at timestamptz,
  offer_sent_method text check (offer_sent_method in ('email', 'letter', 'sms', 'handed_over')),
  invalidity_notice_confirmed boolean not null default false,
  information_form text check (information_form in ('paper', 'digital_consent')),
  withdrawal_information_confirmed boolean not null default false,
  customer_signed_on date,
  customer_signed_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint contract_sales_channels_contract_company_fk foreign key (company_id, customer_contract_id)
    references public.customer_contracts(company_id, id) on delete cascade,
  -- 3 a §: the order call -> written offer -> written acceptance.
  constraint contract_sales_channels_phone_evidence check (
    sales_channel <> 'telephone_company_initiative' or customer_kind <> 'consumer'
    or (call_at is not null and (method = 'signing_link' or coalesce(
      offer_sent_at >= call_at and offer_sent_method is not null and invalidity_notice_confirmed
      and customer_signed_on >= (offer_sent_at at time zone 'Europe/Stockholm')::date
      and (customer_signed_on > (offer_sent_at at time zone 'Europe/Stockholm')::date
           or customer_signed_at >= offer_sent_at), false)))),
  -- 5 §: paper, or the consumer's agreement to a digital form (for a link: given on the signing page).
  constraint contract_sales_channels_off_premises_evidence check (
    sales_channel <> 'off_premises' or customer_kind <> 'consumer' or method = 'signing_link' or information_form is not null),
  constraint contract_sales_channels_withdrawal_information check (
    sales_channel = 'company_premises' or customer_kind = 'business' or method = 'signing_link' or withdrawal_information_confirmed),
  constraint contract_sales_channels_signed_day check (
    (method = 'signing_link') = (customer_signed_on is null)
    and (customer_signed_at is null or (customer_signed_at at time zone 'Europe/Stockholm')::date = customer_signed_on))
);
create index contract_sales_channels_latest_idx
  on public.customer_contract_sales_channels (company_id, customer_contract_id, seq desc);

create table public.customer_contract_sales_channel_acknowledgements (
  signature_request_id uuid primary key references public.customer_contract_signature_requests(id) on delete cascade,
  registration_id uuid not null references public.customer_contract_sales_channels(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  notice_version text not null check (length(notice_version) between 1 and 60),
  digital_form_consent boolean not null,
  acknowledged_at timestamptz not null default clock_timestamp()
);
create index contract_sales_channel_acks_registration_idx
  on public.customer_contract_sales_channel_acknowledgements (registration_id);
create index contract_sales_channel_acks_company_idx
  on public.customer_contract_sales_channel_acknowledgements (company_id);

alter table public.customer_contract_sales_channels enable row level security;
alter table public.customer_contract_sales_channels force row level security;
alter table public.customer_contract_sales_channel_acknowledgements enable row level security;
alter table public.customer_contract_sales_channel_acknowledgements force row level security;
revoke all on table public.customer_contract_sales_channels, public.customer_contract_sales_channel_acknowledgements
  from public, anon, authenticated, service_role;
-- Read only for the server; every write goes through the functions below.
grant select on table public.customer_contract_sales_channels, public.customer_contract_sales_channel_acknowledgements to service_role;

comment on table public.customer_contract_sales_channels is
  'N37: how a contract was sold and the evidence lag 2005:59 2 kap. 3 a and 5 §§ asks for. Append-only, latest seq governs, service role only (20261224930000).';
comment on table public.customer_contract_sales_channel_acknowledgements is
  'N37: the notice shown on the signing page and the consumer''s agreement to a digital form, one row per signing link (20261224930000).';

create function public.gridex_sales_channel_customer_kind_v1(p_customer_type text, p_org_number text)
returns text language sql stable
set search_path = pg_catalog, public, pg_temp as $$
  -- An unknown customer type is protected as a consumer.
  select coalesce(
    public.gridex_customer_withdrawal_right_v1(p_customer_type, p_org_number, (now() at time zone 'Europe/Stockholm')::date),
    case when p_customer_type in ('business', 'association') then 'business' else 'consumer' end)
$$;
revoke all on function public.gridex_sales_channel_customer_kind_v1(text, text) from public, anon, authenticated;

create function public.gridex_register_contract_sales_channel_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_method text, p_registration jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_contract public.customer_contracts%rowtype;
  v_kind text;
  v_latest public.customer_contract_sales_channels%rowtype;
  v_row public.customer_contract_sales_channels%rowtype;
  v_signed boolean;
  v_phone boolean;
  v_offer_day date;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'sales_channel_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_contract_id is null or p_actor_user_id is null
     or jsonb_typeof(p_registration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'sales_channel_input_invalid';
  end if;
  if not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, 'contracts.write')
     and not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, 'contracts.create') then
    raise exception using errcode = '42501', message = 'contract_permission_denied:contracts.write';
  end if;
  select * into v_contract from public.customer_contracts
    where id = p_contract_id and company_id = p_company_id and customer_id = p_customer_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'sales_channel_contract_not_found';
  end if;
  select public.gridex_sales_channel_customer_kind_v1(c.customer_type, c.org_number) into v_kind
    from public.customers c where c.id = p_customer_id and c.company_id = p_company_id;
  if v_kind is null then
    raise exception using errcode = 'P0002', message = 'sales_channel_contract_not_found';
  end if;

  begin
    v_row.sales_channel := p_registration->>'sales_channel';
    v_row.call_at := (p_registration->>'call_at')::timestamptz;
    v_row.offer_sent_at := (p_registration->>'offer_sent_at')::timestamptz;
    v_row.offer_sent_method := p_registration->>'offer_sent_method';
    v_row.invalidity_notice_confirmed := coalesce((p_registration->>'invalidity_notice_confirmed')::boolean, false);
    v_row.information_form := p_registration->>'information_form';
    v_row.withdrawal_information_confirmed := coalesce((p_registration->>'withdrawal_information_confirmed')::boolean, false);
    v_row.customer_signed_on := (p_registration->>'customer_signed_on')::date;
    v_row.customer_signed_at := (p_registration->>'customer_signed_at')::timestamptz;
  exception when others then
    raise exception using errcode = '22023', message = 'sales_channel_input_invalid';
  end;
  if v_row.sales_channel is null or v_row.sales_channel not in
     ('telephone_company_initiative', 'off_premises', 'distance_customer_initiative', 'company_premises') then
    raise exception using errcode = '22023', message = 'sales_channel_required';
  end if;
  v_phone := v_row.sales_channel = 'telephone_company_initiative';

  select * into v_latest from public.customer_contract_sales_channels
    where company_id = p_company_id and customer_contract_id = p_contract_id order by seq desc limit 1;
  v_signed := v_contract.signed_at is not null or v_contract.status not in ('draft', 'pending_signature', 'signature_failed');
  if p_method = 'recorded_afterwards' then
    if not v_signed or v_contract.signed_at is null then
      raise exception using errcode = '55000', message = 'sales_channel_contract_not_signed';
    end if;
    if v_row.customer_signed_on is distinct from (v_contract.signed_at at time zone 'Europe/Stockholm')::date then
      raise exception using errcode = '23514', message = 'sales_channel_signed_day_mismatch';
    end if;
  elsif p_method in ('signing_link', 'uploaded_agreement') then
    null; -- a signed contract is refused below, after the replay check
  else
    raise exception using errcode = '22023', message = 'sales_channel_input_invalid';
  end if;

  if p_method = 'signing_link' then
    -- The link is the written offer and the signature the acceptance; the server knows both times.
    v_row.offer_sent_at := null; v_row.offer_sent_method := null; v_row.invalidity_notice_confirmed := false;
    v_row.information_form := null; v_row.withdrawal_information_confirmed := false;
    v_row.customer_signed_on := null; v_row.customer_signed_at := null;
  elsif v_row.customer_signed_on is null then
    raise exception using errcode = '22023', message = 'sales_channel_signed_day_required';
  end if;
  if not v_phone then
    v_row.call_at := null; v_row.offer_sent_at := null; v_row.offer_sent_method := null; v_row.invalidity_notice_confirmed := false;
  end if;
  if v_row.sales_channel <> 'off_premises' then v_row.information_form := null; end if;
  if v_row.call_at > clock_timestamp() or v_row.offer_sent_at > clock_timestamp() or v_row.customer_signed_at > clock_timestamp()
     or v_row.customer_signed_on > (clock_timestamp() at time zone 'Europe/Stockholm')::date then
    raise exception using errcode = '23514', message = 'sales_channel_time_in_future';
  end if;

  if v_kind = 'consumer' and v_phone then
    if v_row.call_at is null then raise exception using errcode = '23514', message = 'sales_channel_call_time_required'; end if;
    if p_method <> 'signing_link' then
      if v_row.offer_sent_at is null or v_row.offer_sent_method is null then
        raise exception using errcode = '23514', message = 'sales_channel_offer_required';
      end if;
      if not v_row.invalidity_notice_confirmed then
        raise exception using errcode = '23514', message = 'sales_channel_invalidity_notice_required';
      end if;
      if v_row.offer_sent_at < v_row.call_at then
        raise exception using errcode = '23514', message = 'sales_channel_offer_before_call';
      end if;
      v_offer_day := (v_row.offer_sent_at at time zone 'Europe/Stockholm')::date;
      if v_row.customer_signed_on < v_offer_day or v_row.customer_signed_at < v_row.offer_sent_at then
        raise exception using errcode = '23514', message = 'sales_channel_signed_before_offer';
      end if;
      if v_row.customer_signed_on = v_offer_day and v_row.customer_signed_at is null then
        raise exception using errcode = '23514', message = 'sales_channel_signed_time_required';
      end if;
    end if;
  end if;
  if v_kind = 'consumer' and v_row.sales_channel = 'off_premises' and p_method <> 'signing_link' and v_row.information_form is null then
    raise exception using errcode = '23514', message = 'sales_channel_information_form_required';
  end if;
  if v_kind <> 'business' and v_row.sales_channel <> 'company_premises' and p_method <> 'signing_link'
     and not v_row.withdrawal_information_confirmed then
    raise exception using errcode = '23514', message = 'sales_channel_withdrawal_information_required';
  end if;

  -- The same facts again (a retried form) keep the registration, so a link already sent stays valid.
  if v_latest.id is not null then
    if (v_latest.method, v_latest.sales_channel, v_latest.customer_kind, v_latest.call_at, v_latest.offer_sent_at, v_latest.offer_sent_method,
        v_latest.invalidity_notice_confirmed, v_latest.information_form, v_latest.withdrawal_information_confirmed,
        v_latest.customer_signed_on, v_latest.customer_signed_at)
       is not distinct from (p_method, v_row.sales_channel, v_kind, v_row.call_at, v_row.offer_sent_at, v_row.offer_sent_method,
        v_row.invalidity_notice_confirmed, v_row.information_form, v_row.withdrawal_information_confirmed,
        v_row.customer_signed_on, v_row.customer_signed_at) then
      return jsonb_build_object('id', v_latest.id, 'created', false, 'customer_kind', v_kind);
    end if;
    if v_signed then raise exception using errcode = '55000', message = 'sales_channel_locked'; end if;
  end if;
  if v_signed and p_method <> 'recorded_afterwards' then
    raise exception using errcode = '55000', message = 'sales_channel_contract_signed';
  end if;

  insert into public.customer_contract_sales_channels(company_id, customer_contract_id, method, sales_channel, customer_kind,
    call_at, offer_sent_at, offer_sent_method, invalidity_notice_confirmed, information_form, withdrawal_information_confirmed,
    customer_signed_on, customer_signed_at, created_by)
  values (p_company_id, p_contract_id, p_method, v_row.sales_channel, v_kind, v_row.call_at, v_row.offer_sent_at,
    v_row.offer_sent_method, v_row.invalidity_notice_confirmed, v_row.information_form, v_row.withdrawal_information_confirmed,
    v_row.customer_signed_on, v_row.customer_signed_at, p_actor_user_id)
  returning * into v_row;

  insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values,
    metadata, request_id, correlation_id, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'customer_contract', p_contract_id::text, 'customer_contract.sales_channel_registered',
    case when v_latest.id is null then null else to_jsonb(v_latest) end, to_jsonb(v_row),
    jsonb_build_object('customer_id', p_customer_id, 'registration_id', v_row.id, 'method', p_method),
    gen_random_uuid()::text, 'contract-sales-channel:' || p_contract_id::text, 'customer_contract', p_contract_id::text);
  return jsonb_build_object('id', v_row.id, 'created', true, 'customer_kind', v_kind);
end $$;
revoke all on function public.gridex_register_contract_sales_channel_v1(uuid, uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_register_contract_sales_channel_v1(uuid, uuid, uuid, uuid, text, jsonb) to service_role;

-- What the signing page shows for this link. Null: nothing registered, or an unknown link.
create function public.gridex_signing_sales_channel_v1(p_token_hash text)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'sales_channel_service_role_required';
  end if;
  select jsonb_build_object('sales_channel', s.sales_channel, 'customer_kind', s.customer_kind, 'call_at', s.call_at)
    into v_result
    from public.customer_contract_signature_requests r
    join lateral (select * from public.customer_contract_sales_channels x
      where x.company_id = r.company_id and x.customer_contract_id = r.customer_contract_id
      order by x.seq desc limit 1) s on s.method = 'signing_link'
    where r.token_hash = p_token_hash;
  return v_result;
end $$;
revoke all on function public.gridex_signing_sales_channel_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_signing_sales_channel_v1(text) to service_role;

-- Recorded when the customer submits the signing form, before the signature itself.
create function public.gridex_acknowledge_signing_sales_channel_v1(p_token_hash text, p_notice_version text, p_digital_form_consent boolean)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_request public.customer_contract_signature_requests%rowtype;
  v_reg public.customer_contract_sales_channels%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'sales_channel_service_role_required';
  end if;
  select * into v_request from public.customer_contract_signature_requests where token_hash = p_token_hash for update;
  -- The signing command itself refuses an unknown, revoked, expired or used link.
  if not found or v_request.used_at is not null or v_request.revoked_at is not null or v_request.expires_at <= clock_timestamp() then
    return jsonb_build_object('required', false);
  end if;
  select * into v_reg from public.customer_contract_sales_channels
    where company_id = v_request.company_id and customer_contract_id = v_request.customer_contract_id order by seq desc limit 1;
  if not found or v_reg.method <> 'signing_link' or v_reg.customer_kind <> 'consumer'
     or v_reg.sales_channel not in ('telephone_company_initiative', 'off_premises') then
    return jsonb_build_object('required', false);
  end if;
  if nullif(btrim(coalesce(p_notice_version, '')), '') is null then
    raise exception using errcode = '23514', message = 'sales_channel_notice_required';
  end if;
  if v_reg.sales_channel = 'off_premises' and p_digital_form_consent is not true then
    raise exception using errcode = '23514', message = 'sales_channel_digital_consent_required';
  end if;
  insert into public.customer_contract_sales_channel_acknowledgements(signature_request_id, registration_id, company_id,
    notice_version, digital_form_consent)
  values (v_request.id, v_reg.id, v_request.company_id, btrim(p_notice_version), coalesce(p_digital_form_consent, false))
  on conflict (signature_request_id) do update set registration_id = excluded.registration_id,
    notice_version = excluded.notice_version, digital_form_consent = excluded.digital_form_consent, acknowledged_at = clock_timestamp();
  return jsonb_build_object('required', true);
end $$;
revoke all on function public.gridex_acknowledge_signing_sales_channel_v1(text, text, boolean) from public, anon, authenticated;
grant execute on function public.gridex_acknowledge_signing_sales_channel_v1(text, text, boolean) to service_role;

-- A link sent by staff needs the registration first.
create function public.gridex_signature_request_sales_channel_guard_v1()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_method text;
begin
  select s.method into v_method from public.customer_contract_sales_channels s
    where s.company_id = new.company_id and s.customer_contract_id = new.customer_contract_id order by s.seq desc limit 1;
  if v_method is distinct from 'signing_link' then
    raise exception using errcode = '23514', message = 'sales_channel_required';
  end if;
  return new;
end $$;
revoke all on function public.gridex_signature_request_sales_channel_guard_v1() from public, anon, authenticated;
create trigger customer_contract_signature_requests_sales_channel_tg
  before insert on public.customer_contract_signature_requests
  for each row when (new.channel = 'internal')
  execute function public.gridex_signature_request_sales_channel_guard_v1();

-- The contract does not take effect when its registered evidence does not hold.
create function public.gridex_contract_sales_channel_guard_v1()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_reg public.customer_contract_sales_channels%rowtype;
  v_request public.customer_contract_signature_requests%rowtype;
  v_ack public.customer_contract_sales_channel_acknowledgements%rowtype;
  v_kind text;
  v_imported boolean := coalesce(new.signature_snapshot->>'schema', '') = 'gridex_imported_signed_contract_v1';
begin
  -- Already signed before: checked then, or signed before this rule.
  if tg_op = 'UPDATE' and (old.status in ('signed', 'active') or old.signed_at is not null) then return null; end if;
  select * into v_reg from public.customer_contract_sales_channels
    where company_id = new.company_id and customer_contract_id = new.id order by seq desc limit 1;
  if not found then
    if v_imported and tg_op = 'UPDATE' then
      raise exception using errcode = '23514', message = 'sales_channel_required';
    end if;
    return null;
  end if;
  select public.gridex_sales_channel_customer_kind_v1(c.customer_type, c.org_number) into v_kind
    from public.customers c where c.id = new.customer_id and c.company_id = new.company_id;
  if v_kind is distinct from v_reg.customer_kind then
    raise exception using errcode = '23514', message = 'sales_channel_customer_kind_changed';
  end if;
  if v_reg.method = 'uploaded_agreement' then
    if not v_imported or new.signed_at is null
       or (new.signed_at at time zone 'Europe/Stockholm')::date is distinct from v_reg.customer_signed_on then
      raise exception using errcode = '23514', message = 'sales_channel_signed_day_mismatch';
    end if;
    return null;
  end if;
  -- signing_link
  if v_imported then
    raise exception using errcode = '23514', message = 'sales_channel_required';
  end if;
  select * into v_request from public.customer_contract_signature_requests
    where id::text = new.signature_snapshot->>'signature_request_id'
      and company_id = new.company_id and customer_contract_id = new.id;
  if not found or v_request.created_at < v_reg.created_at then
    raise exception using errcode = '23514', message = 'sales_channel_link_outdated';
  end if;
  if v_reg.customer_kind = 'consumer' and v_reg.sales_channel in ('telephone_company_initiative', 'off_premises') then
    select * into v_ack from public.customer_contract_sales_channel_acknowledgements
      where signature_request_id = v_request.id and registration_id = v_reg.id;
    if not found or (v_reg.sales_channel = 'off_premises' and not v_ack.digital_form_consent) then
      raise exception using errcode = '23514', message = 'sales_channel_acknowledgement_missing';
    end if;
  end if;
  return null;
end $$;
revoke all on function public.gridex_contract_sales_channel_guard_v1() from public, anon, authenticated;
create trigger customer_contracts_sales_channel_tg
  after insert or update of status, signed_at on public.customer_contracts
  for each row when (new.status in ('signed', 'active') or new.signed_at is not null)
  execute function public.gridex_contract_sales_channel_guard_v1();

commit;
