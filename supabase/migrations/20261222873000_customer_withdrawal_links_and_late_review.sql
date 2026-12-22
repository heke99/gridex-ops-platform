-- Ångerfunktion utan inloggning och prövning av sen ånger (lag 2005:59 2 kap.
-- 10 a § och 12 §). Framåtmigrering; inga tidigare migreringar ändras.
--
-- 1. customer_contract_withdrawal_links: länken till ångerfunktionen i mejlet
--    med ångerinformation. Bara sha256 av den slumpade koden sparas.
-- 2. gridex_resolve_withdrawal_link_v1: en ANVÄND signeringslänk eller en
--    ångerlänk ger bolag, kund och avtal. Okänd, återkallad eller oanvänd länk
--    ger null, utan att säga vilket.
-- 3. gridex_withdrawal_information_proof_v1: om det kan visas att kunden fick
--    FULLSTÄNDIG ångerinformation före avtalet. Bevis är bara ett
--    onlinesignerat avtal vars frysta villkorspaket, som visas på
--    signeringssidan före signeringen, har godkända standardversioner av
--    withdrawal_right och withdrawal_form utan bolagsegna ändringar. Importerade
--    avtal, webbplatsavtal och withdrawal_deadline_at är aldrig bevis.
-- 4. gridex_register_customer_withdrawal_core_v1 (intern): registreringen.
--    Databasen avgör om ångern är i tid (withinDeadline true), ska prövas av
--    personal (null) eller nekas: bara när beviset finns, eller när ett år har
--    gått efter den ordinarie fristen.
-- 5. gridex_register_portal_withdrawal_v2 (kundportalen) och
--    gridex_register_signing_page_withdrawal_v1 (länken) är ingångarna.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table public.customer_contract_withdrawal_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  customer_id uuid not null,
  customer_contract_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  recipient_name text check (recipient_name is null or char_length(recipient_name) between 1 and 300),
  recipient_email text check (recipient_email is null or char_length(recipient_email) between 3 and 320),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customer_contract_withdrawal_links_contract_fkey foreign key (company_id, customer_contract_id)
    references public.customer_contracts(company_id, id) on delete cascade,
  constraint customer_contract_withdrawal_links_customer_fkey foreign key (company_id, customer_id)
    references public.customers(company_id, id) on delete cascade
);
create index customer_contract_withdrawal_links_contract_idx
  on public.customer_contract_withdrawal_links (company_id, customer_contract_id);
comment on table public.customer_contract_withdrawal_links is
  'Länkar till ångerfunktionen (lag 2005:59 2 kap. 10 a §). Koden sparas bara som sha256. Namn och e-post är de som angavs när avtalet tecknades.';
alter table public.customer_contract_withdrawal_links enable row level security;
alter table public.customer_contract_withdrawal_links force row level security;
revoke all on table public.customer_contract_withdrawal_links from public, anon, authenticated, service_role;
insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
values ('customer_contract_withdrawal_links', 'tenant',
  'Withdrawal function links per contract; company_id NOT NULL with composite keys to the contract and customer. Reached only through security definer functions.',
  null, 'migration:20261222873000')
on conflict (table_name) do nothing;

create function public.gridex_issue_contract_withdrawal_link_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_token_hash text, p_recipient_name text, p_recipient_email text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp
as $body$
declare
  v_id uuid;
begin
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'withdrawal_link_invalid_input' using errcode = '22023';
  end if;
  perform 1 from public.customer_contracts c
    where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id and c.signed_at is not null;
  if not found then raise exception 'withdrawal_link_contract_not_signed' using errcode = 'P0002'; end if;
  insert into public.customer_contract_withdrawal_links (company_id, customer_id, customer_contract_id, token_hash, recipient_name, recipient_email)
  values (p_company_id, p_customer_id, p_contract_id, p_token_hash, nullif(btrim(p_recipient_name), ''), lower(nullif(btrim(p_recipient_email), '')))
  returning id into v_id;
  return v_id;
end
$body$;

