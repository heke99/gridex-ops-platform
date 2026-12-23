-- The customer's payment method: choice, consent, history and the invoice provider's part.
--
-- Law: ellagen 9 kap. 29 § (from 2027 elmarknadslagen 12 kap. 30 §): the customer chooses between the
-- company's payment methods and is not disadvantaged for the choice. No fee exists in this model.
--
-- * customer_payment_method_changes: one row per choice. The methods a customer has had, from when,
--   who changed it and in which channel. At most one active and one open row per customer.
-- * customer_payment_method_syncs: what the invoice provider must be told. The repository has no
--   confirmed payment method field for Capway or Nordfin, so a sync waits with the status
--   'waiting_provider_field' and an operation task: staff change it at the provider and acknowledge.
--   Nothing here ever says that the provider has the change without that acknowledgement.
-- * The method in use stays active until the new one is acknowledged. Autogiro is never sent to the
--   provider before the customer's written or electronic consent is recorded. Only the status, date,
--   form and a masked reference (•••• and at most four characters) of the consent are stored. Bank
--   account numbers are never stored.
-- * One command per step, used by every channel. The actor is checked in the database before a replay
--   is answered. Invoices, approvals and frozen invoice bases are not read or written.
-- Forward only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table public.customer_payment_method_changes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null,
  method text not null check (method in ('bankgiro_ocr', 'direct_debit', 'e_invoice_bank', 'swish', 'card')),
  -- The method in use when this one was chosen; null when none was recorded.
  previous_method text,
  status text not null check (status in ('requested', 'awaiting_consent', 'active', 'failed', 'cancelled', 'replaced')),
  revision integer not null default 1 check (revision > 0),
  requested_at timestamptz not null default now(),
  valid_from date,
  valid_to date,
  ended_at timestamptz,
  actor_kind text not null check (actor_kind in ('customer', 'staff')),
  channel text not null check (channel in ('ops', 'portal', 'staff_api')),
  actor_user_id uuid not null,
  api_client_id uuid,
  consent_status text not null default 'not_required'
    check (consent_status in ('not_required', 'awaiting', 'confirmed', 'refused')),
  consent_form text check (consent_form in ('written', 'electronic')),
  consent_given_on date,
  consent_reference_masked text check (consent_reference_masked ~ '^••••[0-9A-Za-z]{2,4}$'),
  consent_recorded_by uuid,
  consent_recorded_at timestamptz,
  failure_reason text check (char_length(failure_reason) <= 500),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 300),
  -- The request that cancelled this open choice by going back to the method in use.
  closed_by_idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_payment_method_changes_customer_fkey foreign key (company_id, customer_id)
    references public.customers(company_id, id) on delete cascade,
  constraint customer_payment_method_changes_scope_key unique (company_id, customer_id, id),
  constraint customer_payment_method_changes_actor_check check (
    (actor_kind = 'customer') = (channel = 'portal') and (channel = 'staff_api') = (api_client_id is not null)),
  constraint customer_payment_method_changes_period_check check (
    (status in ('active', 'replaced')) = (valid_from is not null)
    and (status = 'replaced') = (valid_to is not null) and valid_to >= valid_from),
  -- Autogiro is active only with a recorded written or electronic consent.
  constraint customer_payment_method_changes_consent_check check (
    (method = 'direct_debit') = (consent_status <> 'not_required')
    and (consent_status = 'confirmed') = (consent_form is not null and consent_given_on is not null and consent_recorded_by is not null)
    and (method <> 'direct_debit' or status not in ('requested', 'active', 'replaced') or consent_status = 'confirmed'))
);
create unique index customer_payment_method_changes_active_key
  on public.customer_payment_method_changes(company_id, customer_id) where status = 'active';
create unique index customer_payment_method_changes_open_key
  on public.customer_payment_method_changes(company_id, customer_id) where status in ('requested', 'awaiting_consent');
create unique index customer_payment_method_changes_idempotency_key
  on public.customer_payment_method_changes(company_id, idempotency_key);
create index customer_payment_method_changes_history_idx
  on public.customer_payment_method_changes(company_id, customer_id, requested_at desc);

