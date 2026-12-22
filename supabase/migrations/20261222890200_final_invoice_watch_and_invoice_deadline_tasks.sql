-- N32 and N26 (alarm part): statutory invoice deadlines are watched until an invoice really has been issued.
--
-- 1. The six-week watch for the final invoice (ellagen 9 kap. 13 §, from 2027 elmarknadslagen 12 kap.) was closed as soon
--    as staff marked the task "Slutfaktura" done or cancelled, whether or not an invoice existed. It is now closed only
--    when an issued invoice of the same company and customer covers the last billing day at the same metering point (or
--    contract), or when the supply end itself has been retracted. Issuing the invoice closes the watch by itself.
-- 2. gridex_invoice_cadence_candidates_v1 lists current deliveries with their latest issued invoice, so the daily control
--    (lib/billing/invoiceDeadlineControl.ts) can find those that are about to pass the statutory invoicing interval.
-- 3. gridex_open_invoice_deadline_tasks_v1 opens one task per deadline. It is idempotent and writes only tasks.
--
-- Forward only. Watches already closed are not reopened. No table, policy or grant to a signed-in user is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.gridex_final_invoice_is_issued_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_metering_point_id uuid, p_last_billing_day date
) returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $body$
  select exists (
    select from public.customer_invoices i
      left join public.billing_underlays u on u.id = i.billing_underlay_id and u.company_id = i.company_id
      left join public.invoice_export_items e on e.id = i.invoice_export_item_id and e.company_id = i.company_id
     where i.company_id = p_company_id and i.customer_id = p_customer_id
       and i.status in ('issued', 'sent', 'paid', 'overdue', 'credited')
       and i.period_start <= p_last_billing_day and i.period_end >= p_last_billing_day
       -- An invoice in the test environment is not issued to the customer.
       and e.environment is distinct from 'test'
       and case when p_metering_point_id is not null then u.metering_point_id = p_metering_point_id
                when p_contract_id is not null then coalesce(i.customer_contract_id, i.contract_id) = p_contract_id
                else false end)
$body$;

-- Whether a stored watch is fulfilled. Watches opened before this migration lack lastBillingDay; the task of the same
-- supply end then says which day is the last one billed.
create function public.gridex_final_invoice_watch_is_fulfilled_v1(p_watch public.customer_legal_records)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $body$
  select public.gridex_final_invoice_is_issued_v1(p_watch.company_id, p_watch.customer_id, p_watch.contract_id, p_watch.metering_point_id, coalesce(
    case when pg_input_is_valid(p_watch.details->>'lastBillingDay', 'date') then (p_watch.details->>'lastBillingDay')::date end,
    (select min(case when pg_input_is_valid(t.metadata->>'last_billing_day', 'date') then (t.metadata->>'last_billing_day')::date end)
       from public.customer_operation_tasks t
      where t.company_id = p_watch.company_id and t.customer_id = p_watch.customer_id and t.task_type = 'final_invoice_pending'
        and t.metering_point_id is not distinct from p_watch.metering_point_id and t.metadata->>'supply_end_date' = p_watch.occurred_on::text),
    p_watch.occurred_on))
$body$;

create or replace function public.gridex_final_invoice_watch_from_task_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  v_end date;
  v_last_day date;
  v_contract uuid;
