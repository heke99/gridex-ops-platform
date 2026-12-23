-- En faktura som lämnas till fakturaleverantören i en fil (Nordfin eller annan filexport) blev aldrig utfärdad: den stod kvar
-- som utkast utan utfärdandedatum. Då gick den inte att kreditera, fakturera om, stämma av, återbetala eller visa för kunden.
-- Personalen bekräftar nu att filen är lämnad och mottagen, och då utfärdas filens fakturor i samma transaktion. Avvisar
-- leverantören filen ligger fakturorna kvar som outfärdade och släpps till en ny fil. En fil kan bara få ett av besluten.
-- Migreringen rättar också två saker som gör att en omfakturering kan faktureras: en månad låses inte automatiskt av
-- enbart en omfakturering, och portföljens månadsavräkning följer leveransmånaden.

create function pg_temp.gridex_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'patch_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'patch_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'patch_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

create table public.invoice_export_file_outcomes (
  company_id uuid not null,
  file_id uuid not null,
  outcome text not null check (outcome in ('delivered', 'rejected')),
  occurred_on date not null,
  decided_by uuid not null,
  decided_at timestamptz not null default now(),
  reason text check (char_length(reason) between 5 and 500),
  issued_invoice_ids uuid[] not null default '{}',
  released_item_ids uuid[] not null default '{}',
  released_group_invoice_ids uuid[] not null default '{}',
  mixed_members jsonb not null default '[]'::jsonb,
  short_notice_count integer not null default 0 check (short_notice_count >= 0),
  constraint invoice_export_file_outcomes_pkey primary key (company_id, file_id),
  constraint invoice_export_file_outcomes_file_fk foreign key (company_id, file_id) references public.invoice_export_files (company_id, id),
  constraint invoice_export_file_outcomes_decision check (case outcome
    when 'delivered' then reason is null and released_item_ids = '{}' and released_group_invoice_ids = '{}'
    else reason is not null and issued_invoice_ids = '{}' end)
);
comment on table public.invoice_export_file_outcomes is 'Personalens besked om en fakturafil: lämnad till leverantören (fakturorna är utfärdade) eller avvisad (fakturorna är släppta till en ny fil).';
alter table public.invoice_export_file_outcomes enable row level security;
revoke all on public.invoice_export_file_outcomes from public, anon, authenticated, service_role;
grant select on public.invoice_export_file_outcomes to service_role;

create function gridex_invoice_file_archive.file_outcome_immutable_v1() returns trigger
language plpgsql set search_path = pg_catalog as $body$
begin
  raise exception 'invoice_file_outcome_is_unchangeable' using errcode = '55000';
end
$body$;
revoke all on function gridex_invoice_file_archive.file_outcome_immutable_v1() from public, anon, authenticated, service_role;
create trigger invoice_export_file_outcomes_immutable before update or delete on public.invoice_export_file_outcomes
  for each row execute function gridex_invoice_file_archive.file_outcome_immutable_v1();
create trigger invoice_export_file_outcomes_immutable_truncate before truncate on public.invoice_export_file_outcomes
  for each statement execute function gridex_invoice_file_archive.file_outcome_immutable_v1();

create function gridex_invoice_file_archive.require_file_actor_v1(p_company uuid, p_actor uuid) returns void
language plpgsql set search_path = pg_catalog as $body$
begin
  if auth.role() is distinct from 'service_role' or p_company is null or p_actor is null
    or public.gridex_actor_has_company_permission(p_actor, p_company, 'billing_underlay.export') is not true
    or not exists (select from auth.users u join public.user_profiles p on p.id = u.id
      where u.id = p_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
        and u.email_confirmed_at is not null and p.user_status = 'active') then
    raise exception 'invoice_file_outcome_forbidden' using errcode = '42501';
  end if;
end
$body$;
revoke all on function gridex_invoice_file_archive.require_file_actor_v1(uuid, uuid) from public, anon, authenticated, service_role;

-- De enskilda fakturorna i exakt den här filen, med filens egna uppgifter. Samlingsfakturor är redan utfärdade innan filen skapas.
create function gridex_invoice_file_archive.individual_file_rows_v1(p_file public.invoice_export_files)
returns table (item_id uuid, file_row jsonb)
language sql stable set search_path = pg_catalog as $body$
  select (r.value->>'invoice_export_item_id')::uuid, r.value
  from jsonb_array_elements(p_file.rows) r
  where p_file.preparation_kind is null or r.value->>'kind' = 'individual'
$body$;
revoke all on function gridex_invoice_file_archive.individual_file_rows_v1(public.invoice_export_files) from public, anon, authenticated, service_role;