create table public.customer_payment_method_syncs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  customer_id uuid not null,
  change_id uuid not null,
  -- The company's invoice provider when the choice was made; null when none was selected.
  provider text,
  provider_environment text,
  status text not null check (status in ('waiting_provider_field', 'acknowledged', 'failed', 'cancelled')),
  task_id uuid,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_payment_method_syncs_change_fkey foreign key (company_id, customer_id, change_id)
    references public.customer_payment_method_changes(company_id, customer_id, id) on delete cascade,
  constraint customer_payment_method_syncs_change_key unique (company_id, change_id),
  constraint customer_payment_method_syncs_ack_check check (
    (status in ('acknowledged', 'failed')) = (acknowledged_by is not null and acknowledged_at is not null))
);
create index customer_payment_method_syncs_waiting_idx
  on public.customer_payment_method_syncs(company_id, created_at) where status = 'waiting_provider_field';

comment on table public.customer_payment_method_changes is
  'A customer''s choices of payment method with history. Holds no bank account numbers; a consent is stored as status, date, form and masked reference.';
comment on table public.customer_payment_method_syncs is
  'What the invoice provider must be told about a payment method. Acknowledged only by staff (no confirmed provider field exists).';

-- Written only by the commands below; service_role reads. No client access: the app checks the reader.
alter table public.customer_payment_method_changes enable row level security;
alter table public.customer_payment_method_changes force row level security;
create policy customer_payment_method_changes_service_read on public.customer_payment_method_changes
  for select to service_role using (true);
create policy customer_payment_method_changes_no_client on public.customer_payment_method_changes
  as restrictive for all to authenticated using (false) with check (false);
revoke all on public.customer_payment_method_changes from public, anon, authenticated, service_role;
grant select on public.customer_payment_method_changes to service_role;
alter table public.customer_payment_method_syncs enable row level security;
alter table public.customer_payment_method_syncs force row level security;
create policy customer_payment_method_syncs_service_read on public.customer_payment_method_syncs
  for select to service_role using (true);
create policy customer_payment_method_syncs_no_client on public.customer_payment_method_syncs
  as restrictive for all to authenticated using (false) with check (false);
revoke all on public.customer_payment_method_syncs from public, anon, authenticated, service_role;
grant select on public.customer_payment_method_syncs to service_role;

insert into public.platform_table_classification(table_name, kind, rationale, null_company_meaning, classified_by)
values
  ('customer_payment_method_changes', 'tenant', 'One company''s customers'' payment method choices', null, '20261231941000'),
  ('customer_payment_method_syncs', 'tenant', 'Payment method changes to carry to the company''s invoice provider', null, '20261231941000')
on conflict (table_name) do nothing;

create function public.gridex_payment_method_label_v1(p_method text)
returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case p_method when 'bankgiro_ocr' then 'Bankgiro med OCR-nummer' when 'direct_debit' then 'Autogiro'
    when 'e_invoice_bank' then 'E-faktura i internetbanken' when 'swish' then 'Swish' when 'card' then 'Kort' end
$$;

-- The version of a customer's payment method: grows with every new row and every step of a row.
create function public.gridex_customer_payment_method_version_v1(p_company_id uuid, p_customer_id uuid)
returns integer language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select coalesce(sum(c.revision), 0)::integer from public.customer_payment_method_changes c
    where c.company_id = p_company_id and c.customer_id = p_customer_id
$$;
revoke all on function public.gridex_customer_payment_method_version_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_customer_payment_method_version_v1(uuid, uuid) to service_role;

