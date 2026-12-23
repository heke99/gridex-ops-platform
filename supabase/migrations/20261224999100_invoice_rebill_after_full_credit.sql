-- Omfakturering: en helt krediterad faktura faktureras om, och ett färdigt men aldrig fakturerat underlag räknas om.
--
-- En utfärdad faktura ändras aldrig. Kreditnotan tog bort beloppet, men underlaget är låst och dess mätvärden räknas som
-- fakturerade, så kunden kunde aldrig få en rätt faktura för perioden. Här sparas ett nytt underlag för samma kund,
-- mätpunkt och period, med det pris och de mätvärden som gäller nu. Personal med rätt att besluta om kredit gör det, med
-- motivering. Inget sker av sig självt.
--
--   * Ett underlag ersätts högst en gång, och ett ersatt underlag kan aldrig prissättas eller faktureras igen. Mätvärdena
--     släpps från det gamla underlaget först när det är ersatt, så perioden har högst en gällande faktura.
--   * Fakturan måste vara helt krediterad. Det gamla underlaget, dess bindning, rader och fakturan rörs inte.
--   * Manuella rader och engångsavgifter på den krediterade fakturan tas ut på nytt, en gång.
--   * Det nya underlaget läggs på en månad där det får plats (som avstämningen av en preliminär faktura) och faktureras
--     separat, aldrig på en samlingsfaktura.
--
-- postgres äger allt som ändras här. Inget i gridex_ediel_retention rörs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local check_function_bodies = on;

create table gridex_billing_source.underlay_rebills (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  original_underlay_id uuid not null unique references public.billing_underlays(id),
  -- Tomt när underlaget aldrig fakturerades.
  credited_invoice_id uuid references public.customer_invoices(id),
  credited_invoice_number text,
  request_key text not null check (request_key ~ '^[A-Za-z0-9._:-]{8,200}$'),
  reason text not null check (btrim(reason) <> '' and char_length(reason) <= 1000),
  decided_by uuid not null,
  decided_at timestamptz not null default clock_timestamp(),
  check ((credited_invoice_id is null) = (credited_invoice_number is null))
);
create index underlay_rebills_company_request_idx on gridex_billing_source.underlay_rebills (company_id, request_key);
create index underlay_rebills_invoice_idx on gridex_billing_source.underlay_rebills (credited_invoice_id) where credited_invoice_id is not null;