begin
  if new.task_type is distinct from 'final_invoice_pending' or new.company_id is null or new.customer_id is null then
    return new;
  end if;
  begin
    v_end := (new.metadata->>'supply_end_date')::date;
    v_contract := nullif(new.metadata->>'contract_id', '')::uuid;
    v_last_day := coalesce(nullif(new.metadata->>'last_billing_day', '')::date, v_end);
  exception when others then v_end := null;
  end;
  if tg_op = 'INSERT' then
    if v_end is null then return new; end if;
    if not exists (select 1 from public.customer_legal_records r
                    where r.company_id = new.company_id and r.customer_id = new.customer_id and r.kind = 'final_invoice_watch'
                      and r.occurred_on = v_end and r.contract_id is not distinct from v_contract
                      and r.metering_point_id is not distinct from new.metering_point_id) then
      insert into public.customer_legal_records (company_id, customer_id, contract_id, metering_point_id, kind, occurred_on, due_by, details, legal_basis)
      values (new.company_id, new.customer_id, v_contract, new.metering_point_id, 'final_invoice_watch', v_end, v_end + 42,
              jsonb_build_object('supplyEndedOn', v_end, 'lastBillingDay', v_last_day),
              case when v_end < date '2027-01-01' then 'Ellagen (1997:857) 9 kap. 13 §' else 'SFS 2026:1281 12 kap. 9 §' end);
    end if;
  elsif new.status in ('completed', 'done', 'closed', 'resolved', 'cancelled') and old.status is distinct from new.status then
    update public.customer_legal_records r set closed_at = statement_timestamp()
     where r.company_id = new.company_id and r.customer_id = new.customer_id and r.kind = 'final_invoice_watch'
       and r.contract_id is not distinct from v_contract and r.occurred_on = v_end
       and (r.metering_point_id is null or r.metering_point_id is not distinct from new.metering_point_id)
       and r.closed_at is null
       and (public.gridex_final_invoice_is_issued_v1(new.company_id, new.customer_id, v_contract, new.metering_point_id, v_last_day)
         or case when pg_input_is_valid(new.metadata->>'source_end_message_id', 'uuid') and pg_input_is_valid(new.metadata->>'supply_period_id', 'uuid')
              then gridex_received_sources.supply_end_retracted_v1(new.company_id, new.customer_id, new.metering_point_id,
                (new.metadata->>'source_end_message_id')::uuid, (new.metadata->>'supply_period_id')::uuid,
                new.metadata->>'market_state_version', new.metadata->>'market_end_at')
              else false end);
  end if;
  return new;
end;
$body$;

-- An issued invoice closes the watches it fulfils, and the reminders that belong to them.
create function public.gridex_final_invoice_watch_from_invoice_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if new.company_id is null or new.customer_id is null
     or new.status not in ('issued', 'sent', 'paid', 'overdue') or (tg_op = 'UPDATE' and old.status is not distinct from new.status) then
    return new;
  end if;
  with fulfilled as (
    update public.customer_legal_records r set closed_at = statement_timestamp()
     where r.company_id = new.company_id and r.customer_id = new.customer_id and r.kind = 'final_invoice_watch' and r.closed_at is null
       and public.gridex_final_invoice_watch_is_fulfilled_v1(r)
    returning r.id
  )
  update public.customer_operation_tasks t set status = 'done', resolved_at = statement_timestamp(), updated_at = statement_timestamp()
    from fulfilled f
   where t.company_id = new.company_id and t.task_type = 'invoice_deadline' and t.metadata->>'deadline_key' = 'final:' || f.id::text
     and t.status in ('open', 'in_progress', 'blocked');
  return new;
end;
$body$;

create trigger customer_invoices_final_invoice_watch after insert or update of status on public.customer_invoices
  for each row execute function public.gridex_final_invoice_watch_from_invoice_v1();

-- One reminder per deadline, also when two runs overlap.
create unique index customer_operation_tasks_invoice_deadline_uidx on public.customer_operation_tasks
  (company_id, (metadata->>'deadline_key')) where task_type = 'invoice_deadline';

create function public.gridex_invoice_cadence_candidates_v1(p_company_id uuid, p_today date)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if p_company_id is null or p_today is null then
    raise exception 'invoice_deadline_scope_required' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('supply_period_id', c.id, 'customer_id', c.customer_id, 'metering_point_id', c.metering_point_id,
             'contract_id', c.contract_id, 'delivery_start', c.delivery_start, 'last_issued_on', c.last_issued_on,
             'consumer', c.consumer) order by c.id)
      from (
        select p.id, p.customer_id, p.metering_point_id, coalesce(p.customer_contract_id, p.contract_id) as contract_id,
               coalesce(p.actual_start_date, p.start_date) as delivery_start, invoice.issued_on as last_issued_on,
               customer.customer_type is distinct from 'business' as consumer
          from public.customer_supply_periods p
          join public.customers customer on customer.id = p.customer_id and customer.company_id = p.company_id
          left join lateral (
            select max((i.issued_at at time zone 'Europe/Stockholm')::date) as issued_on
              from public.customer_invoices i
              join public.billing_underlays u on u.id = i.billing_underlay_id and u.company_id = i.company_id
              left join public.invoice_export_items e on e.id = i.invoice_export_item_id and e.company_id = i.company_id
             where i.company_id = p.company_id and i.customer_id = p.customer_id and u.metering_point_id = p.metering_point_id
               and i.status in ('issued', 'sent', 'paid', 'overdue', 'credited') and e.environment is distinct from 'test'
          ) invoice on true
         where p.company_id = p_company_id and p.status in ('active', 'confirmed_by_grid_owner')
           and coalesce(p.actual_start_date, p.start_date) <= p_today
           -- An ended delivery is watched by the final invoice instead.
           and coalesce(p.actual_end_date, p.end_date, p_today) >= p_today
           and greatest(coalesce(p.actual_start_date, p.start_date), coalesce(invoice.issued_on, '-infinity'::date)) <= p_today - 60
      ) c), '[]'::jsonb);
