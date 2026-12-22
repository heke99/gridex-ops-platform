-- A consolidated invoice (samlingsfaktura) issued in production can be credited in full, the same safe way as a single invoice.
--
-- * The credit needs the recorded finance approval of exactly the issued original (request, document and calculation hashes),
--   and the person issuing it needs the finance permission billing_adjustment.full_credit_decide in the company.
-- * The note is an ordinary credit note: the company's KR number series, the reference to the original invoice, the reason,
--   the event log and the immutability of gridex_invoice_groups.single_credit_notes. Its rows are the frozen rows of the
--   original document with the sign turned, one per site and price line, in group_credit_note_lines.
-- * It is issued once: the original and its draft are locked, the note's key is the request's id, the original becomes
--   'credited', and the existing totals guard refuses more than the customer was charged.
-- * The amount is deducted on the customer's next invoice. Until now that covered single invoices only. A consolidated
--   invoice now also takes deductions, when it is issued in production: the frozen document carries creditDeductions,
--   creditDeductedIncVat and amountToPayIncVat, and the same rows are stored as allocations in the same transaction. A
--   consolidated original counts as sent when its invoice file has been created, as a single invoice does.
--   Without a credit to deduct the document is byte for byte what it was, and test invoices are never touched.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create table gridex_invoice_groups.group_credit_note_lines (
  company_id uuid not null,
  credit_note_id uuid not null,
  line_no integer not null check (line_no > 0),
  description text not null check (btrim(description) <> ''),
  vat_rate numeric not null check (vat_rate >= 0 and vat_rate <= 1),
  amount_ex_vat numeric(14,2) not null,
  vat_amount numeric(14,2) not null,
  amount_inc_vat numeric(14,2) not null check (amount_inc_vat = amount_ex_vat + vat_amount),
  primary key (company_id, credit_note_id, line_no),
  foreign key (company_id, credit_note_id) references gridex_invoice_groups.single_credit_notes (company_id, id) on delete restrict
);
alter table gridex_invoice_groups.group_credit_note_lines enable row level security;
alter table gridex_invoice_groups.group_credit_note_lines force row level security;
revoke all on table gridex_invoice_groups.group_credit_note_lines from public, anon, authenticated, service_role;
create trigger group_credit_note_lines_immutable before update or delete on gridex_invoice_groups.group_credit_note_lines
  for each row execute function gridex_invoice_groups.deny_single_credit_mutation_v1();
create trigger group_credit_note_lines_no_truncate before truncate on gridex_invoice_groups.group_credit_note_lines
  for each statement execute function gridex_invoice_groups.deny_single_credit_mutation_v1();

-- The rows of a credit note, whichever kind of invoice it credits.
create function gridex_invoice_groups.credit_note_rows_v1(p_company uuid, p_note uuid)
returns table (vat_rate numeric, amount_ex_vat numeric, vat_amount numeric)
language sql stable set search_path = pg_catalog, pg_temp as $body$
  select l.vat_rate, l.amount_ex_vat, l.vat_amount from gridex_invoice_groups.single_credit_note_lines l
   where (l.company_id, l.credit_note_id) = (p_company, p_note)
  union all
  select g.vat_rate, g.amount_ex_vat, g.vat_amount from gridex_invoice_groups.group_credit_note_lines g
   where (g.company_id, g.credit_note_id) = (p_company, p_note)
$body$;

-- The contracts an invoice bills: its own, or those of a consolidated invoice's frozen sources.
create function gridex_invoice_groups.credit_invoice_contracts_v1(p_company uuid, p_invoice uuid)
returns table (contract_id uuid)
language sql stable set search_path = pg_catalog, pg_temp as $body$
  select coalesce(i.customer_contract_id, i.contract_id) from public.customer_invoices i
   where (i.company_id, i.id) = (p_company, p_invoice) and coalesce(i.customer_contract_id, i.contract_id) is not null
  union
  select (s.snapshot->>'contractId')::uuid from gridex_invoice_groups.sources s
   where (s.company_id, s.invoice_id) = (p_company, p_invoice) and s.snapshot->>'contractId' is not null