create table gridex_billing_source.underlay_rebill_parts (
  new_underlay_id uuid primary key references public.billing_underlays(id),
  rebill_id uuid not null references gridex_billing_source.underlay_rebills(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade
);
create index underlay_rebill_parts_rebill_idx on gridex_billing_source.underlay_rebill_parts (rebill_id);

create function gridex_billing_source.underlay_rebill_immutable_v1() returns trigger
language plpgsql set search_path = pg_catalog as $body$
begin
  raise exception 'invoice_rebill_is_unchangeable' using errcode = '55000';
end
$body$;

do $tables$
declare
  v_table text;
begin
  foreach v_table in array array['underlay_rebills', 'underlay_rebill_parts'] loop
    execute format('alter table gridex_billing_source.%I enable row level security', v_table);
    execute format('revoke all on gridex_billing_source.%I from public, anon, authenticated, service_role', v_table);
    execute format('create trigger %I before update or delete on gridex_billing_source.%I for each row execute function gridex_billing_source.underlay_rebill_immutable_v1()',
      v_table || '_immutable', v_table);
    execute format('create trigger %I before truncate on gridex_billing_source.%I for each statement execute function gridex_billing_source.underlay_rebill_immutable_v1()',
      v_table || '_immutable_truncate', v_table);
  end loop;
end
$tables$;

create function gridex_billing_source.is_rebilled_underlay_v1(p_company uuid, p_underlay uuid) returns boolean
language sql stable set search_path = pg_catalog as $body$
  select exists (select from gridex_billing_source.underlay_rebills r where (r.company_id, r.original_underlay_id) = (p_company, p_underlay))
$body$;

-- Ett ersatt underlag prissätts och faktureras aldrig igen, oavsett väg.
create function gridex_billing_source.guard_rebilled_source_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog as $body$
begin
  if new.billing_underlay_id is null then return new; end if;
  -- Samma lås som omfaktureringen tar innan den läser om underlaget är fakturerat.
  perform gridex_invoice_groups.lock_source(new.company_id, new.billing_underlay_id);
  if gridex_billing_source.is_rebilled_underlay_v1(new.company_id, new.billing_underlay_id) then
    raise exception 'invoice_rebill_source_replaced' using errcode = '23505';
  end if;
  return new;
end
$body$;
create trigger rebilled_source_guard before insert or update of company_id, billing_underlay_id on public.invoice_export_items
  for each row execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_guard before insert or update of company_id, billing_underlay_id on public.customer_invoices
  for each row execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_guard before insert or update of company_id, billing_underlay_id on public.billing_export_run_items
  for each row execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_guard before insert or update of company_id, billing_underlay_id on gridex_invoice_groups.sources
  for each row execute function gridex_billing_source.guard_rebilled_source_v1();
-- En återkallad fakturapost eller faktura får inte väckas till liv för ett ersatt underlag.
create trigger rebilled_source_reopen_guard before update of status on public.invoice_export_items
  for each row when (old.status = 'cancelled' and new.status is distinct from 'cancelled') execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_reopen_guard before update of status on public.customer_invoices
  for each row when (old.status = 'cancelled' and new.status is distinct from 'cancelled') execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_reopen_guard before update of status on public.billing_export_run_items
  for each row when (old.status = 'blocked' and new.status is distinct from 'blocked') execute function gridex_billing_source.guard_rebilled_source_v1();
create trigger rebilled_source_guard before update of status on public.pricing_runs
  for each row when (new.status = 'locked' and old.status is distinct from 'locked') execute function gridex_billing_source.guard_rebilled_source_v1();

-- Mätvärdena släpps bara från ett underlag som är ersatt. Bindningen och raderna visar fortfarande vad som fakturerades.
create or replace function gridex_billing_source.billed_meter_values_immutable_v1() returns trigger
language plpgsql set search_path = pg_catalog as $body$
begin
  if tg_op = 'DELETE' and gridex_billing_source.is_rebilled_underlay_v1(old.company_id, old.underlay_id) then return old; end if;
  raise exception 'billed_meter_values_immutable' using errcode = '55000';
end
$body$;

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

-- En preliminär faktura kan också omfaktureras med mätvärden som delvis ingick i den.
select pg_temp.gridex_patch_v1('gridex_consumption_estimates.guard_values_of_estimate_v1()',
  array[$r$      AND u.payload->>'reconciliation_of' IS DISTINCT FROM other.billing_underlay_id::text
$r$],
  array[$r$      AND u.payload->>'reconciliation_of' IS DISTINCT FROM other.billing_underlay_id::text
      AND u.payload->>'rebill_settles_estimate' IS DISTINCT FROM other.billing_underlay_id::text
      AND NOT gridex_billing_source.is_rebilled_underlay_v1(other.company_id, other.billing_underlay_id)
$r$]);

select pg_temp.gridex_patch_v1('public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)',
  array[$r$      AND u.id=ANY(selected_ids) AND u.source_system LIKE '%consumption_estimate%') THEN$r$,
$r$    AND coalesce(u.source_system,'') NOT LIKE '%consumption_estimate%';$r$],
  array[$r$      AND u.id=ANY(selected_ids) AND (u.source_system LIKE '%consumption_estimate%' OR u.payload ? 'rebill_of')) THEN$r$,
$r$    AND coalesce(u.source_system,'') NOT LIKE '%consumption_estimate%' AND NOT coalesce(u.payload ? 'rebill_of',false)
    AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id,u.id);$r$]);

-- En omfakturering som väntar på sin faktura är kundens kommande faktura: krediten dras av där i stället för att vänta på
-- återbetalning, också för en kund som har flyttat.
select pg_temp.gridex_patch_v1('gridex_invoice_groups.contract_has_upcoming_invoice_v1(uuid,uuid)',
  array[$r$      -- Slutfakturan återstår. Efter ett halvår$r$],
  array[$r$      OR EXISTS (SELECT FROM gridex_billing_source.underlay_rebill_parts r JOIN public.billing_underlays u ON u.id = r.new_underlay_id
        WHERE u.company_id = k.company_id AND coalesce(u.customer_contract_id, u.contract_id) = k.id
          AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id, u.id)
          AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.billing_underlay_id) = (u.company_id, u.id) AND i.status IS DISTINCT FROM 'cancelled'))
      -- Slutfakturan återstår. Efter ett halvår$r$]);