create function public.gridex_resolve_withdrawal_link_v1(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $body$
declare
  v record;
begin
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then return null; end if;
  select r.company_id, r.customer_id, r.customer_contract_id as contract_id, 'signing_link'::text as source,
         null::text as recipient_name, r.recipient_email
    into v
    from public.customer_contract_signature_requests r
   where r.token_hash = p_token_hash and r.used_at is not null and r.revoked_at is null;
  if not found then
    select l.company_id, l.customer_id, l.customer_contract_id as contract_id, 'withdrawal_link'::text as source, l.recipient_name, l.recipient_email
      into v
      from public.customer_contract_withdrawal_links l
     where l.token_hash = p_token_hash and l.revoked_at is null;
    if not found then return null; end if;
  end if;
  -- The contract must still belong to the same company and customer and be signed.
  perform 1 from public.customer_contracts c
    where c.id = v.contract_id and c.company_id = v.company_id and c.customer_id = v.customer_id and c.signed_at is not null;
  if not found then return null; end if;
  return jsonb_build_object('companyId', v.company_id, 'customerId', v.customer_id, 'contractId', v.contract_id, 'source', v.source,
    'recipientName', v.recipient_name, 'recipientEmail', v.recipient_email);
end
$body$;

create function public.gridex_withdrawal_information_proof_v1(p_company_id uuid, p_contract_ids uuid[])
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp
as $body$
  select coalesce(jsonb_object_agg(p.contract_id::text, p.version_label), '{}'::jsonb)
  from (
    select c.id as contract_id, min(a.version_label) as version_label
      from public.customer_contracts c
      join public.customer_contract_signature_requests r
        on r.customer_contract_id = c.id and r.company_id = c.company_id and r.customer_id = c.customer_id
       and r.id::text = c.signature_snapshot->>'signature_request_id'
       and r.used_at is not null and r.revoked_at is null
      join public.legal_bundle_version_documents d on d.legal_bundle_version_id = c.legal_bundle_version_id
       and d.module_key in ('withdrawal_right', 'withdrawal_form')
      join public.legal_template_versions v on v.id = d.legal_template_version_id
      join public.withdrawal_information_approved_versions a
        on a.content_sha256 = encode(sha256(convert_to(v.title || E'\n' || v.body, 'UTF8')), 'hex') and a.module_key = d.module_key
     where c.company_id = p_company_id and c.id = any(p_contract_ids) and c.signed_at is not null
       and c.source_type is distinct from 'import' and c.source_type is distinct from 'migration'
       and not d.tenant_customized and d.tenant_legal_override_id is null
       and cardinality(d.unresolved_variables) = 0
       -- A missing company detail leaves a hole in the contact line: not complete.
       and d.rendered_body !~ '\{\{|, ,|: ,|,\s*(\.|\n)'
     group by c.id
    having count(distinct d.module_key) = 2
  ) p
$body$;

create function public.gridex_register_customer_withdrawal_core_v1(
  p_channel text, p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid,
  p_received_at timestamptz, p_details jsonb, p_legal_basis text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $body$
declare
  v_reference text := p_details->>'receiptReference';
  v_portal boolean := p_channel = 'portal';
  v_where text := case when p_channel = 'portal' then 'kundportalen' else 'ångersidan utan inloggning' end;
  v_source text := case when p_channel = 'portal' then 'customer_portal_withdrawal_v1' else 'customer_signing_page_withdrawal_v1' end;
  v_received_on date;
  v_last_day date;
  v_ordinary date;
  v_within jsonb;
  v_proof text;
  v_review text := '';
  v_contract record;
  v_customer record;
  v_open record;
  v_site uuid;
  v_meter uuid;
  v_scenario text;
  v_case_id uuid;
  v_case_attached boolean := false;
  v_task_id uuid;
  v_details jsonb;
  v_record_id uuid;
begin
  if p_company_id is null or p_customer_id is null or p_contract_id is null or p_received_at is null
     or p_channel is null or p_channel not in ('portal', 'signing_page') or (v_portal and p_actor_user_id is null)
     or jsonb_typeof(p_details) is distinct from 'object'
     or coalesce(v_reference, '') !~ '^ANGER-[0-9A-F]{8}$' or p_details->>'channel' is distinct from p_channel then
    raise exception 'portal_withdrawal_invalid_input' using errcode = '22023';
  end if;
  v_received_on := (p_received_at at time zone 'Europe/Stockholm')::date;
  -- The receipt the customer sees and the stored record must name the same day.
  if p_details->>'receivedOn' is distinct from v_received_on::text then
    raise exception 'portal_withdrawal_receipt_day_mismatch' using errcode = '22023';
  end if;
  begin
    v_last_day := nullif(p_details->>'lastWithdrawalDay', '')::date;
  exception when others then
    raise exception 'portal_withdrawal_invalid_input' using errcode = '22023';
  end;

  -- The same lock as the staff withdrawal registration of this contract, so
  -- two presses (also across midnight) and a staff registration are serial.
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || p_contract_id::text, 0));
  perform public.ediel_require_contract_records_available_v1(p_company_id, p_contract_id);

  select c.id, c.status, c.site_id, c.customer_site_id, c.metering_point_id, c.agreement_channel, c.is_distance_agreement,
         c.signed_at, c.withdrawal_deadline_at, c.actual_start_at, c.actual_start_date
    into v_contract
    from public.customer_contracts c
   where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id;
  if not found then raise exception 'portal_withdrawal_contract_not_found' using errcode = 'P0002'; end if;

  -- First press wins: an open withdrawal of the contract answers.
  select r.id, r.occurred_on, r.details into v_open
    from public.customer_legal_records r
   where r.company_id = p_company_id and r.kind = 'withdrawal_request' and r.contract_id = p_contract_id and r.closed_at is null
   order by r.created_at, r.id
   limit 1;
  if found then
    return jsonb_build_object('existing', true, 'recordId', v_open.id, 'occurredOn', v_open.occurred_on, 'details', v_open.details);
  end if;

  if v_contract.status = 'cancelled' then raise exception 'portal_withdrawal_contract_ended' using errcode = '23514'; end if;
  select cu.customer_type, cu.org_number into v_customer
    from public.customers cu where cu.id = p_customer_id and cu.company_id = p_company_id;
  if not found or public.gridex_customer_withdrawal_right_v1(v_customer.customer_type, v_customer.org_number, v_received_on) is null then
    raise exception 'portal_withdrawal_no_withdrawal_right' using errcode = '23514';
  end if;

  -- The caller's last day is the ordinary day 14, moved past weekends and
  -- holidays (lag 1930:173). It may never be earlier than day 14.
  v_ordinary := coalesce((v_contract.signed_at at time zone 'Europe/Stockholm')::date + 14,
    (v_contract.withdrawal_deadline_at at time zone 'Europe/Stockholm')::date);
  if (v_ordinary is null) <> (v_last_day is null)
     or (v_contract.signed_at is not null and v_last_day not between v_ordinary and v_ordinary + 10)
     or (v_contract.signed_at is null and v_last_day not between v_ordinary - 1 and v_ordinary + 10) then
    raise exception 'portal_withdrawal_last_day_mismatch' using errcode = '22023';
  end if;
  v_proof := public.gridex_withdrawal_information_proof_v1(p_company_id, array[p_contract_id])->>(p_contract_id::text);
  if v_last_day is null then
    v_within := 'null'::jsonb;
  elsif v_received_on <= v_last_day then
    v_within := 'true'::jsonb;
  elsif v_proof is not null or v_received_on > (v_last_day + interval '1 year')::date then
    raise exception 'portal_withdrawal_period_passed' using errcode = '23514';
  else
    v_within := 'null'::jsonb;
  end if;
  if v_within = 'null'::jsonb then
    v_review := case when v_last_day is null
      then ' Avtalets tecknandedag är inte registrerad, så ångerfristen kan inte räknas ut.'
      else ' Ångern kom in efter den ordinarie fristens sista dag ' || v_last_day::text || '.' end
      || ' Det är inte visat i systemet att kunden har fått fullständig ångerinformation. Då börjar fristen inte löpa, och kunden kan ha rätt att ångra avtalet upp till ett år längre (lag 2005:59 2 kap. 12 §). Pröva vilken information kunden fick och när.';
  end if;

  v_site := coalesce(v_contract.site_id, v_contract.customer_site_id);
  v_meter := v_contract.metering_point_id;

  -- Attach to the contract's open withdrawal case (for example one staff
  -- registered), so the contract never gets a second open case from here.
  select w.id into v_case_id
    from public.customer_cases w
   where w.company_id = p_company_id and w.customer_id = p_customer_id and w.customer_contract_id = p_contract_id
     and w.case_type = 'withdrawal' and w.status not in ('resolved', 'cancelled', 'closed')
   order by w.created_at, w.id
   limit 1;
  if found then
    v_case_attached := true;
  else
    v_scenario := case
      when v_contract.actual_start_at is not null or v_contract.actual_start_date is not null then 'cannot_stop_switch'
      when exists (
        select 1 from public.supplier_switch_requests s
         where s.company_id = p_company_id and s.customer_id = p_customer_id
           and (s.contract_id = p_contract_id or s.customer_contract_id = p_contract_id) and s.submitted_at is not null
      ) then 'after_prodat_before_start'
      else 'before_prodat_sent'
    end;
    insert into public.customer_cases (
      company_id, customer_id, site_id, metering_point_id, customer_contract_id,
      case_type, status, priority, title, description, reason_category,
      agreement_channel, is_distance_agreement, agreement_created_at, withdrawal_deadline_at, withdrawal_requested_at,
      withdrawal_possible, switch_can_be_stopped, delivery_start_at, withdrawal_scenario,
      cancellation_required, cancellation_status, billing_blocked, billing_manual_review,
      next_action, source, metadata, created_by, updated_by
    ) values (
      p_company_id, p_customer_id, v_site, v_meter, p_contract_id,
      'withdrawal', 'action_required', 'high', 'Ånger mottagen',
      'Ånger via ' || v_where || '. Kvittonummer ' || v_reference || '.' || v_review, 'withdrawal',
      v_contract.agreement_channel, coalesce(v_contract.is_distance_agreement, false), v_contract.signed_at,
      case when v_last_day is not null then ((v_last_day + 1)::timestamp at time zone 'Europe/Stockholm') - interval '1 microsecond' end,
      p_received_at, true, v_scenario <> 'cannot_stop_switch', v_contract.actual_start_at, v_scenario,
      false, case when v_scenario = 'before_prodat_sent' then 'not_required' else 'manual_review' end, false, true,
      'Pröva ångern: kontrollera fristen' || case when v_review <> '' then ' och ångerinformationen' else '' end
        || ', stoppa byte, utskick och fakturering vid behov och besvara kunden.',
      v_source,
      jsonb_build_object('scopeType', 'contract', 'scopeId', p_contract_id, 'decisionType', 'withdrawal', 'receivedChannel', 'web_form',
        'receiptReference', v_reference, 'pendingStaffDecision', true, 'withdrawalInformationProof', v_proof,
        'informationReviewRequired', v_review <> ''),
      p_actor_user_id, p_actor_user_id
    ) returning id into v_case_id;
  end if;

  -- The open follow-up is the hold the switch and start paths already honour.
  select t.id into v_task_id
    from public.customer_operation_tasks t
   where t.company_id = p_company_id and t.customer_id = p_customer_id and t.task_type = 'customer_withdrawal_followup'
     and t.status in ('open', 'in_progress', 'blocked') and t.metadata->>'contractId' = p_contract_id::text
   order by t.created_at, t.id
   limit 1;
  if not found then
    insert into public.customer_operation_tasks (
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata, created_by, updated_by
    ) values (
      p_company_id, p_customer_id, case when v_meter is null then v_site end, v_meter, 'customer_withdrawal_followup', 'open', 'high',
      'Pröva ånger från ' || v_where,
      'Kunden har ångrat avtalet via ' || v_where || '. Nya byten och starter är spärrade tills ångern är prövad.' || v_review,
      jsonb_build_object('scopeType', 'contract', 'scopeId', p_contract_id, 'contractId', p_contract_id, 'customerCaseId', v_case_id,
        'receiptReference', v_reference, 'decisionType', 'withdrawal', 'source', v_source,
        'reasonCategory', 'Ånger mottagen via ' || v_where),
      p_actor_user_id, p_actor_user_id
    ) returning id into v_task_id;
  end if;

  v_details := p_details || jsonb_build_object('customerCaseId', v_case_id::text, 'withinDeadline', v_within);
  v_record_id := public.gridex_record_customer_legal_event_v1(p_company_id, 'withdrawal_request',
    jsonb_build_object('customerId', p_customer_id, 'contractId', p_contract_id, 'occurredOn', v_received_on,
      'details', v_details, 'legalBasis', p_legal_basis),
    p_actor_user_id);

  insert into public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, payload, created_by)
  values (p_company_id, v_case_id, p_customer_id,
    case when v_portal then 'portal_withdrawal_received' else 'signing_page_withdrawal_received' end, 'warning',
    'Kunden ångrade avtalet via ' || v_where || '. Kvittonummer ' || v_reference || '.' || v_review,
    jsonb_build_object('receiptReference', v_reference, 'legalRecordId', v_record_id, 'receivedAt', p_details->'receivedAt',
      'withinDeadline', v_within, 'withdrawalInformationProof', v_proof, 'followUpTaskId', v_task_id, 'attachedToExistingCase', v_case_attached),
    p_actor_user_id);

  return jsonb_build_object('existing', false, 'recordId', v_record_id, 'caseId', v_case_id, 'caseAttached', v_case_attached,
    'taskId', v_task_id, 'occurredOn', v_received_on, 'details', v_details);