$body$;

-- An issued consolidated invoice has left the system when its own file, or the month's file, has been created.
create function gridex_invoice_groups.group_invoice_delivered_v1(p_company uuid, p_invoice uuid, p_environment text)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $body$
  select exists (select from gridex_invoice_groups.drafts d
      join gridex_invoice_groups.issue_outcomes o on (o.company_id, o.invoice_id, o.outcome) = (d.company_id, d.invoice_id, 'issued')
      where (d.company_id, d.invoice_id, d.environment) = (p_company, p_invoice, p_environment))
    and (exists (select from gridex_invoice_groups.neutral_files f where (f.company_id, f.invoice_id) = (p_company, p_invoice))
      or exists (select from gridex_invoice_file_archive.mixed_members m where (m.company_id, m.group_invoice_id) = (p_company, p_invoice)))
$body$;

-- Deducts the customer's open credit notes on a consolidated production invoice that is being issued, and returns what its
-- frozen document must say about it. Empty when nothing is deducted.
create function gridex_invoice_groups.deduct_credits_on_group_invoice_v1(p_company uuid, p_invoice uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  invoice public.customer_invoices%rowtype;
  deductions jsonb;
  deducted numeric;
begin
  if not exists (select from gridex_invoice_groups.drafts d where (d.company_id, d.invoice_id, d.environment) = (p_company, p_invoice, 'production')) then
    return '{}'::jsonb;
  end if;
  select * into strict invoice from public.customer_invoices i where (i.company_id, i.id) = (p_company, p_invoice);
  perform 1 from gridex_invoice_groups.single_credit_notes n
   where n.company_id = p_company and n.original_invoice_id in (
     select o.id from public.customer_invoices o where (o.company_id, o.customer_id) = (p_company, invoice.customer_id))
   order by n.id for update;
  deductions := gridex_invoice_groups.provider_credit_deductions_v1(p_company, p_invoice, 'invoice_group');
  if jsonb_array_length(deductions) = 0 then
    return '{}'::jsonb;
  end if;
  -- No export item or dispatch exists: both references point at the invoice itself.
  insert into gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate,
    row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
  select p_company, (d->>'creditNoteId')::uuid, (d->>'originalInvoiceId')::uuid, (r->>'vatRate')::numeric, r->>'rowReference',
    p_invoice, p_invoice, p_invoice, (r->>'amountExVat')::numeric, (r->>'vatAmount')::numeric,
    (r->>'amountExVat')::numeric + (r->>'vatAmount')::numeric
  from jsonb_array_elements(deductions) d cross join lateral jsonb_array_elements(d->'rows') r
  where (r->>'amountExVat')::numeric + (r->>'vatAmount')::numeric < 0;
  select -sum((d->>'amountIncVat')::numeric) into deducted from jsonb_array_elements(deductions) d;
  return jsonb_build_object('creditDeductions', gridex_invoice_groups.invoice_file_credit_rows_v1(deductions),
    'creditDeductedIncVat', deducted::numeric(14,2)::text,
    'amountToPayIncVat', (round(invoice.amount_inc_vat, 2) - deducted)::numeric(14,2)::text);
end;
$body$;

create function public.gridex_issue_group_invoice_credit_v1(
  p_company_id uuid, p_intent_id uuid, p_finance_decision_id uuid, p_intent_sha256 text, p_actor_user_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp set timezone = 'UTC' as $body$
declare
  intent gridex_invoice_groups.full_credit_review_intents%rowtype;
  finance gridex_invoice_groups.full_credit_finance_decisions%rowtype;
  grouped gridex_invoice_groups.drafts%rowtype;
  original public.customer_invoices%rowtype;
  issued gridex_invoice_groups.issue_outcomes%rowtype;
  document gridex_invoice_groups.customer_documents%rowtype;
  note gridex_invoice_groups.single_credit_notes%rowtype;
  parsed jsonb;
  projection jsonb;
  line record;
  rows_out jsonb := '[]'::jsonb;
  cap_left numeric;
  line_inc numeric;
  portion_ex numeric;
  portion_vat numeric;
  next_number bigint;
  note_key text;
begin
  if auth.role() is distinct from 'service_role'
     or gridex_invoice_groups.full_credit_finance_actor_v1(p_company_id, p_actor_user_id) is not true then
    raise exception 'invoice_group_credit_forbidden' using errcode = '42501';
  end if;
  if p_intent_id is null or p_finance_decision_id is null or coalesce(p_intent_sha256, '') !~ '^[a-f0-9]{64}$' then
    raise exception 'invoice_group_credit_input_invalid' using errcode = '22023';
  end if;
  select * into intent from gridex_invoice_groups.full_credit_review_intents x
   where (x.company_id, x.id, x.environment) = (p_company_id, p_intent_id, 'production');
  if not found then
    raise exception 'invoice_group_credit_request_missing' using errcode = 'P0002';
  end if;
  note_key := 'group-credit:' || intent.id::text;

  -- The same lock order as the request and the finance decision: draft, invoice, company.
  select * into grouped from gridex_invoice_groups.drafts g
   where (g.company_id, g.invoice_id, g.environment) = (p_company_id, intent.original_invoice_id, 'production') for update;
  if not found then
    raise exception 'invoice_group_credit_original_changed' using errcode = '40001';
  end if;
  select * into original from public.customer_invoices i
   where (i.company_id, i.customer_id, i.id) = (p_company_id, grouped.customer_id, intent.original_invoice_id)
     and i.source_system = 'invoice_group_v1' and i.currency = 'SEK' and i.issued_at is not null for update;
  if not found then
    raise exception 'invoice_group_credit_original_changed' using errcode = '40001';
  end if;
  perform from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding') and c.is_active and not c.is_paused for share;
  if not found then
    raise exception 'invoice_group_credit_forbidden' using errcode = '42501';
  end if;

  select * into finance from gridex_invoice_groups.full_credit_finance_decisions f
   where (f.company_id, f.intent_id, f.id, f.environment, f.original_invoice_id, f.outcome)
     = (p_company_id, intent.id, p_finance_decision_id, 'production', intent.original_invoice_id, 'approved');
  if not found or p_intent_sha256 is distinct from gridex_invoice_groups.full_credit_intent_sha256_v1(intent)
     or (finance.intent_sha256, finance.original_review_hash, finance.original_document_sha256, finance.original_calculation_sha256)
       is distinct from (p_intent_sha256, intent.original_review_hash, intent.original_document_sha256, intent.original_calculation_sha256) then
    raise exception 'invoice_group_credit_approval_required' using errcode = '23514';
  end if;

  -- A repeated command returns the note that was issued.
  select * into note from gridex_invoice_groups.single_credit_notes n where (n.company_id, n.idempotency_key) = (p_company_id, note_key);
  if found then
    if (note.original_invoice_id, note.request_sha256) is distinct from (original.id, p_intent_sha256) then
      raise exception 'invoice_group_credit_already_issued' using errcode = '23505';
    end if;
    return gridex_invoice_groups.single_credit_receipt_v1(note, true);
  end if;
  if original.status not in ('issued', 'sent', 'paid', 'overdue')
     or exists (select from gridex_invoice_groups.single_credit_notes n where (n.company_id, n.original_invoice_id) = (p_company_id, original.id)) then
    raise exception 'invoice_group_credit_already_issued' using errcode = '23505';
  end if;

  select * into issued from gridex_invoice_groups.issue_outcomes o
   where (o.company_id, o.invoice_id, o.outcome) = (p_company_id, original.id, 'issued') for share;
  if not found or (issued.review_hash, issued.number, issued.effective_at)
       is distinct from (intent.original_review_hash, original.invoice_number, original.issued_at)
     or intent.original_review_hash is distinct from gridex_invoice_groups.review_hash(p_company_id, original.id,
       grouped.billing_month, grouped.provider, grouped.environment, original.calculation_snapshot, grouped.intent)
     or intent.original_calculation_sha256 is distinct from original.calculation_snapshot_sha256
     or intent.original_calculation_sha256 is distinct from encode(sha256(convert_to(original.calculation_snapshot::text, 'UTF8')), 'hex') then
    raise exception 'invoice_group_credit_original_changed' using errcode = '40001';
  end if;
  document := gridex_invoice_groups.verified_neutral_file_source(p_company_id, original.id, intent.original_review_hash);
  parsed := convert_from(document.body, 'UTF8')::jsonb;
  if document.body_sha256 is distinct from intent.original_document_sha256
     or ((parsed->>'amountExVat')::numeric, (parsed->>'vatAmount')::numeric, (parsed->>'amountIncVat')::numeric)
       is distinct from (original.amount_ex_vat, original.vat_amount, original.amount_inc_vat) then
    raise exception 'invoice_group_credit_original_changed' using errcode = '40001';
  end if;
  projection := gridex_invoice_groups.project_frozen_full_credit_v1(parsed);

  -- The customer gets back what the invoice charged. When earlier credit notes were deducted on it, that is the amount to
  -- pay: rows are taken in order, credited rows first, until it is reached, and the last row is split in its own proportion.
  cap_left := coalesce(original.amount_to_pay_inc_vat, original.amount_inc_vat);
  if cap_left <= 0 then
    raise exception 'invoice_group_credit_nothing_charged' using errcode = '23514';
  end if;
  for line in
    select s.ordinality as site_no, p.ordinality as row_no, s.value->>'facilityReference' as facility, p.value->>'description' as description,
      p.value->>'vatRate' as rate, -(p.value->>'amountExVat')::numeric as ex, -(p.value->>'vatAmount')::numeric as vat
    from jsonb_array_elements(projection->'sites') with ordinality s
    cross join lateral jsonb_array_elements(s.value->'pricing') with ordinality p
    order by case when original.amount_to_pay_inc_vat is not null and (p.value->>'amountIncVat')::numeric > 0 then 0 else 1 end, s.ordinality, p.ordinality
  loop
    if coalesce(line.rate, '') !~ '^(0([.][0-9]+)?|1([.]0+)?)$' or line.ex <> round(line.ex, 2) or line.vat <> round(line.vat, 2) then
      raise exception 'invoice_group_credit_rows_unusable' using errcode = '23514';
    end if;
    line_inc := line.ex + line.vat;
    portion_ex := line.ex;
    portion_vat := line.vat;
    if original.amount_to_pay_inc_vat is not null then
      continue when line_inc > 0 and cap_left <= 0;
      if line_inc > cap_left then
        portion_ex := round(cap_left * line.ex / line_inc, 2);
        portion_vat := cap_left - portion_ex;
        if abs(portion_vat) > abs(line.vat) then
          portion_vat := line.vat;
          portion_ex := cap_left - portion_vat;
        end if;
      end if;
      cap_left := cap_left - (portion_ex + portion_vat);
    end if;
    continue when portion_ex = 0 and portion_vat = 0;
    rows_out := rows_out || jsonb_build_array(jsonb_build_object('site', line.site_no, 'row', line.row_no,
      'description', line.description || ' (anläggning ' || line.facility || ')', 'rate', line.rate, 'ex', -portion_ex, 'vat', -portion_vat));
  end loop;

  insert into gridex_invoice_groups.single_credit_series as s (company_id, last_value) values (p_company_id, 1)
  on conflict (company_id) do update set last_value = s.last_value + 1
  returning s.last_value into next_number;
  insert into gridex_invoice_groups.single_credit_notes (company_id, original_invoice_id, original_invoice_number, credit_number, mode,
    idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by)
  select p_company_id, original.id, original.invoice_number, 'KR-' || lpad(next_number::text, greatest(6, length(next_number::text)), '0'), 'full',
    note_key, p_intent_sha256, intent.reason, 'SEK', sum((r->>'ex')::numeric), sum((r->>'vat')::numeric),
    sum((r->>'ex')::numeric + (r->>'vat')::numeric), p_actor_user_id
  from jsonb_array_elements(rows_out) r
  returning * into note;
  insert into gridex_invoice_groups.group_credit_note_lines (company_id, credit_note_id, line_no, description, vat_rate, amount_ex_vat, vat_amount, amount_inc_vat)
  select p_company_id, note.id, row_number() over (order by (r->>'site')::int, (r->>'row')::int), r->>'description', (r->>'rate')::numeric,
    (r->>'ex')::numeric, (r->>'vat')::numeric, (r->>'ex')::numeric + (r->>'vat')::numeric
  from jsonb_array_elements(rows_out) r;

  update public.customer_invoices i set status = 'credited', updated_at = note.issued_at, updated_by = p_actor_user_id
   where (i.company_id, i.id) = (p_company_id, original.id);
  insert into gridex_invoice_groups.single_credit_events (company_id, credit_note_id, original_invoice_id, action, actor_user_id,
    idempotency_key, request_sha256, details)
  values (p_company_id, note.id, original.id, 'single_invoice_credit_issued', p_actor_user_id, note_key, p_intent_sha256,
    jsonb_build_object('creditNumber', note.credit_number, 'mode', 'full', 'amountExVat', note.amount_ex_vat, 'vatAmount', note.vat_amount,
      'amountIncVat', note.amount_inc_vat, 'reason', note.reason, 'originalStatusBefore', original.status, 'originalStatusAfter', 'credited',
      'consolidatedInvoice', true, 'intentId', intent.id, 'financeDecisionId', finance.id,
      'amountToPayIncVat', original.amount_to_pay_inc_vat::text));
  return gridex_invoice_groups.single_credit_receipt_v1(note, false);
end;
$body$;

create function pg_temp.gridex_group_credit_patch_v1(
  p_signature text,
  p_preimage text,
  p_postimage text,
  p_anchors text[],
  p_replacements text[]
) returns void
language plpgsql
as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
  v_before jsonb;
  v_after jsonb;
  v_index integer;
  v_found integer;
begin
  if v_oid is null then
    raise exception 'invoice_group_credit_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'invoice_group_credit_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from 1 then
      raise exception 'invoice_group_credit_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'invoice_group_credit_postimage_mismatch:%:%', p_signature, encode(sha256(convert_to(v_new, 'UTF8')), 'hex') using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'invoice_group_credit_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'invoice_group_credit_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.single_credit_total_guard_v1()',
  '0993f789014b657b0804afbb0a20fddee8da24c89946050ec8d8d444d1feac4c',
  '2106f6768d6a3d3da7b4cd113a25727cd79c1b1099909297205435934779b01b',
  array[$r$FROM gridex_invoice_groups.single_credit_note_lines l WHERE (l.company_id, l.credit_note_id) = (note.company_id, note.id);$r$],
  array[$r$FROM gridex_invoice_groups.credit_note_rows_v1(note.company_id, note.id) l;$r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.single_credit_allocations_within_note_v1()',
  '0ed8b5897ba92a91ec33dcf1314dfff02ea05903aff4f45f2252b82c07cfbb9d',
  'abde73a2fcbdce88dc29dafe8cb0d84598622e135541092bc947517b30abd382',
  array[$r$BEGIN
  IF EXISTS ($r$, $r$FROM gridex_invoice_groups.single_credit_note_lines l
      WHERE (l.company_id, l.credit_note_id) = (NEW.company_id, NEW.credit_note_id) AND l.vat_rate = NEW.vat_rate$r$],
  array[$r$BEGIN
  -- Two invoices that deduct the same note at the same time wait for each other here.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (NEW.company_id, NEW.credit_note_id) FOR UPDATE;
  IF EXISTS ($r$, $r$FROM gridex_invoice_groups.credit_note_rows_v1(NEW.company_id, NEW.credit_note_id) l
      WHERE l.vat_rate = NEW.vat_rate$r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.single_credit_receipt_v1(gridex_invoice_groups.single_credit_notes,boolean)',
  '4761c6c20a27d4b8a59a8e1629317d08606b6963b75edf9881e77bceab9a7fe8',
  '96148ec64ef09b66a75b1e9a40660e47a5db8ecdc7e754cd7be6d8f8fdfcc617',
  array[$r$'lines', coalesce((SELECT jsonb_agg($r$],
  array[$r$'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('originalLineId', NULL, 'label', g.description, 'vatRate', g.vat_rate::text,
        'amountExVat', g.amount_ex_vat::text, 'vatAmount', g.vat_amount::text, 'amountIncVat', g.amount_inc_vat::text) ORDER BY g.line_no)
      FROM gridex_invoice_groups.group_credit_note_lines g
      WHERE (g.company_id, g.credit_note_id) = (p_note.company_id, p_note.id)), (SELECT jsonb_agg($r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
  '4cbcd149f4258450bec6ecb0b4a8768e3fcf9d29ef71f3046ddec07c59823303',
  'cce136ec362e781d85216db3a1151d78f9bbc39b8ff8e17bea2d80887276beb0',
  array[$r$    SELECT t.id, t.customer_id, coalesce(t.customer_contract_id, t.contract_id) AS contract_id,
      round(t.amount_inc_vat, 2) AS payable, ti.environment
    FROM public.customer_invoices t
    JOIN public.invoice_export_items ti ON (ti.company_id, ti.id) = (t.company_id, t.invoice_export_item_id)
$r$, $r$      AND coalesce(t.customer_contract_id, t.contract_id) IS NOT NULL AND ti.provider = p_provider
      AND p_provider IN ('capway_aptic', 'file_export', 'nordfin')
$r$, $r$      AND o.customer_id = tg.customer_id AND coalesce(o.customer_contract_id, o.contract_id) = tg.contract_id
    JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.environment = tg.environment AND ox.status IN ('sent', 'disputed', 'credited')
$r$, $r$    WHERE ox.status IN ('sent', 'disputed') OR EXISTS (
      SELECT FROM gridex_invoice_groups.single_credit_deduction_approvals ap
      WHERE (ap.company_id, ap.credit_note_id) = (p_company, n.id) AND ap.withdrawn_at IS NULL)
$r$, $r$      FROM gridex_invoice_groups.single_credit_note_lines l
      WHERE (l.company_id, l.credit_note_id) = (p_company, nt.note_id)
$r$],
  array[$r$    -- A consolidated invoice has no export item; it is its own target, under the provider name 'invoice_group'.
    SELECT t.id, t.customer_id, round(t.amount_inc_vat, 2) AS payable, coalesce(tgroup.environment, ti.environment) AS environment
    FROM public.customer_invoices t
    LEFT JOIN gridex_invoice_groups.drafts tgroup ON (tgroup.company_id, tgroup.invoice_id) = (t.company_id, t.id)
    LEFT JOIN public.invoice_export_items ti ON (ti.company_id, ti.id) = (t.company_id, t.invoice_export_item_id)
$r$, $r$      AND CASE WHEN tgroup.invoice_id IS NOT NULL THEN p_provider = 'invoice_group'
        ELSE ti.provider = p_provider AND p_provider IN ('capway_aptic', 'file_export', 'nordfin') END
$r$, $r$      AND o.customer_id = tg.customer_id
    LEFT JOIN public.invoice_export_items ox ON (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)
      AND ox.environment = tg.environment AND ox.status IN ('sent', 'disputed', 'credited')
$r$, $r$    WHERE (ox.status IN ('sent', 'disputed') OR (ox.status = 'credited' AND EXISTS (
        SELECT FROM gridex_invoice_groups.single_credit_deduction_approvals ap
        WHERE (ap.company_id, ap.credit_note_id) = (p_company, n.id) AND ap.withdrawn_at IS NULL))
      OR gridex_invoice_groups.group_invoice_delivered_v1(p_company, o.id, tg.environment))
      -- The same contract must be on both invoices; a consolidated invoice has several.
      AND EXISTS (SELECT FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company, o.id) oc
        JOIN gridex_invoice_groups.credit_invoice_contracts_v1(p_company, tg.id) tc ON tc.contract_id = oc.contract_id)
$r$, $r$      FROM gridex_invoice_groups.credit_note_rows_v1(p_company, nt.note_id) l
$r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'public.gridex_customer_credit_balance_v2(uuid,uuid)',
  'ba196d0cdbfab5602b3731285afda2d1288315fdd367961032c780aada03f7ef',
  '41d3d9980c433e5fbe05aecd5a664ddcd986ef8652deb4a8bf55bc22aa5d0459',
  array[$r$      (SELECT ox.status FROM public.invoice_export_items ox
        WHERE (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)) AS export_status,$r$],
  array[$r$      CASE WHEN gridex_invoice_groups.group_invoice_delivered_v1(o.company_id, o.id, 'production') THEN 'sent' ELSE (SELECT ox.status FROM public.invoice_export_items ox
        WHERE (ox.company_id, ox.id) = (o.company_id, o.invoice_export_item_id)) END AS export_status,$r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.protect_draft()',
  '232db4add907dd49a689bceea0897361ab0ea82c4f2fc8f0133df365964de618',
  '3e7d14e69bb629f557351daeb84aaf9098caf71c7d14b7ce27af93ff8d9d7437',
  array[$r$    RAISE EXCEPTION 'invoice_group_draft_requires_group_workflow'$r$],
  array[$r$    -- An issued invoice becomes credited together with its full credit note.
    IF TG_OP='UPDATE' AND OLD.status IN ('issued','sent','paid','overdue') AND NEW.status='credited'
      AND EXISTS(SELECT FROM gridex_invoice_groups.single_credit_notes n
        WHERE (n.company_id,n.original_invoice_id,n.mode,n.issued_by,n.issued_at)=(OLD.company_id,OLD.id,'full',NEW.updated_by,NEW.updated_at))
      AND (to_jsonb(NEW)-ARRAY['status','updated_at','updated_by']) = (to_jsonb(OLD)-ARRAY['status','updated_at','updated_by'])
    THEN RETURN NEW; END IF;
    -- The amount to pay is stored once, from the credit notes deducted when the invoice was issued.
    IF TG_OP='UPDATE' AND OLD.status='issued' AND OLD.credit_deducted_inc_vat IS NULL
      AND NEW.credit_deducted_inc_vat=(SELECT -sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a
        WHERE a.company_id=OLD.company_id AND a.target_invoice_id=OLD.id AND a.released_at IS NULL)
      AND (to_jsonb(NEW)-ARRAY['credit_deducted_inc_vat','amount_to_pay_inc_vat']) = (to_jsonb(OLD)-ARRAY['credit_deducted_inc_vat','amount_to_pay_inc_vat'])
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'invoice_group_draft_requires_group_workflow'$r$]
);

select pg_temp.gridex_group_credit_patch_v1(
  'gridex_invoice_groups.freeze_customer_document()',
  '62678ae60f56264f156d85178ede155c626844036cb6c069db221358cfb2b37a',
  '50607334e45e51984302793ccaaba2b02b7cc0658eaac62c95609cfab44e5642',
  array[$r$l.review_hash=scoped_issue.review_hash),'{}'::jsonb))::text$r$],
  array[$r$l.review_hash=scoped_issue.review_hash),'{}'::jsonb)
   || gridex_invoice_groups.deduct_credits_on_group_invoice_v1(NEW.company_id,NEW.id))::text$r$]
);

drop function pg_temp.gridex_group_credit_patch_v1(text, text, text, text[], text[]);

revoke all on function gridex_invoice_groups.credit_note_rows_v1(uuid, uuid), gridex_invoice_groups.credit_invoice_contracts_v1(uuid, uuid),
  gridex_invoice_groups.group_invoice_delivered_v1(uuid, uuid, text), gridex_invoice_groups.deduct_credits_on_group_invoice_v1(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.gridex_issue_group_invoice_credit_v1(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.gridex_issue_group_invoice_credit_v1(uuid, uuid, uuid, text, uuid) to service_role;

commit;