-- En faktura som skickas med fil får aldrig betalstatus i systemet. Efter en ånger syns den därför varken som betald eller som
-- något att återbetala: personalen får samma uppgift som för en betald samlingsfaktura, att kreditera det kunden inte ska betala.
create function gridex_billing_source.open_withdrawn_file_invoice_tasks_v1(p_company uuid, p_contract uuid) returns void
language plpgsql set search_path = pg_catalog as $body$
declare
  v_case public.customer_cases%rowtype;
  v_settlement text;
  v_decided timestamptz;
  v_actor uuid;
  v_due date;
  v_invoice record;
begin
  select * into v_case from public.customer_cases where id = gridex_billing_source.withdrawal_case_of_contract_v1(p_company, p_contract);
  if v_case.id is null or v_case.metadata->'withdrawalDecision'->>'decision' is distinct from 'valid' then return; end if;
  select s.status, s.decided_at into v_settlement, v_decided from public.customer_withdrawal_settlements s where (s.company_id, s.contract_id) = (p_company, p_contract);
  if v_settlement = 'open' then return; end if;
  v_actor := (v_case.metadata->'withdrawalDecision'->>'decidedBy')::uuid;
  v_due := (coalesce(v_case.withdrawal_requested_at, v_case.created_at) at time zone 'Europe/Stockholm')::date + 14;
  for v_invoice in
    select x.id, x.invoice_number from public.customer_invoices x
    join public.invoice_export_items e on (e.company_id, e.id) = (x.company_id, x.invoice_export_item_id)
    where x.company_id = p_company and x.customer_id = v_case.customer_id and e.provider in ('file_export', 'nordfin') and x.amount_inc_vat > 0
      and x.status in ('issued', 'sent', 'overdue') and x.paid_at is null
      and (v_settlement is distinct from 'charge' or x.created_at <= v_decided)
      and exists (select from gridex_invoice_groups.credit_invoice_contracts_v1(p_company, x.id) k where k.contract_id = p_contract)
      and not exists (select from gridex_invoice_groups.single_credit_notes n where (n.company_id, n.original_invoice_id) = (p_company, x.id))
      and not exists (select from public.customer_operation_tasks t where t.company_id = p_company and t.customer_id = v_case.customer_id
        and t.task_type = 'invoice_correction_manual' and t.status in ('open', 'in_progress', 'blocked') and t.metadata->>'sourceId' = x.id::text)
    order by x.id
  loop
    insert into public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, due_at, metadata, created_by, updated_by)
    values (p_company, v_case.customer_id, 'invoice_correction_manual', 'open', 'high', 'Kreditera efter ånger: faktura ' || coalesce(v_invoice.invoice_number, 'utan nummer'),
      'Kunden har ångrat avtalet. Fakturan är skickad med fakturafil, så systemet vet inte om den är betald. Kreditera det som kunden inte ska betala. '
        || 'Kontrollera hos fakturaleverantören om kunden har betalat. I så fall ska pengarna vara tillbaka hos kunden senast ' || v_due || '.',
      (v_due + 1)::timestamp at time zone 'Europe/Stockholm',
      jsonb_build_object('sourceId', v_invoice.id, 'source', 'withdrawal_decision', 'invoiceNumber', v_invoice.invoice_number, 'contractId', p_contract), v_actor, v_actor);
  end loop;
end
$body$;

create function gridex_billing_source.withdrawn_file_invoices_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog as $body$
begin
  perform gridex_billing_source.open_withdrawn_file_invoice_tasks_v1(new.company_id,
    case when tg_table_name = 'customer_cases' then to_jsonb(new)->>'customer_contract_id' else to_jsonb(new)->>'contract_id' end::uuid);
  return new;
end
$body$;
revoke all on function gridex_billing_source.open_withdrawn_file_invoice_tasks_v1(uuid, uuid), gridex_billing_source.withdrawn_file_invoices_v1()
  from public, anon, authenticated, service_role;
create trigger customer_cases_withdrawn_file_invoices_v1 after update of metadata on public.customer_cases for each row
  when (new.case_type = 'withdrawal' and new.customer_contract_id is not null and new.metadata->'withdrawalDecision'->>'decision' = 'valid'
    and old.metadata->'withdrawalDecision'->>'decision' is distinct from 'valid')
  execute function gridex_billing_source.withdrawn_file_invoices_v1();
create trigger customer_withdrawal_settlements_withdrawn_file_invoices_v1 after update of status on public.customer_withdrawal_settlements for each row
  when (old.status = 'open' and new.status in ('charge', 'none')) execute function gridex_billing_source.withdrawn_file_invoices_v1();