-- Who may act: staff with masterdata.write in the company, a staff API client acting for such a person,
-- or the customer through an active owner account in Mina sidor. Then the customer is locked.
create function public.gridex_customer_payment_method_authorize_v1(
  p_company_id uuid, p_customer_id uuid, p_channel text, p_actor_user_id uuid, p_api_client_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'payment_method_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_actor_user_id is null or p_channel is null
    or p_channel not in ('ops', 'portal', 'staff_api') or (p_channel = 'staff_api') <> (p_api_client_id is not null) then
    raise exception using errcode = '22023', message = 'payment_method_input_invalid';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding')) then
    raise exception using errcode = '55000', message = 'payment_method_company_not_operational';
  end if;
  if p_channel = 'staff_api' then
    perform public.gridex_staff_assert_write_actor_v1(p_company_id, p_actor_user_id, p_api_client_id, 'masterdata.write');
  elsif p_channel = 'ops' then
    if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'masterdata.write'), false) then
      raise exception using errcode = '42501', message = 'payment_method_not_authorized';
    end if;
  elsif not exists (select 1 from public.customer_portal_accounts a
      where a.company_id = p_company_id and a.customer_id = p_customer_id and a.user_id = p_actor_user_id
        and a.is_active and a.status = 'active' and a.role = 'owner') then
    raise exception using errcode = '42501', message = 'payment_method_not_authorized';
  end if;
  select c.status into v_status from public.customers c where c.company_id = p_company_id and c.id = p_customer_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'payment_method_customer_not_found'; end if;
  if v_status in ('archived', 'deleted', 'deleted_test_only', 'pending_deletion') then
    raise exception using errcode = '55000', message = 'payment_method_customer_archived';
  end if;
end $$;
revoke all on function public.gridex_customer_payment_method_authorize_v1(uuid, uuid, text, uuid, uuid) from public, anon, authenticated, service_role;