drop function pg_temp.gridex_patch_v1(text, text[], text[]);

create function gridex_billing_source.underlay_rebill_receipt_v1(p_company uuid, p_request_key text, p_existing boolean) returns jsonb
language sql stable set search_path = pg_catalog as $body$
  select jsonb_build_object('existing', p_existing, 'creditedInvoiceId', min(r.credited_invoice_id::text), 'creditedInvoiceNumber', min(r.credited_invoice_number),
    'underlays', jsonb_agg(jsonb_build_object('underlayId', u.id, 'originalUnderlayId', r.original_underlay_id,
      'month', to_char(make_date(u.underlay_year, u.underlay_month, 1), 'YYYY-MM'), 'totalKwh', u.total_kwh) order by u.underlay_year, u.underlay_month, u.id))
  from gridex_billing_source.underlay_rebills r
  join gridex_billing_source.underlay_rebill_parts x on x.rebill_id = r.id
  join public.billing_underlays u on u.id = x.new_underlay_id
  where (r.company_id, r.request_key) = (p_company, p_request_key)
$body$;

-- Finns ett annat underlag som fakturerar samma mätpunkt, riktning och tid, helt eller delvis? Ett mottaget meddelande och ett
-- ofärdigt månadsunderlag faktureras inte. Ett ersatt, omfakturerat eller helt krediterat underlag tar inte betalt. En
-- avstämning ersätter sin uppskattning, som därför får ligga kvar.
create function gridex_billing_source.period_has_other_underlay_v1(p_original public.billing_underlays, p_periods tstzmultirange) returns boolean
language plpgsql stable set search_path = pg_catalog as $body$
begin
  return exists (select from public.billing_underlays u
    where u.company_id = p_original.company_id and u.metering_point_id = p_original.metering_point_id and u.energy_direction = p_original.energy_direction
      and u.id <> p_original.id and u.status in ('pending', 'received', 'validated', 'exported') and u.source_system is distinct from 'ediel_utilts'
      and (u.source_system is distinct from 'normalized_metering_values' or exists (select from gridex_billing_source.underlay_bindings b where b.underlay_id = u.id))
      and u.id::text is distinct from coalesce(p_original.payload->>'reconciliation_of', p_original.payload->>'rebill_settles_estimate')
      and not gridex_billing_source.is_rebilled_underlay_v1(u.company_id, u.id)
      and not gridex_billing_source.underlay_is_fully_credited_v1(u.company_id, u.id)
      and gridex_billing_source.underlay_time_v1(u) && p_periods);
end
$body$;

-- Det nya underlaget bygger på de mätvärden som gäller nu. Mottagna uppgifter som väntade på det är därmed medräknade, och
-- uppgifterna om rättade mätvärden för det gamla underlaget är lösta.
create function gridex_billing_source.settle_rebilled_corrections_v1(p_company uuid, p_original uuid, p_rebill uuid, p_actor uuid) returns void
language plpgsql set search_path = pg_catalog as $body$
declare
  v_waiting public.billing_underlays%rowtype;
  v_new uuid;
  v_periods tstzmultirange;
  v_settled uuid[] := '{}';