create function gridex_invoice_file_archive.issue_file_invoices_v1(p_file public.invoice_export_files, p_actor uuid, p_sent_at timestamptz)
returns uuid[]
language plpgsql set search_path = pg_catalog as $body$
declare
  v_member record;
  v_item public.invoice_export_items%rowtype;
  v_invoice public.customer_invoices%rowtype;
  v_run public.invoice_export_runs%rowtype;
  v_receipt gridex_invoice_file_archive.receipts%rowtype;
  v_document jsonb;
  v_artifact jsonb;
  v_individual integer := 0;
  v_groups integer := 0;
  v_issued uuid[] := '{}';
  v_runs uuid[] := '{}';
  v_run_id uuid;
  v_event uuid;
  v_event_key text;
  v_invoice_date date;
  v_issued_at timestamptz;
begin
  -- Filens sparade innehåll är det som lämnades: kvittot, kontrollsumman och raderna måste stämma med varandra.
  if p_file.artifact_archive_version = 2 then
    select * into v_receipt from gridex_invoice_file_archive.receipts r where (r.company_id, r.file_id) = (p_file.company_id, p_file.id);
    v_artifact := public.gridex_read_invoice_file_artifact_v2(p_file.company_id, p_file.id, 'json');
    v_document := convert_from(decode(v_artifact->>'bodyBase64', 'base64'), 'UTF8')::jsonb;
    if v_receipt.file_id is null or v_document->'invoices' is distinct from p_file.rows
      or coalesce(v_document->>'file_id', v_document->>'fileId') is distinct from p_file.id::text
      or coalesce(v_document->>'rows_sha256', v_document->>'rowsSha256') is distinct from p_file.rows_sha256
      or coalesce(v_document->>'billing_month', v_document->>'billingMonth') is distinct from p_file.billing_month then
      raise exception 'invoice_file_member_changed' using errcode = '23514';
    end if;
  end if;

  for v_member in select m.item_id, m.file_row from gridex_invoice_file_archive.individual_file_rows_v1(p_file) m order by m.item_id loop
    v_individual := v_individual + 1;
    select * into v_item from public.invoice_export_items i where (i.company_id, i.id) = (p_file.company_id, v_member.item_id) for update;
    select * into v_invoice from public.customer_invoices i where (i.company_id, i.invoice_export_item_id) = (p_file.company_id, v_member.item_id) for update;
    select * into v_run from public.invoice_export_runs r where (r.company_id, r.id) = (p_file.company_id, v_item.export_run_id) for update;
    if v_item.id is null or v_invoice.id is null or v_run.id is null or v_item.export_file_id is distinct from p_file.id
      or v_item.provider is distinct from p_file.provider or v_run.provider is distinct from p_file.provider
      or v_item.environment is distinct from p_file.environment or v_run.environment is distinct from p_file.environment
      or v_run.billing_month is distinct from p_file.billing_month
      or v_invoice.customer_id is distinct from v_item.customer_id or v_invoice.billing_underlay_id is distinct from v_item.billing_underlay_id
      or v_invoice.customer_contract_id is distinct from v_item.customer_contract_id then
      raise exception 'invoice_file_member_changed' using errcode = '23514', detail = coalesce(v_member.file_row->>'invoice_number', v_member.item_id::text);
    end if;
    -- Redan utfärdad (äldre filer, omkörning): ändras aldrig.
    if v_invoice.status in ('issued', 'sent', 'paid', 'overdue', 'credited') and v_invoice.issued_at is not null then
      continue;
    end if;
    if v_invoice.status = 'cancelled' or v_item.status = 'cancelled' then
      raise exception 'invoice_file_member_cancelled' using errcode = '55000', detail = coalesce(v_member.file_row->>'invoice_number', v_member.item_id::text);
    end if;
    if nullif(btrim(v_invoice.invoice_number), '') is null or nullif(v_member.file_row->>'invoice_number', '') is null then
      raise exception 'invoice_file_number_missing' using errcode = '55000';
    end if;
    perform public.ediel_require_invoice_source_copies_available_v1(p_file.company_id, v_item.billing_underlay_id, v_invoice.id, v_item.id);
    if v_invoice.status is distinct from 'draft' or v_invoice.issued_at is not null or v_item.status not in ('pending', 'sent')
      or v_item.provider_invoice_guid is not null or v_item.provider_invoice_id is not null
      or v_item.metadata#>>'{approval,status}' is distinct from 'approved'
      or v_item.metadata->'approval' is distinct from v_invoice.metadata->'approval'
      or v_item.metadata#>>'{approval,calculation_snapshot_sha256}' is distinct from v_invoice.calculation_snapshot_sha256
      or (v_receipt.file_id is not null and not exists (select from jsonb_array_elements(v_receipt.selection) s
        where s.value->>'itemId' = v_item.id::text and s.value->>'reviewHash' = v_item.metadata#>>'{approval,review_hash}'
          and s.value->>'approvedAt' = v_item.metadata#>>'{approval,approved_at}' and s.value->>'approvedBy' = v_item.metadata#>>'{approval,approved_by}'))
      or v_member.file_row->>'invoice_number' is distinct from v_invoice.invoice_number
      or (v_member.file_row->>'amount_inc_vat')::numeric is distinct from round(v_invoice.amount_inc_vat, 2)
      or v_member.file_row->>'currency' is distinct from v_invoice.currency
      or coalesce(v_member.file_row->>'invoice_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(v_member.file_row->>'due_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'invoice_file_member_changed' using errcode = '23514', detail = v_invoice.invoice_number;
    end if;

    -- Utfärdandedatumet är fakturadatumet som står i filen och på kundens faktura.
    v_invoice_date := (v_member.file_row->>'invoice_date')::date;
    v_issued_at := case when (p_file.created_at at time zone 'Europe/Stockholm')::date = v_invoice_date then p_file.created_at
      else (v_invoice_date + time '12:00') at time zone 'Europe/Stockholm' end;
    if v_item.status = 'pending' then
      update public.invoice_export_items set status = 'sent', provider_status = 'file_delivered', sent_at = p_sent_at, last_attempt_at = p_sent_at,
        attempt_count = v_item.attempt_count + 1, next_retry_at = null, error_code = null, error_payload = '{}', updated_at = now()
      where (company_id, id) = (p_file.company_id, v_item.id);
      insert into public.invoice_export_attempts (company_id, invoice_export_item_id, export_run_id, attempt_no, idempotency_key, request_hash, outcome, started_at, finished_at)
      values (p_file.company_id, v_item.id, v_run.id, v_item.attempt_count + 1, 'file:' || p_file.id::text, p_file.rows_sha256, 'sent', p_sent_at, now());
    end if;
    update public.customer_invoices set status = 'sent', issued_at = v_issued_at, due_date = (v_member.file_row->>'due_date')::date, updated_at = now()
    where (company_id, id) = (p_file.company_id, v_invoice.id) and status = 'draft';
    update public.billing_export_run_items set status = 'sent', export_status = 'sent', sent_at = p_sent_at, failed_at = null, last_error = null, updated_at = now()
    where (company_id, id) = (p_file.company_id, v_item.id) and export_status not in ('sent', 'acknowledged');

    v_event_key := 'invoice-sent:' || v_item.id::text || ':file:' || p_file.id::text;
    if not exists (select from public.domain_events e where e.idempotency_key = v_event_key) then
      insert into public.domain_events (company_id, event_type, aggregate_type, aggregate_id, subject_customer_id, actor_user_id, source, idempotency_key, payload)
      values (p_file.company_id, 'invoice.sent', 'invoice_export_item', v_item.id::text, v_item.customer_id, p_actor, 'invoice_file_delivered_v1', v_event_key,
        jsonb_build_object('invoice_file_id', p_file.id, 'billing_month', p_file.billing_month, 'amount_inc_vat', v_invoice.amount_inc_vat,
          'due_date', v_member.file_row->>'due_date'))
      returning id into v_event;
      insert into public.event_outbox (company_id, domain_event_id, destination_type, destination_key, status, max_attempts, payload)
      values (p_file.company_id, v_event, 'webhook', 'webhook_fanout_v1', 'queued', 12,
        jsonb_build_object('event_type', 'invoice.sent', 'aggregate_type', 'invoice_export_item', 'aggregate_id', v_item.id::text));
    end if;
    -- Kunden kan ha ångrat avtalet medan filen låg hos leverantören.
    perform gridex_billing_source.open_withdrawn_file_invoice_tasks_v1(p_file.company_id, v_invoice.customer_contract_id);
    v_issued := v_issued || v_invoice.id;
    if not v_run.id = any (v_runs) then v_runs := v_runs || v_run.id; end if;
  end loop;

  if p_file.preparation_kind is not null then
    select count(*) into v_groups from gridex_invoice_file_archive.mixed_members m
    where (m.company_id, m.file_id) = (p_file.company_id, p_file.id) and m.group_invoice_id is not null;
  end if;
  if v_individual + v_groups <> p_file.row_count then
    raise exception 'invoice_file_member_changed' using errcode = '23514';
  end if;

  foreach v_run_id in array v_runs loop
    update public.invoice_export_runs r set sent_items = done.sent, failed_items = done.failed, status = case when done.complete then 'sent' else r.status end,
      started_at = coalesce(r.started_at, p_sent_at), finished_at = case when done.complete then now() else r.finished_at end, updated_at = now()
    from (select count(*) filter (where i.status in ('sent', 'credited')) as sent, count(*) filter (where i.status in ('failed', 'rejected', 'configuration_error')) as failed,
        bool_and(i.status in ('sent', 'credited')) as complete
      from public.invoice_export_items i where (i.company_id, i.export_run_id) = (p_file.company_id, v_run_id)) done
    where (r.company_id, r.id) = (p_file.company_id, v_run_id);
    if exists (select from public.billing_export_runs r where (r.company_id, r.id) = (p_file.company_id, v_run_id)) then
      perform public.gridex_refresh_billing_export_run(p_file.company_id, v_run_id);
    end if;
  end loop;
  return v_issued;
end
$body$;
revoke all on function gridex_invoice_file_archive.issue_file_invoices_v1(public.invoice_export_files, uuid, timestamptz) from public, anon, authenticated, service_role;

-- Filen, låst för beslut i samma ordning som när den skapas och hämtas.
create function gridex_invoice_file_archive.lock_file_for_outcome_v1(p_company uuid, p_file uuid) returns public.invoice_export_files
language plpgsql set search_path = pg_catalog as $body$
declare
  v_file public.invoice_export_files%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('invoice-file-transfer:' || p_company::text || ':' || p_file::text, 0));
  select * into v_file from public.invoice_export_files f where (f.company_id, f.id) = (p_company, p_file);
  if not found then raise exception 'invoice_file_not_found' using errcode = 'P0002'; end if;
  begin
    lock table public.customer_invoices, public.invoice_export_items in row exclusive mode nowait;
  exception when lock_not_available then
    raise exception 'invoice_file_finance_lock_busy' using errcode = '55P03';
  end;
  perform from public.companies c where c.id = p_company for update;
  return v_file;
end
$body$;
revoke all on function gridex_invoice_file_archive.lock_file_for_outcome_v1(uuid, uuid) from public, anon, authenticated, service_role;

create function gridex_invoice_file_archive.file_outcome_receipt_v1(p_company uuid, p_file uuid, p_replayed boolean) returns jsonb
language sql stable set search_path = pg_catalog as $body$
  select jsonb_build_object('fileId', o.file_id, 'outcome', o.outcome, 'occurredOn', o.occurred_on, 'issuedCount', cardinality(o.issued_invoice_ids),
    'releasedCount', cardinality(o.released_item_ids) + cardinality(o.released_group_invoice_ids), 'shortNoticeCount', o.short_notice_count, 'replayed', p_replayed)
  from public.invoice_export_file_outcomes o where (o.company_id, o.file_id) = (p_company, p_file)
$body$;
revoke all on function gridex_invoice_file_archive.file_outcome_receipt_v1(uuid, uuid, boolean) from public, anon, authenticated, service_role;

create function public.gridex_confirm_invoice_file_delivered_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid, p_delivered_on date) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $body$
declare
  v_today constant date := (now() at time zone 'Europe/Stockholm')::date;
  v_file public.invoice_export_files%rowtype;
  v_outcome text;
  v_sent_at timestamptz;
  v_issued uuid[];
  v_short integer;
begin
  perform gridex_invoice_file_archive.require_file_actor_v1(p_company_id, p_actor_user_id);
  v_file := gridex_invoice_file_archive.lock_file_for_outcome_v1(p_company_id, p_file_id);
  select o.outcome into v_outcome from public.invoice_export_file_outcomes o where (o.company_id, o.file_id) = (p_company_id, p_file_id);
  if v_outcome = 'delivered' then return gridex_invoice_file_archive.file_outcome_receipt_v1(p_company_id, p_file_id, true); end if;
  if v_outcome = 'rejected' then raise exception 'invoice_file_rejected' using errcode = '55000'; end if;
  if exists (select from public.invoice_export_file_stops s where (s.company_id, s.file_id) = (p_company_id, p_file_id)) then
    raise exception 'invoice_file_stopped' using errcode = '55000';
  end if;
  if p_delivered_on is null or p_delivered_on > v_today or p_delivered_on < (v_file.created_at at time zone 'Europe/Stockholm')::date then
    raise exception 'invoice_file_delivery_date_invalid' using errcode = '22023';
  end if;
  -- Hämtningar loggas. En fil som aldrig har hämtats kan inte ha lämnats. Äldre filer skapades innan hämtningen loggades.
  if v_file.handoff_phase = 'created'
    and not exists (select from public.invoice_export_file_transfers t where (t.company_id, t.file_id) = (p_company_id, p_file_id)) then
    raise exception 'invoice_file_not_downloaded' using errcode = '55000';
  end if;
  v_sent_at := case when p_delivered_on = v_today then now()
    else greatest(v_file.created_at, (p_delivered_on + time '12:00') at time zone 'Europe/Stockholm') end;
  v_issued := gridex_invoice_file_archive.issue_file_invoices_v1(v_file, p_actor_user_id, v_sent_at);
  -- Betaltiden räknas från dagen fakturan skickas. Skickades filen senare än fakturadatumet kan den ha blivit för kort.
  select count(*) into v_short from gridex_invoice_file_archive.individual_file_rows_v1(v_file) m
  join public.customer_invoices i on (i.company_id, i.invoice_export_item_id) = (p_company_id, m.item_id)
  where i.id = any (v_issued) and (m.file_row->>'due_date')::date < p_delivered_on + 20;
  insert into public.invoice_export_file_outcomes (company_id, file_id, outcome, occurred_on, decided_by, issued_invoice_ids, short_notice_count)
  values (p_company_id, p_file_id, 'delivered', p_delivered_on, p_actor_user_id, v_issued, v_short);
  update gridex_invoice_file_archive.period_reconciliations set reason = null, updated_at = clock_timestamp()
  where (company_id, file_id) = (p_company_id, p_file_id) and status = 'pending' and reason = 'awaiting_verified_handoff';
  perform public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id, 'invoice_export_file.delivered',
    jsonb_build_object('delivered_on', p_delivered_on, 'issued_count', cardinality(v_issued), 'short_notice_count', v_short, 'rows_sha256', v_file.rows_sha256,
      'provider', v_file.provider, 'environment', v_file.environment, 'issued_invoice_ids', to_jsonb(v_issued)));
  return gridex_invoice_file_archive.file_outcome_receipt_v1(p_company_id, p_file_id, false);