end
$body$;

create function public.gridex_register_portal_withdrawal_v2(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid,
  p_received_at timestamptz, p_details jsonb, p_legal_basis text)
returns jsonb language sql security definer set search_path = pg_catalog, pg_temp
as $body$
  select public.gridex_register_customer_withdrawal_core_v1('portal', p_company_id, p_customer_id, p_contract_id, p_actor_user_id,
    p_received_at, p_details, p_legal_basis)
$body$;

create function public.gridex_register_signing_page_withdrawal_v1(
  p_token_hash text, p_received_at timestamptz, p_details jsonb, p_legal_basis text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $body$
declare
  v_link jsonb := public.gridex_resolve_withdrawal_link_v1(p_token_hash);
begin
  -- Company, customer and contract come only from the link, never from the caller.
  if v_link is null then raise exception 'withdrawal_link_not_valid' using errcode = 'P0002'; end if;
  return public.gridex_register_customer_withdrawal_core_v1('signing_page', (v_link->>'companyId')::uuid, (v_link->>'customerId')::uuid,
    (v_link->>'contractId')::uuid, null, p_received_at, p_details, p_legal_basis);
end
$body$;

revoke all on function public.gridex_issue_contract_withdrawal_link_v1(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.gridex_resolve_withdrawal_link_v1(text) from public, anon, authenticated;
revoke all on function public.gridex_withdrawal_information_proof_v1(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.gridex_register_customer_withdrawal_core_v1(text, uuid, uuid, uuid, uuid, timestamptz, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.gridex_register_portal_withdrawal_v2(uuid, uuid, uuid, uuid, timestamptz, jsonb, text) from public, anon, authenticated;
revoke all on function public.gridex_register_signing_page_withdrawal_v1(text, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.gridex_issue_contract_withdrawal_link_v1(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.gridex_resolve_withdrawal_link_v1(text) to service_role;
grant execute on function public.gridex_withdrawal_information_proof_v1(uuid, uuid[]) to service_role;
grant execute on function public.gridex_register_portal_withdrawal_v2(uuid, uuid, uuid, uuid, timestamptz, jsonb, text) to service_role;
grant execute on function public.gridex_register_signing_page_withdrawal_v1(text, timestamptz, jsonb, text) to service_role;