begin
  select min(u.id::text)::uuid, range_agg(p.period) into v_new, v_periods
    from gridex_billing_source.underlay_rebill_parts x join public.billing_underlays u on u.id = x.new_underlay_id
    cross join lateral unnest(gridex_billing_source.underlay_time_v1(u)) p(period) where x.rebill_id = p_rebill;
  for v_waiting in select b.* from public.billing_underlays b join public.billing_underlays o on (o.company_id, o.id) = (p_company, p_original)
    where b.company_id = p_company and b.metering_point_id = o.metering_point_id and b.energy_direction = o.energy_direction and b.id <> o.id and not b.payload ? 'rebill_of'
      and ((b.source_system = 'ediel_utilts' and gridex_billing_source.is_live_underlay_v1(b))
        or (b.source_system = 'normalized_metering_values' and gridex_billing_source.is_live_underlay_v1(b)
          and not exists (select from gridex_billing_source.underlay_bindings s where s.underlay_id = b.id))
        or (b.status = 'failed' and b.billing_block_reason = 'billing_underlay_awaiting_month' and b.metadata#>>'{billing_replacement,reason}' is distinct from 'direction_unknown'))
    order by b.id for update of b loop
    if isempty(gridex_billing_source.underlay_time_v1(v_waiting)) or not gridex_billing_source.underlay_time_v1(v_waiting) <@ v_periods
      or gridex_billing_source.underlay_finance_hold_v1(p_company, v_waiting.id) = any (array['invoiced', 'exported']) then continue; end if;
    perform gridex_billing_source.replace_underlay_v1(p_company, v_waiting.id, v_new, 'rebilled_from_metering_values', p_actor);
    v_settled := v_settled || v_waiting.id;
  end loop;
  update public.customer_operation_tasks t set status = 'done', resolved_at = now(), updated_at = now(), updated_by = coalesce(p_actor, t.updated_by),
    metadata = t.metadata || jsonb_build_object('resolvedByUnderlayId', v_new)
  where t.company_id = p_company and t.task_type = 'billing_underlay_correction_review' and t.status in ('open', 'in_progress', 'blocked', 'action_required')
    and (t.metadata->>'billingUnderlayId' = p_original::text
      or (t.metadata->>'reason' in ('partial', 'recalculate') and t.metadata->>'correctedUnderlayId' = any (v_settled::text[])));
end
$body$;

-- p_commands: [{"originalUnderlayId", "stores": [{"underlay", "items"}]}], ett element per ersatt underlag. Faktureringsmotorn
-- räknar fram dem; underlagsskrivaren kontrollerar mätvärden, leverans, avtal och pris precis som för vilket underlag som helst.
create function public.gridex_rebill_underlays_v1(p_company_id uuid, p_actor_user_id uuid, p_request_key text, p_invoice_id uuid,
  p_underlay_id uuid, p_reason text, p_commands jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $body$
declare
  v_reason constant text := nullif(btrim(p_reason), '');
  v_invoice public.customer_invoices%rowtype;
  v_original public.billing_underlays%rowtype;
  v_run public.pricing_runs%rowtype;
  v_line gridex_invoice_groups.manual_invoice_lines%rowtype;
  v_originals uuid[];
  v_original_id uuid;
  v_rebill_id uuid;
  v_new_id uuid;
  v_stores jsonb;
  v_store jsonb;
  v_underlay jsonb;
  v_first_month date;
  v_month date;
  v_start timestamptz;
  v_end timestamptz;
  v_periods tstzmultirange;
begin
  if auth.role() is distinct from 'service_role'
    or public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide') is not true
    or not exists (select from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding') and c.is_active and not c.is_paused) then
    raise exception 'invoice_rebill_forbidden' using errcode = '42501';
  end if;
  if (p_invoice_id is null) = (p_underlay_id is null) or v_reason is null or char_length(v_reason) > 1000
    or coalesce(p_request_key, '') !~ '^[A-Za-z0-9._:-]{8,200}$' or jsonb_typeof(p_commands) is distinct from 'array' then
    raise exception 'invoice_rebill_input_invalid' using errcode = '22023';
  end if;
  -- Samma lås som underlagsskrivaren: omfaktureringen och månadens underlag serialiseras.
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':billing-underlay-batch', 0));

  if exists (select from gridex_billing_source.underlay_rebills r where (r.company_id, r.request_key) = (p_company_id, p_request_key)) then
    if exists (select from gridex_billing_source.underlay_rebills r where (r.company_id, r.request_key) = (p_company_id, p_request_key)
        and (r.credited_invoice_id is distinct from p_invoice_id or (p_underlay_id is not null and r.original_underlay_id <> p_underlay_id))) then
      raise exception 'invoice_rebill_request_conflict' using errcode = '23505';
    end if;
    return gridex_billing_source.underlay_rebill_receipt_v1(p_company_id, p_request_key, true);
  end if;

  if p_invoice_id is not null then
    select * into v_invoice from public.customer_invoices i where (i.company_id, i.id) = (p_company_id, p_invoice_id) for share;
    if not found then raise exception 'invoice_rebill_invoice_missing' using errcode = 'P0002'; end if;
    -- 'credited' sätts bara när inget återstår av fakturan, för enskilda fakturor och samlingsfakturor.
    if v_invoice.status is distinct from 'credited' then raise exception 'invoice_rebill_full_credit_required' using errcode = '55000'; end if;
    if nullif(btrim(v_invoice.invoice_number), '') is null or v_invoice.source_system = 'invoice_price_series_test_v1' then
      raise exception 'invoice_rebill_not_supported' using errcode = '55000';
    end if;
    select array_agg(x.id order by x.id) into v_originals from (
      select v_invoice.billing_underlay_id as id where v_invoice.billing_underlay_id is not null
      union select s.billing_underlay_id from gridex_invoice_groups.sources s where (s.company_id, s.invoice_id) = (p_company_id, p_invoice_id)) x;
  else
    v_originals := array[p_underlay_id];
  end if;
  if v_originals is null then raise exception 'invoice_rebill_not_supported' using errcode = '55000'; end if;
  if v_originals is distinct from (select array_agg((c.value->>'originalUnderlayId')::uuid order by (c.value->>'originalUnderlayId')::uuid) from jsonb_array_elements(p_commands) c) then
    raise exception 'invoice_rebill_input_invalid' using errcode = '22023';
  end if;

  foreach v_original_id in array v_originals loop
    perform gridex_invoice_groups.lock_source(p_company_id, v_original_id);
    select * into v_original from public.billing_underlays u where (u.company_id, u.id) = (p_company_id, v_original_id) for update;
    if not found then raise exception 'invoice_rebill_invoice_missing' using errcode = 'P0002'; end if;
    if gridex_billing_source.is_rebilled_underlay_v1(p_company_id, v_original_id) then
      raise exception 'invoice_rebill_already_done' using errcode = '23505';
    end if;
    v_start := (v_original.payload->>'billing_period_start_instant')::timestamptz;
    v_end := (v_original.payload->>'billing_period_end_instant')::timestamptz;
    if v_original.energy_direction is distinct from 'consumption' or v_original.settlement_type is distinct from 'invoice' or v_start is null or v_end is null
      or (p_invoice_id is not null and v_original.customer_id is distinct from v_invoice.customer_id) then
      raise exception 'invoice_rebill_not_supported' using errcode = '55000';
    end if;

    if p_invoice_id is not null then
      if not gridex_billing_source.underlay_is_fully_credited_v1(p_company_id, v_original_id) then
        raise exception 'invoice_rebill_full_credit_required' using errcode = '55000';
      end if;
    else
      -- Ett öppet underlag räknas om av månadens vanliga körning, och en öppen uppskattning godkänns på nytt.
      if not exists (select from gridex_billing_source.underlay_bindings b where (b.company_id, b.underlay_id) = (p_company_id, v_original_id) and not b.source_basis ? 'estimate') then
        raise exception 'invoice_rebill_underlay_open' using errcode = '55000';
      end if;
      -- En faktura under granskning återkallas; en godkänd eller lämnad faktura krediteras i stället.
      for v_run in select * from public.pricing_runs r where (r.company_id, r.billing_underlay_id, r.status) = (p_company_id, v_original_id, 'locked') order by r.id loop
        begin
          perform gridex_invoice_groups.reopen_unapproved_pricing_run_v1(p_company_id, v_run.id, p_actor_user_id, 'underlay_recalculated');
        exception when sqlstate '55000' then
          raise exception 'invoice_rebill_already_invoiced' using errcode = '55000';
        end;
      end loop;
      if exists (select from public.customer_invoices i where (i.company_id, i.billing_underlay_id) = (p_company_id, v_original_id) and i.status is distinct from 'cancelled')
        or exists (select from public.invoice_export_items i where (i.company_id, i.billing_underlay_id) = (p_company_id, v_original_id) and i.status is distinct from 'cancelled')
        or exists (select from public.billing_export_run_items i where (i.company_id, i.billing_underlay_id) = (p_company_id, v_original_id) and i.status is distinct from 'blocked')
        or exists (select from gridex_invoice_groups.sources s where (s.company_id, s.billing_underlay_id) = (p_company_id, v_original_id)) then
        raise exception 'invoice_rebill_already_invoiced' using errcode = '55000';
      end if;
    end if;

    select c.value->'stores' into v_stores from jsonb_array_elements(p_commands) c where (c.value->>'originalUnderlayId')::uuid = v_original_id;
    if jsonb_typeof(v_stores) is distinct from 'array' or jsonb_array_length(v_stores) = 0 then
      raise exception 'invoice_rebill_input_invalid' using errcode = '22023';
    end if;
    if p_underlay_id is not null and jsonb_array_length(v_stores) = 1
      and v_stores#>>'{0,underlay,contract_price_snapshot_id}' is not distinct from v_original.contract_price_snapshot_id::text
      and (select array_agg(e.value->>'source_normalized_metering_value_id' order by e.value->>'source_normalized_metering_value_id') from jsonb_array_elements(v_stores#>'{0,items}') e)
        is not distinct from (select array_agg(i.source_normalized_metering_value_id::text order by i.source_normalized_metering_value_id::text)
          from public.billing_underlay_items i where (i.company_id, i.billing_underlay_id) = (p_company_id, v_original_id)) then
      raise exception 'invoice_rebill_nothing_changed' using errcode = '55000';
    end if;

    -- Perioden kan ha beräknats på nytt efter ett beslut om krediterad faktura. Då är den redan fakturerad på det underlaget.
    select range_agg(tstzrange((s.value#>>'{underlay,billing_period_start}')::timestamptz, (s.value#>>'{underlay,billing_period_end}')::timestamptz, '[)')) into v_periods
      from jsonb_array_elements(v_stores) s;
    if gridex_billing_source.period_has_other_underlay_v1(v_original, v_periods) then
      raise exception 'invoice_rebill_period_has_underlay' using errcode = '55000';
    end if;

    insert into gridex_billing_source.underlay_rebills (company_id, original_underlay_id, credited_invoice_id, credited_invoice_number, request_key, reason, decided_by)
    values (p_company_id, v_original_id, p_invoice_id, case when p_invoice_id is not null then v_invoice.invoice_number end, p_request_key, v_reason, p_actor_user_id)
    returning id into v_rebill_id;
    delete from gridex_billing_source.billed_meter_values m where (m.company_id, m.underlay_id) = (p_company_id, v_original_id);

    -- Det som krediterades med fakturan ska tas ut igen: engångsavgifter räknas på nytt, och manuella rader väntar på nästa
    -- faktura för avtalet. Den krediterade fakturans egna rader ligger kvar.
    for v_run in select * from public.pricing_runs r where (r.company_id, r.billing_underlay_id, r.status) = (p_company_id, v_original_id, 'locked') loop
      delete from public.contract_charge_ledger l where l.company_id = p_company_id and l.pricing_run_id = v_run.id;
      for v_line in update gridex_invoice_groups.manual_invoice_lines m set status = 'approved', applied_pricing_run_id = null, applied_at = null
        where m.company_id = p_company_id and m.applied_pricing_run_id = v_run.id and m.status = 'applied' returning * loop
        perform gridex_invoice_groups.manual_line_audit_v1(v_line, p_actor_user_id, 'invoice.manual_line_released', 'applied', 'invoice_rebilled', v_run.id);
      end loop;
    end loop;

    -- Månaden som faktureras nu, eller nästa månad som är öppen och där perioden inte redan har ett underlag.
    v_first_month := greatest(date_trunc('month', v_start at time zone 'Europe/Stockholm')::date,
      (date_trunc('month', now() at time zone 'Europe/Stockholm') - interval '1 month')::date);
    v_month := v_first_month;
    while exists (select from public.billing_period_locks l where l.company_id = p_company_id and l.billing_year = extract(year from v_month) and l.billing_month = extract(month from v_month)
        and l.status in ('locked', 'exported', 'closed'))
      or exists (select from public.billing_underlays u where (u.company_id, u.customer_id, u.metering_point_id) = (p_company_id, v_original.customer_id, v_original.metering_point_id)
        and u.underlay_year = extract(year from v_month) and u.underlay_month = extract(month from v_month)
        and u.billing_period_start < v_original.billing_period_end and u.billing_period_end > v_original.billing_period_start) loop
      v_month := (v_month + interval '1 month')::date;
      if v_month > v_first_month + 1200 then raise exception 'invoice_rebill_month_missing' using errcode = '55000'; end if;
    end loop;

    for v_store in select value from jsonb_array_elements(v_stores) loop
      v_underlay := v_store->'underlay';
      if jsonb_typeof(v_underlay) is distinct from 'object' or jsonb_typeof(v_store->'items') is distinct from 'array'
        or v_underlay->>'customer_id' is distinct from v_original.customer_id::text or v_underlay->>'metering_point_id' is distinct from v_original.metering_point_id::text
        or v_underlay->>'energy_direction' is distinct from 'consumption' or v_underlay->>'settlement_type' is distinct from 'invoice'
        or v_underlay->>'status' is distinct from 'validated' or v_underlay->>'readiness_status' is distinct from 'ready'
        or v_underlay->>'source_system' is distinct from 'normalized_metering_values'
        or not coalesce((v_underlay->>'billing_period_start')::timestamptz >= v_start and (v_underlay->>'billing_period_end')::timestamptz <= v_end, false) then
        raise exception 'invoice_rebill_input_invalid' using errcode = '22023';
      end if;
      v_underlay := v_underlay || jsonb_build_object('underlay_year', extract(year from v_month)::integer, 'underlay_month', extract(month from v_month)::integer,
        'payload', (coalesce(v_underlay->'payload', '{}'::jsonb) - array['reconciliation_of', 'reconciliation_role', 'estimate', 'replaces_invoice_number', 'rebill_settles_estimate'])
          || jsonb_strip_nulls(jsonb_build_object('rebill_of', v_original_id, 'rebill_id', v_rebill_id,
            'rebilled_month', to_char(v_start at time zone 'Europe/Stockholm', 'YYYY-MM'),
            'replaces_invoice_number', case when p_invoice_id is not null then v_invoice.invoice_number else v_original.payload->>'replaces_invoice_number' end,
            'rebill_settles_estimate', coalesce(v_original.payload->>'reconciliation_of', v_original.payload->>'rebill_settles_estimate'))));
      v_new_id := public.gridex_store_billing_underlay(p_company_id, v_underlay, v_store->'items', p_actor_user_id);
      if v_new_id is null or v_new_id = v_original_id then raise exception 'invoice_rebill_input_invalid' using errcode = '22023'; end if;
      insert into gridex_billing_source.underlay_rebill_parts (new_underlay_id, rebill_id, company_id) values (v_new_id, v_rebill_id, p_company_id);
    end loop;
    perform gridex_billing_source.settle_rebilled_corrections_v1(p_company_id, v_original_id, v_rebill_id, p_actor_user_id);

    perform public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'billing_underlay', v_original_id,
      case when p_invoice_id is not null then 'invoice.rebilled_after_full_credit' else 'billing_underlay.recalculated_before_invoicing' end,
      jsonb_strip_nulls(jsonb_build_object('rebill_id', v_rebill_id, 'customer_id', v_original.customer_id, 'credited_invoice_id', p_invoice_id,
        'credited_invoice_number', case when p_invoice_id is not null then v_invoice.invoice_number end, 'reason', v_reason,
        'new_underlay_ids', (select jsonb_agg(x.new_underlay_id order by x.new_underlay_id) from gridex_billing_source.underlay_rebill_parts x where x.rebill_id = v_rebill_id))));
  end loop;
  return gridex_billing_source.underlay_rebill_receipt_v1(p_company_id, p_request_key, false);
end
$body$;

-- Kopplingen mellan den krediterade fakturan och den nya, åt båda hållen. Bara fakturor med koppling returneras.
create function public.gridex_invoice_rebill_links_v1(p_company_id uuid, p_invoice_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog as $body$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'invoice_rebill_forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(f.id, jsonb_build_object('replaces', f.replaces, 'replacedBy', f.replaced_by, 'rebilled', f.rebilled)), '{}'::jsonb) from (
    select i.id,
      (select jsonb_build_object('invoiceId', r.credited_invoice_id, 'invoiceNumber', r.credited_invoice_number)
        from gridex_billing_source.underlay_rebill_parts x join gridex_billing_source.underlay_rebills r on r.id = x.rebill_id
        where x.company_id = p_company_id and x.new_underlay_id = i.billing_underlay_id and r.credited_invoice_id is not null) as replaces,
      (select jsonb_agg(jsonb_build_object('underlayId', u.id, 'month', to_char(make_date(u.underlay_year, u.underlay_month, 1), 'YYYY-MM'),
          'invoiceId', n.id, 'invoiceNumber', n.invoice_number, 'status', n.status) order by u.billing_period_start, u.id)
        from gridex_billing_source.underlay_rebills r join gridex_billing_source.underlay_rebill_parts x on x.rebill_id = r.id
        join public.billing_underlays u on u.id = x.new_underlay_id
        left join public.customer_invoices n on n.company_id = p_company_id and n.billing_underlay_id = u.id and n.status is distinct from 'cancelled'
        where r.company_id = p_company_id and r.credited_invoice_id = i.id) as replaced_by,
      (select jsonb_build_object('at', min(r.decided_at), 'reason', min(r.reason)) from gridex_billing_source.underlay_rebills r
        where r.company_id = p_company_id and r.credited_invoice_id = i.id having count(*) > 0) as rebilled
    from public.customer_invoices i where i.company_id = p_company_id and i.id = any(p_invoice_ids)) f
    where f.replaces is not null or f.replaced_by is not null);
end
$body$;

-- Underlagen som en faktura eller en omräkning gäller. Läser bara.
create function public.gridex_invoice_rebill_sources_v1(p_company_id uuid, p_invoice_id uuid, p_underlay_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog as $body$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'invoice_rebill_forbidden' using errcode = '42501'; end if;
  -- Sägs direkt, före uträkningen. gridex_rebill_underlays_v1 prövar det igen under lås.
  if exists (select from public.customer_invoices i where (i.company_id, i.id) = (p_company_id, p_invoice_id) and i.status is distinct from 'credited') then
    raise exception 'invoice_rebill_full_credit_required' using errcode = '55000';
  end if;
  if exists (select from public.customer_invoices i where (i.company_id, i.billing_underlay_id) = (p_company_id, p_underlay_id) and i.status is distinct from 'cancelled' and i.status is distinct from 'draft') then
    raise exception 'invoice_rebill_already_invoiced' using errcode = '55000';
  end if;
  return (select array_agg(u.id order by u.id) from public.billing_underlays u where u.company_id = p_company_id
    and (u.id = p_underlay_id or u.id = (select i.billing_underlay_id from public.customer_invoices i where (i.company_id, i.id) = (p_company_id, p_invoice_id))
      or u.id in (select s.billing_underlay_id from gridex_invoice_groups.sources s where (s.company_id, s.invoice_id) = (p_company_id, p_invoice_id))));
end
$body$;

-- De av underlagen som är ersatta och aldrig ska faktureras.
create function public.gridex_rebilled_underlay_ids_v1(p_company_id uuid, p_underlay_ids uuid[]) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog as $body$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'invoice_rebill_forbidden' using errcode = '42501'; end if;
  return (select coalesce(array_agg(r.original_underlay_id), '{}'::uuid[]) from gridex_billing_source.underlay_rebills r
    where r.company_id = p_company_id and r.original_underlay_id = any(p_underlay_ids));
end
$body$;

do $grants$
declare
  v_signature text;
begin
  foreach v_signature in array array['gridex_billing_source.underlay_rebill_immutable_v1()', 'gridex_billing_source.is_rebilled_underlay_v1(uuid,uuid)',
    'gridex_billing_source.guard_rebilled_source_v1()', 'gridex_billing_source.underlay_rebill_receipt_v1(uuid,text,boolean)',
    'gridex_billing_source.period_has_other_underlay_v1(public.billing_underlays,tstzmultirange)', 'gridex_billing_source.settle_rebilled_corrections_v1(uuid,uuid,uuid,uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', v_signature::regprocedure);
  end loop;
  foreach v_signature in array array['public.gridex_rebill_underlays_v1(uuid,uuid,text,uuid,uuid,text,jsonb)', 'public.gridex_invoice_rebill_links_v1(uuid,uuid[])',
    'public.gridex_invoice_rebill_sources_v1(uuid,uuid,uuid)', 'public.gridex_rebilled_underlay_ids_v1(uuid,uuid[])'] loop
    execute format('revoke all on function %s from public, anon, authenticated', v_signature::regprocedure);
    execute format('grant execute on function %s to service_role', v_signature::regprocedure);
  end loop;
end
$grants$;
commit;