end
$body$;

create function public.gridex_reject_invoice_file_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $body$
declare
  v_reason constant text := nullif(btrim(p_reason), '');
  v_file public.invoice_export_files%rowtype;
  v_outcome text;
  v_member record;
  v_items uuid[] := '{}';
  v_groups uuid[] := '{}';
  v_members jsonb := '[]'::jsonb;
begin
  perform gridex_invoice_file_archive.require_file_actor_v1(p_company_id, p_actor_user_id);
  if v_reason is null or char_length(v_reason) not between 5 and 500 then
    raise exception 'invoice_file_reject_reason_required' using errcode = '22023';
  end if;
  v_file := gridex_invoice_file_archive.lock_file_for_outcome_v1(p_company_id, p_file_id);
  select o.outcome into v_outcome from public.invoice_export_file_outcomes o where (o.company_id, o.file_id) = (p_company_id, p_file_id);
  if v_outcome = 'rejected' then return gridex_invoice_file_archive.file_outcome_receipt_v1(p_company_id, p_file_id, true); end if;
  if v_outcome = 'delivered' then raise exception 'invoice_file_already_delivered' using errcode = '55000'; end if;
  if exists (select from public.invoice_export_file_stops s where (s.company_id, s.file_id) = (p_company_id, p_file_id)) then
    raise exception 'invoice_file_stopped' using errcode = '55000';
  end if;
  perform from public.invoice_export_items i where i.company_id = p_company_id
    and i.id in (select m.item_id from gridex_invoice_file_archive.individual_file_rows_v1(v_file) m) order by i.id for update;
  perform from public.customer_invoices c where c.company_id = p_company_id
    and c.invoice_export_item_id in (select m.item_id from gridex_invoice_file_archive.individual_file_rows_v1(v_file) m) order by c.id for update;
  for v_member in
    select m.item_id, i.status, i.export_file_id, c.status as invoice_status, c.issued_at
    from gridex_invoice_file_archive.individual_file_rows_v1(v_file) m
    left join public.invoice_export_items i on (i.company_id, i.id) = (p_company_id, m.item_id)
    left join public.customer_invoices c on (c.company_id, c.invoice_export_item_id) = (p_company_id, m.item_id)
    order by m.item_id
  loop
    -- En makulerad faktura ligger kvar som makulerad. En utfärdad faktura får aldrig gå tillbaka till utkast.
    if v_member.invoice_status = 'cancelled' or v_member.status = 'cancelled' then continue; end if;
    if v_member.issued_at is not null or v_member.status is distinct from 'pending' or v_member.invoice_status is distinct from 'draft' then
      raise exception 'invoice_file_already_delivered' using errcode = '55000';
    end if;
    if v_member.export_file_id is distinct from p_file_id then
      raise exception 'invoice_file_member_changed' using errcode = '23514', detail = v_member.item_id::text;
    end if;
    update public.invoice_export_items set export_file_id = null, provider_status = 'file_rejected', updated_at = now()
    where (company_id, id) = (p_company_id, v_member.item_id);
    v_items := v_items || v_member.item_id;
  end loop;
  if v_file.preparation_kind is not null then
    select coalesce(array_agg(m.group_invoice_id order by m.position) filter (where m.group_invoice_id is not null), '{}'),
      coalesce(jsonb_agg(jsonb_build_object('position', m.position, 'itemId', m.item_id, 'groupInvoiceId', m.group_invoice_id) order by m.position), '[]'::jsonb)
    into v_groups, v_members from gridex_invoice_file_archive.mixed_members m where (m.company_id, m.file_id) = (p_company_id, p_file_id);
    delete from gridex_invoice_file_archive.mixed_members where (company_id, file_id) = (p_company_id, p_file_id);
  end if;
  insert into public.invoice_export_file_outcomes (company_id, file_id, outcome, occurred_on, decided_by, reason, released_item_ids, released_group_invoice_ids, mixed_members)
  values (p_company_id, p_file_id, 'rejected', (now() at time zone 'Europe/Stockholm')::date, p_actor_user_id, v_reason, v_items, v_groups, v_members);
  perform public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id, 'invoice_export_file.rejected',
    jsonb_build_object('reason', v_reason, 'released_item_count', cardinality(v_items), 'released_group_count', cardinality(v_groups)));
  return gridex_invoice_file_archive.file_outcome_receipt_v1(p_company_id, p_file_id, false);