-- One audit row, one domain event and one webhook outbox row per step. No consent reference or note is sent out.
create function public.gridex_customer_payment_method_record_v1(
  p_change public.customer_payment_method_changes, p_previous_status text, p_action text,
  p_channel text, p_actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_event uuid;
begin
  insert into public.audit_logs(company_id, actor_user_id, actor_type, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_change.company_id, p_actor_user_id, 'user', 'customer', p_change.customer_id::text, p_action,
    jsonb_build_object('method', p_change.previous_method, 'status', p_previous_status),
    jsonb_build_object('method', p_change.method, 'status', p_change.status, 'valid_from', p_change.valid_from,
      'consent_status', p_change.consent_status),
    jsonb_build_object('source', 'customer_payment_method', 'channel', p_channel, 'revision', p_change.revision),
    gen_random_uuid()::text, 'customer-payment-method:' || p_change.id::text,
    'customer_payment_method_change', p_change.id::text, p_previous_status, p_change.status);
  insert into public.domain_events(company_id, event_type, aggregate_type, aggregate_id, subject_customer_id,
    actor_user_id, source, idempotency_key, payload)
  values (p_change.company_id, 'customer.payment_method_changed', 'customer', p_change.customer_id::text, p_change.customer_id,
    p_actor_user_id, p_channel, 'customer.payment_method_changed:' || p_change.id::text || ':' || p_change.revision::text,
    jsonb_build_object('method', p_change.method, 'status', p_change.status, 'valid_from', p_change.valid_from,
      'version', public.gridex_customer_payment_method_version_v1(p_change.company_id, p_change.customer_id)))
  returning id into v_event;
  insert into public.event_outbox(company_id, domain_event_id, destination_type, destination_key, status, attempts,
    max_attempts, available_at, payload)
  values (p_change.company_id, v_event, 'webhook', 'webhook_fanout_v1', 'queued', 0, 12, now(),
    jsonb_build_object('event_type', 'customer.payment_method_changed', 'aggregate_type', 'customer',
      'aggregate_id', p_change.customer_id::text));
end $$;
revoke all on function public.gridex_customer_payment_method_record_v1(public.customer_payment_method_changes, text, text, text, uuid)
  from public, anon, authenticated, service_role;

-- Queues the provider's part: a waiting sync and the task to change it by hand and acknowledge.
create function public.gridex_queue_customer_payment_method_sync_v1(
  p_change public.customer_payment_method_changes, p_actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_provider text; v_environment text; v_task uuid;
begin
  select nullif(btrim(c.invoice_export_target_system), ''), nullif(btrim(c.billing_provider_environment), '')
    into v_provider, v_environment from public.companies c where c.id = p_change.company_id;
  insert into public.customer_operation_tasks(company_id, customer_id, task_type, status, priority, title, description,
    due_at, metadata, created_by, updated_by)
  values (p_change.company_id, p_change.customer_id, 'payment_method_provider_change', 'open',
    -- A customer who leaves autogiro must not be debited again by mistake.
    case when p_change.previous_method = 'direct_debit' then 'high' else 'normal' end,
    'Ändra kundens betalsätt hos fakturaleverantören',
    'Kunden har valt ' || public.gridex_payment_method_label_v1(p_change.method) || '. '
      || case when p_change.previous_method = 'direct_debit' then 'Avsluta autogirot hos leverantören så att inget mer dras. ' else '' end
      || 'Leverantören har inget bekräftat fält för betalsätt, så ändringen skickas inte automatiskt. Ändra hos leverantören och kvittera sedan på kundkortet under Betalsätt.',
    now() + case when p_change.previous_method = 'direct_debit' then interval '1 day' else interval '3 days' end,
    jsonb_build_object('source', 'customer_payment_method', 'paymentMethodChangeId', p_change.id,
      'nextAction', 'Ändra betalsättet hos fakturaleverantören och kvittera på kundkortet.'),
    p_actor_user_id, p_actor_user_id)
  returning id into v_task;
  insert into public.customer_payment_method_syncs(company_id, customer_id, change_id, provider, provider_environment, status, task_id)
  values (p_change.company_id, p_change.customer_id, p_change.id, v_provider, v_environment, 'waiting_provider_field', v_task);
end $$;
revoke all on function public.gridex_queue_customer_payment_method_sync_v1(public.customer_payment_method_changes, uuid)
  from public, anon, authenticated, service_role;

-- Closes the tasks of a choice that is finished.
create function public.gridex_close_customer_payment_method_tasks_v1(
  p_company_id uuid, p_customer_id uuid, p_change_id uuid, p_task_type text, p_status text, p_actor_user_id uuid)
returns void language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  update public.customer_operation_tasks set status = p_status, resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    where company_id = p_company_id and customer_id = p_customer_id and metadata ->> 'paymentMethodChangeId' = p_change_id::text
      and task_type in ('payment_method_provider_change', 'payment_method_consent')
      and (p_task_type is null or task_type = p_task_type) and status in ('open', 'in_progress', 'blocked')
$$;
revoke all on function public.gridex_close_customer_payment_method_tasks_v1(uuid, uuid, uuid, text, text, uuid)
  from public, anon, authenticated, service_role;

create function public.gridex_customer_payment_method_result_v1(
  p_change public.customer_payment_method_changes, p_replayed boolean, p_unchanged boolean)
returns jsonb language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select jsonb_build_object('change_id', p_change.id, 'method', p_change.method, 'status', p_change.status,
    'valid_from', p_change.valid_from, 'replayed', p_replayed, 'unchanged', p_unchanged,
    'version', public.gridex_customer_payment_method_version_v1(p_change.company_id, p_change.customer_id))
$$;
revoke all on function public.gridex_customer_payment_method_result_v1(public.customer_payment_method_changes, boolean, boolean)
  from public, anon, authenticated, service_role;

-- The one command every channel uses to choose a payment method.
create function public.gridex_request_customer_payment_method_v1(
  p_company_id uuid, p_customer_id uuid, p_method text, p_expected_version integer, p_channel text,
  p_actor_user_id uuid, p_api_client_id uuid, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_active public.customer_payment_method_changes%rowtype;
  v_open public.customer_payment_method_changes%rowtype;
  v_change public.customer_payment_method_changes%rowtype;
  v_offered text[];
  v_from text;
begin
  perform public.gridex_customer_payment_method_authorize_v1(p_company_id, p_customer_id, p_channel, p_actor_user_id, p_api_client_id);
  if p_method is null or p_expected_version is null or p_expected_version < 0
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 300 then
    raise exception using errcode = '22023', message = 'payment_method_input_invalid';
  end if;

  select * into v_change from public.customer_payment_method_changes
    where company_id = p_company_id and idempotency_key = p_idempotency_key;
  if found then
    if v_change.customer_id <> p_customer_id or v_change.method <> p_method then
      raise exception using errcode = 'PT409', message = 'payment_method_idempotency_conflict';
    end if;
    return public.gridex_customer_payment_method_result_v1(v_change, true, false);
  end if;
  select * into v_open from public.customer_payment_method_changes
    where company_id = p_company_id and closed_by_idempotency_key = p_idempotency_key;
  if found then
    if v_open.customer_id <> p_customer_id or v_open.previous_method is distinct from p_method then
      raise exception using errcode = 'PT409', message = 'payment_method_idempotency_conflict';
    end if;
    select * into v_active from public.customer_payment_method_changes
      where company_id = p_company_id and customer_id = p_customer_id and status = 'active';
    return public.gridex_customer_payment_method_result_v1(v_active, true, false);
  end if;

  if public.gridex_customer_payment_method_version_v1(p_company_id, p_customer_id) <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'payment_method_version_conflict';
  end if;
  -- FOR SHARE: the company cannot withdraw the method while the choice is saved.
  select s.methods into v_offered from public.company_payment_method_settings s where s.company_id = p_company_id for share;
  select * into v_active from public.customer_payment_method_changes
    where company_id = p_company_id and customer_id = p_customer_id and status = 'active';
  select * into v_open from public.customer_payment_method_changes
    where company_id = p_company_id and customer_id = p_customer_id and status in ('requested', 'awaiting_consent');

  -- The same choice again changes nothing.
  if v_open.id is not null and v_open.method = p_method then
    return public.gridex_customer_payment_method_result_v1(v_open, false, true);
  end if;
  if v_open.id is null and v_active.id is not null and v_active.method = p_method then
    return public.gridex_customer_payment_method_result_v1(v_active, false, true);
  end if;
  -- Going back to the method in use is always possible; every other method must be offered.
  if (v_active.id is null or v_active.method <> p_method) and not (p_method = any(coalesce(v_offered, '{}'))) then
    raise exception using errcode = '23514', message = 'payment_method_not_offered';
  end if;

  if v_open.id is not null then
    v_from := v_open.status;
    update public.customer_payment_method_changes set status = 'cancelled', revision = revision + 1, ended_at = now(), updated_at = now(),
        closed_by_idempotency_key = case when v_active.method = p_method then p_idempotency_key end
      where id = v_open.id returning * into v_open;
    update public.customer_payment_method_syncs set status = 'cancelled', updated_at = now()
      where change_id = v_open.id and status = 'waiting_provider_field';
    perform public.gridex_close_customer_payment_method_tasks_v1(p_company_id, p_customer_id, v_open.id, null, 'cancelled', p_actor_user_id);
    perform public.gridex_customer_payment_method_record_v1(v_open, v_from, 'customer.payment_method_cancelled', p_channel, p_actor_user_id);
    if v_active.method = p_method then
      return public.gridex_customer_payment_method_result_v1(v_active, false, false);
    end if;
  end if;

  insert into public.customer_payment_method_changes(company_id, customer_id, method, previous_method, status, actor_kind, channel,
    actor_user_id, api_client_id, consent_status, idempotency_key)
  values (p_company_id, p_customer_id, p_method, v_active.method,
    case when p_method = 'direct_debit' then 'awaiting_consent' else 'requested' end,
    case when p_channel = 'portal' then 'customer' else 'staff' end, p_channel, p_actor_user_id, p_api_client_id,
    case when p_method = 'direct_debit' then 'awaiting' else 'not_required' end, p_idempotency_key)
  returning * into v_change;
  if p_method = 'direct_debit' then
    insert into public.customer_operation_tasks(company_id, customer_id, task_type, status, priority, title, description,
      due_at, metadata, created_by, updated_by)
    values (p_company_id, p_customer_id, 'payment_method_consent', 'open', 'normal', 'Hämta kundens medgivande till autogiro',
      'Kunden har valt autogiro. Skaffa kundens skriftliga eller elektroniska medgivande hos den som hanterar autogirot och registrera sedan på kundkortet under Betalsätt att det finns. Skriv aldrig in kundens kontonummer i systemet.',
      now() + interval '7 days', jsonb_build_object('source', 'customer_payment_method', 'paymentMethodChangeId', v_change.id,
        'nextAction', 'Hämta medgivandet och registrera det på kundkortet.'), p_actor_user_id, p_actor_user_id);
  else
    perform public.gridex_queue_customer_payment_method_sync_v1(v_change, p_actor_user_id);
  end if;
  perform public.gridex_customer_payment_method_record_v1(v_change, null, 'customer.payment_method_requested', p_channel, p_actor_user_id);
  return public.gridex_customer_payment_method_result_v1(v_change, false, false);
end $$;

-- Staff record that the customer has given (or refused) the consent to autogiro.
create function public.gridex_record_customer_payment_method_consent_v1(
  p_company_id uuid, p_customer_id uuid, p_change_id uuid, p_expected_version integer, p_actor_user_id uuid,
  p_outcome text, p_consent_form text, p_consent_given_on date, p_reference_masked text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_change public.customer_payment_method_changes%rowtype;
begin
  perform public.gridex_customer_payment_method_authorize_v1(p_company_id, p_customer_id, 'ops', p_actor_user_id, null);
  if p_outcome is null or p_outcome not in ('confirmed', 'refused') then
    raise exception using errcode = '22023', message = 'payment_method_input_invalid';
  end if;
  select * into v_change from public.customer_payment_method_changes
    where company_id = p_company_id and customer_id = p_customer_id and id = p_change_id;
  if not found or v_change.method <> 'direct_debit' then
    raise exception using errcode = 'P0002', message = 'payment_method_change_not_found';
  end if;
  if v_change.consent_status = p_outcome then
    return public.gridex_customer_payment_method_result_v1(v_change, true, false);
  end if;
  if v_change.status <> 'awaiting_consent' then
    raise exception using errcode = 'PT409', message = 'payment_method_state_conflict';
  end if;
  if public.gridex_customer_payment_method_version_v1(p_company_id, p_customer_id) is distinct from p_expected_version then
    raise exception using errcode = 'PT409', message = 'payment_method_version_conflict';
  end if;
  if p_outcome = 'confirmed' then
    if p_consent_form is null or p_consent_form not in ('written', 'electronic') or p_consent_given_on is null
      or p_consent_given_on > (now() at time zone 'Europe/Stockholm')::date then
      raise exception using errcode = '22023', message = 'payment_method_consent_invalid';
    end if;
    if p_reference_masked is not null and p_reference_masked !~ '^••••[0-9A-Za-z]{2,4}$' then
      raise exception using errcode = '22023', message = 'payment_method_reference_not_masked';
    end if;
    update public.customer_payment_method_changes set status = 'requested', consent_status = 'confirmed', consent_form = p_consent_form,
        consent_given_on = p_consent_given_on, consent_reference_masked = p_reference_masked, consent_recorded_by = p_actor_user_id,
        consent_recorded_at = now(), revision = revision + 1, updated_at = now()
      where id = p_change_id returning * into v_change;
    perform public.gridex_queue_customer_payment_method_sync_v1(v_change, p_actor_user_id);
  else
    update public.customer_payment_method_changes set status = 'failed', consent_status = 'refused', consent_recorded_at = now(),
        failure_reason = 'Kunden lämnade inget medgivande till autogiro.', ended_at = now(), revision = revision + 1, updated_at = now()
      where id = p_change_id returning * into v_change;
  end if;
  perform public.gridex_close_customer_payment_method_tasks_v1(p_company_id, p_customer_id, p_change_id, 'payment_method_consent', 'done', p_actor_user_id);
  perform public.gridex_customer_payment_method_record_v1(v_change, 'awaiting_consent',
    case when p_outcome = 'confirmed' then 'customer.payment_method_consent_confirmed' else 'customer.payment_method_consent_refused' end,
    'ops', p_actor_user_id);
  return public.gridex_customer_payment_method_result_v1(v_change, false, false);
end $$;

-- Staff acknowledge that the method is changed at the invoice provider, or that it could not be changed.
create function public.gridex_acknowledge_customer_payment_method_sync_v1(
  p_company_id uuid, p_customer_id uuid, p_change_id uuid, p_expected_version integer, p_actor_user_id uuid,
  p_outcome text, p_note text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_change public.customer_payment_method_changes%rowtype;
  v_sync public.customer_payment_method_syncs%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_today date := (now() at time zone 'Europe/Stockholm')::date;
begin
  perform public.gridex_customer_payment_method_authorize_v1(p_company_id, p_customer_id, 'ops', p_actor_user_id, null);
  if p_outcome is null or p_outcome not in ('done', 'failed') or char_length(v_note) > 500 or (p_outcome = 'failed' and v_note is null) then
    raise exception using errcode = '22023', message = 'payment_method_acknowledgement_invalid';
  end if;
  -- A run of seven or more digits may be a bank account or identity number.
  if regexp_replace(coalesce(v_note, ''), '[ .,-]', '', 'g') ~ '[0-9]{7}' then
    raise exception using errcode = '22023', message = 'payment_method_note_contains_number';
  end if;
  select * into v_change from public.customer_payment_method_changes
    where company_id = p_company_id and customer_id = p_customer_id and id = p_change_id;
  select * into v_sync from public.customer_payment_method_syncs where company_id = p_company_id and change_id = p_change_id for update;
  if v_change.id is null or v_sync.id is null then
    raise exception using errcode = 'P0002', message = 'payment_method_change_not_found';
  end if;
  if v_sync.status = (case p_outcome when 'done' then 'acknowledged' else 'failed' end) then
    return public.gridex_customer_payment_method_result_v1(v_change, true, false);
  end if;
  if v_sync.status <> 'waiting_provider_field' or v_change.status <> 'requested' then
    raise exception using errcode = 'PT409', message = 'payment_method_state_conflict';
  end if;
  if public.gridex_customer_payment_method_version_v1(p_company_id, p_customer_id) is distinct from p_expected_version then
    raise exception using errcode = 'PT409', message = 'payment_method_version_conflict';
  end if;

  update public.customer_payment_method_syncs set status = case p_outcome when 'done' then 'acknowledged' else 'failed' end,
      acknowledged_by = p_actor_user_id, acknowledged_at = now(), note = v_note, updated_at = now() where id = v_sync.id;
  if p_outcome = 'done' then
    update public.customer_payment_method_changes set status = 'replaced', valid_to = v_today, ended_at = now(),
        revision = revision + 1, updated_at = now()
      where company_id = p_company_id and customer_id = p_customer_id and status = 'active';
    update public.customer_payment_method_changes set status = 'active', valid_from = v_today, revision = revision + 1, updated_at = now()
      where id = p_change_id returning * into v_change;
  else
    update public.customer_payment_method_changes set status = 'failed', failure_reason = v_note, ended_at = now(),
        revision = revision + 1, updated_at = now() where id = p_change_id returning * into v_change;
  end if;
  perform public.gridex_close_customer_payment_method_tasks_v1(p_company_id, p_customer_id, p_change_id, null, 'done', p_actor_user_id);
  perform public.gridex_customer_payment_method_record_v1(v_change, 'requested',
    case when p_outcome = 'done' then 'customer.payment_method_activated' else 'customer.payment_method_failed' end, 'ops', p_actor_user_id);
  return public.gridex_customer_payment_method_result_v1(v_change, false, false);
end $$;

revoke all on function public.gridex_request_customer_payment_method_v1(uuid, uuid, text, integer, text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.gridex_request_customer_payment_method_v1(uuid, uuid, text, integer, text, uuid, uuid, text) to service_role;
revoke all on function public.gridex_record_customer_payment_method_consent_v1(uuid, uuid, uuid, integer, uuid, text, text, date, text) from public, anon, authenticated;
grant execute on function public.gridex_record_customer_payment_method_consent_v1(uuid, uuid, uuid, integer, uuid, text, text, date, text) to service_role;
revoke all on function public.gridex_acknowledge_customer_payment_method_sync_v1(uuid, uuid, uuid, integer, uuid, text, text) from public, anon, authenticated;
grant execute on function public.gridex_acknowledge_customer_payment_method_sync_v1(uuid, uuid, uuid, integer, uuid, text, text) to service_role;

commit;