end;
$body$;

create function public.gridex_open_invoice_deadline_tasks_v1(p_company_id uuid, p_today date, p_cadence jsonb)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  v_created integer;
  v_more integer;
begin
  if p_company_id is null or p_today is null or jsonb_typeof(p_cadence) is distinct from 'array' then
    raise exception 'invoice_deadline_scope_required' using errcode = '22023';
  end if;
  -- Final invoices whose six weeks end within fourteen days, or have passed. due_at is the start of the following Swedish day.
  insert into public.customer_operation_tasks (company_id, customer_id, metering_point_id, task_type, status, priority, title, description, due_at, metadata)
  select r.company_id, r.customer_id, r.metering_point_id, 'invoice_deadline', 'open', 'critical', 'Slutfakturan är inte utfärdad',
         'Leveransen upphörde ' || to_char(r.occurred_on, 'YYYY-MM-DD') || '. Slutfakturan ska enligt lag vara hos kunden senast '
           || to_char(r.due_by, 'YYYY-MM-DD') || '. Kontrollera slutavläsningen och utfärda fakturan.',
         (r.due_by + 1)::timestamp at time zone 'Europe/Stockholm',
         jsonb_build_object('deadline_key', 'final:' || r.id::text, 'last_day', r.due_by, 'kind', 'final_invoice')
    from public.customer_legal_records r
   where r.company_id = p_company_id and r.kind = 'final_invoice_watch' and r.closed_at is null
     and r.due_by is not null and r.due_by <= p_today + 14
     and not public.gridex_final_invoice_watch_is_fulfilled_v1(r)
  on conflict (company_id, (metadata->>'deadline_key')) where task_type = 'invoice_deadline' do nothing;
  get diagnostics v_created = row_count;

  -- Deliveries without an invoice within the statutory interval. Only this company's own supply periods are accepted.
  insert into public.customer_operation_tasks (company_id, customer_id, metering_point_id, task_type, status, priority, title, description, due_at, metadata)
  select p.company_id, p.customer_id, p.metering_point_id, 'invoice_deadline', 'open', 'high', 'Fakturan dröjer',
         'Ingen faktura har utfärdats för anläggningen sedan ' || (x.item->>'window_start') || '. Enligt lag ska kunden få en faktura senast '
           || (x.item->>'last_day') || '. Kontrollera mätvärden och fakturaunderlag.',
         ((x.item->>'last_day')::date + 1)::timestamp at time zone 'Europe/Stockholm',
         jsonb_build_object('deadline_key', 'cadence:' || p.id::text || ':' || (x.item->>'window_start'),
           'last_day', x.item->>'last_day', 'kind', 'invoice_cadence', 'supply_period_id', p.id)
    from jsonb_array_elements(p_cadence) x(item)
    join public.customer_supply_periods p on p.id = (x.item->>'supply_period_id')::uuid and p.company_id = p_company_id
   where x.item->>'window_start' ~ '^\d{4}-\d{2}-\d{2}$' and x.item->>'last_day' ~ '^\d{4}-\d{2}-\d{2}$'
  on conflict (company_id, (metadata->>'deadline_key')) where task_type = 'invoice_deadline' do nothing;
  get diagnostics v_more = row_count;
  return v_created + v_more;
end;
$body$;

revoke all on function public.gridex_final_invoice_is_issued_v1(uuid, uuid, uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function public.gridex_final_invoice_watch_is_fulfilled_v1(public.customer_legal_records) from public, anon, authenticated, service_role;
revoke all on function public.gridex_final_invoice_watch_from_task_v1() from public, anon, authenticated;
revoke all on function public.gridex_final_invoice_watch_from_invoice_v1() from public, anon, authenticated, service_role;
revoke all on function public.gridex_invoice_cadence_candidates_v1(uuid, date) from public, anon, authenticated;
revoke all on function public.gridex_open_invoice_deadline_tasks_v1(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_invoice_cadence_candidates_v1(uuid, date) to service_role;
grant execute on function public.gridex_open_invoice_deadline_tasks_v1(uuid, date, jsonb) to service_role;

commit;