end
$body$;

-- Äldre filer där överlämningen redan är bokförd (posten är skickad med filen) men fakturan blev kvar som utkast. En fil som
-- bara har hämtats räknas inte: den bekräftar personalen.
create function public.gridex_repair_delivered_invoice_files_v1(p_limit integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $body$
declare
  v_target record;
  v_file public.invoice_export_files%rowtype;
  v_issued uuid[];
  v_files integer := 0;
  v_invoices integer := 0;
  v_failed jsonb := '[]'::jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'invoice_file_outcome_forbidden' using errcode = '42501'; end if;
  for v_target in
    select i.company_id, i.export_file_id, min(i.sent_at) as sent_at
    from public.invoice_export_items i
    join public.customer_invoices c on (c.company_id, c.invoice_export_item_id) = (i.company_id, i.id)
    where i.export_file_id is not null and i.provider in ('file_export', 'nordfin') and i.status = 'sent' and i.sent_at is not null
      and c.status = 'draft' and c.issued_at is null
    group by i.company_id, i.export_file_id order by min(i.sent_at), i.export_file_id
    limit greatest(1, least(coalesce(p_limit, 10), 50))
  loop
    begin
      v_file := gridex_invoice_file_archive.lock_file_for_outcome_v1(v_target.company_id, v_target.export_file_id);
      -- Enbart de poster som redan är bokförda som skickade; en fil med väntande poster väntar på personalens besked.
      if exists (select from gridex_invoice_file_archive.individual_file_rows_v1(v_file) m
          join public.invoice_export_items i on (i.company_id, i.id) = (v_file.company_id, m.item_id) where i.status = 'pending') then
        raise exception 'invoice_file_member_changed' using errcode = '23514';
      end if;
      v_issued := gridex_invoice_file_archive.issue_file_invoices_v1(v_file, v_file.created_by, v_target.sent_at);
      perform public.gridex_invoice_export_hold_audit_v1(v_file.company_id, null, 'invoice_export_file', v_file.id, 'invoice_export_file.invoices_issued_afterwards',
        jsonb_build_object('issued_invoice_ids', to_jsonb(v_issued), 'sent_at', v_target.sent_at));
      v_files := v_files + 1;
      v_invoices := v_invoices + cardinality(v_issued);
    exception when others then
      v_failed := v_failed || jsonb_build_object('fileId', v_target.export_file_id, 'code', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('files', v_files, 'invoices', v_invoices, 'failed', v_failed);
end
$body$;

do $grants$
declare
  v_signature text;
begin
  foreach v_signature in array array['public.gridex_confirm_invoice_file_delivered_v1(uuid, uuid, uuid, date)',
    'public.gridex_reject_invoice_file_v1(uuid, uuid, uuid, text)', 'public.gridex_repair_delivered_invoice_files_v1(integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', v_signature);
    execute format('grant execute on function %s to service_role', v_signature);
  end loop;
end
$grants$;

-- En avvisad fil lämnas aldrig ut igen: dess fakturor kan redan ligga i en ny fil.
select pg_temp.gridex_patch_v1('public.gridex_begin_invoice_file_transfer_v1(uuid,uuid,uuid)',
  array[$r$  SELECT * INTO v_stop FROM public.invoice_export_file_stops WHERE company_id = p_company_id AND file_id = p_file_id;
$r$],
  array[$r$  IF EXISTS (SELECT FROM public.invoice_export_file_outcomes o WHERE o.company_id = p_company_id AND o.file_id = p_file_id AND o.outcome = 'rejected') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'invoice_file_rejected';
  END IF;
  SELECT * INTO v_stop FROM public.invoice_export_file_stops WHERE company_id = p_company_id AND file_id = p_file_id;
$r$]);

-- Fakturanumret ska stå i filen också för andra leverantörer än Nordfin när bolaget har en egen nummerserie.
select pg_temp.gridex_patch_v1('public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)',
  array[$r$company.invoice_export_target_system IS DISTINCT FROM 'nordfin' OR$r$, $r$item.provider<>'nordfin'$r$,
    $r$      IF series IS NULL THEN
        RAISE EXCEPTION$r$, $r$'provider','nordfin','environment'$r$],
  array[$r$coalesce(company.invoice_export_target_system,'') NOT IN ('nordfin','file_export') OR$r$, $r$item.provider<>company.invoice_export_target_system$r$,
    $r$      IF series IS NULL AND company.invoice_export_target_system='file_export' THEN
        RETURN jsonb_build_object('issued','[]'::jsonb,'existing',existing);
      END IF;
      IF series IS NULL THEN
        RAISE EXCEPTION$r$, $r$'provider',company.invoice_export_target_system,'environment'$r$]);

-- Får månaden låsas automatiskt? Aldrig innan den är slut, och aldrig medan en levererad anläggning saknar månadens ordinarie
-- underlag. Ett ersatt underlag (20261223820000) räknas inte, och en omfakturering eller avstämning av en annan månad är inte månadens underlag.
create function gridex_billing_source.month_may_lock_automatically_v1(p_company uuid, p_month text) returns boolean
language sql stable set search_path = pg_catalog as $body$
  with month as (select (p_month || '-01')::date as first_day, ((p_month || '-01')::date + interval '1 month')::date as next_month),
  ordinary as (select u.customer_id, u.metering_point_id from public.billing_underlays u
    where u.company_id = p_company and u.underlay_year = left(p_month, 4)::integer and u.underlay_month = right(p_month, 2)::integer
      and u.billing_block_reason is distinct from 'billing_underlay_replaced'
      and not coalesce(u.payload ?| array['rebill_of', 'rebilled_month', 'reconciliation_of', 'reconciled_month'], false))
  select month.next_month <= (now() at time zone 'Europe/Stockholm')::date and exists (select from ordinary)
    and not exists (select from public.customer_supply_periods p
      where p.company_id = p_company and p.status in ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
        and coalesce(p.actual_start_date, p.start_date) < month.next_month
        and (coalesce(p.actual_end_date, p.end_date) is null and p.status <> 'ended' or coalesce(p.actual_end_date, p.end_date) > month.first_day)
        and coalesce(p.actual_end_date, p.end_date, month.next_month) > coalesce(p.actual_start_date, p.start_date)
        and not exists (select from ordinary o where o.customer_id = p.customer_id and o.metering_point_id = p.metering_point_id))
  from month
$body$;
revoke all on function gridex_billing_source.month_may_lock_automatically_v1(uuid, text) from public, anon, authenticated, service_role;

select pg_temp.gridex_patch_v1('public.gridex_reconcile_invoice_export_period_v1(uuid,uuid)',
  array[$r$f.id=p_file_id AND f.handoff_phase='created') THEN$r$,
    $r$ ELSIF NOT EXISTS(SELECT FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.underlay_year=v_year AND b.underlay_month=v_month AND b.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced')
$r$],
  array[$r$f.id=p_file_id AND f.handoff_phase='created'
   AND NOT EXISTS (SELECT FROM public.invoice_export_file_outcomes o WHERE o.company_id=f.company_id AND o.file_id=f.id AND o.outcome='delivered')) THEN$r$,
    $r$ ELSIF NOT gridex_billing_source.month_may_lock_automatically_v1(p_company_id,v_job.billing_month)
$r$]);
select pg_temp.gridex_patch_v1('public.gridex_list_due_invoice_export_period_reconciliations_v1(integer)',
  array[$r$f.handoff_phase='legacy_unverified' AND$r$],
  array[$r$(f.handoff_phase='legacy_unverified' OR EXISTS (SELECT FROM public.invoice_export_file_outcomes o
     WHERE o.company_id=f.company_id AND o.file_id=f.id AND o.outcome='delivered')) AND$r$]);
select pg_temp.gridex_patch_v1('public.gridex_reconcile_invoice_dispatch_period_v1(uuid,text)',
  array[$r$    ELSIF NOT EXISTS (SELECT FROM public.billing_underlays u WHERE u.company_id = p_company
         AND u.underlay_year = year_number AND u.underlay_month = month_number AND u.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced')
$r$],
  array[$r$    ELSIF NOT gridex_billing_source.month_may_lock_automatically_v1(p_company, p_month)
$r$]);

drop function pg_temp.gridex_patch_v1(text, text[], text[]);
