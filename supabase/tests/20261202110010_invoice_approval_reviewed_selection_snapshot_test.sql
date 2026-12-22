-- OPS-1811-08: a first invoice approval binds the reviewed invoice version of the shown selection.
-- OPS-1711-71, OPS-1811B-05, DELIVERY01.05: it stores the verified file/export snapshot and its sha256;
-- a snapshot that differs from the tenant's current rows is refused, and later live changes leave it frozen.
-- Neighbouring guards (sources, price timeline, case hold) are stubbed inside this rolled-back transaction.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create or replace function public.ediel_require_invoice_source_copies_available_v1(p_company_id uuid,p_underlay_id uuid,p_invoice_id uuid default null,p_export_item_id uuid default null) returns void language sql as $$ select $$;
create or replace function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(p_company uuid,p_underlay uuid,p_first_output boolean default false) returns text language sql as $$ select null::text $$;
create or replace function gridex_case_confirmation.require_underlay_invoice_open_v1(p_company uuid,p_underlay uuid) returns void language sql as $$ select $$;
create or replace function gridex_billing_source.require_current_invoice_price_timeline_v1(p_company uuid,p_underlay uuid) returns void language sql as $$ select $$;
create or replace function gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company uuid,p_underlays uuid[]) returns void language sql as $$ select $$;
create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text) returns boolean language sql as $$ select true $$;
-- No tombstone exists in this fixture; the retention redaction qualifier is a neighbouring guard.
create or replace function public.ediel_is_qualified_finance_retention_transition_v1(p_schema text,p_table text,p_old jsonb,p_new jsonb) returns boolean language sql as $$ select false $$;
grant usage on schema gridex_billing_source, gridex_case_confirmation to postgres;
grant execute on function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(uuid,uuid,boolean),
  gridex_case_confirmation.require_underlay_invoice_open_v1(uuid,uuid),
  gridex_billing_source.require_current_invoice_price_timeline_v1(uuid,uuid),
  gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[]),
  gridex_billing_source.frozen_ordinary_invoice_source_v1(jsonb) to postgres;
grant select on gridex_billing_source.underlay_bindings to postgres;

-- A schema-only database has the minimal auth.users stub; add the columns GoTrue owns in production.
alter table auth.users add column if not exists email_confirmed_at timestamptz,
  add column if not exists deleted_at timestamptz, add column if not exists banned_until timestamptz;
-- Schema-only databases lack the seeded retention catalog rows the finance-copy triggers read.
insert into gridex_ediel_retention.finance_class_catalog values
  ('invoice_calculation_body','public','customer_invoices','id',ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot'],'ediel.retention.invoice_copy_evidence','invoice','redact_finance_copy_body'),
  ('invoice_export_item_body','public','invoice_export_items','id',ARRAY['request_payload','response_payload','error_payload','status_payload','metadata'],'ediel.retention.invoice_copy_evidence','item','redact_finance_copy_body')
  on conflict do nothing;
insert into gridex_ediel_retention.invoice_file_catalog values ('customer_invoice_pdf_bytes','customer_invoices','pdf_path')
  on conflict do nothing;
-- The event/outbox retention guards need catalog rows a schema-only database lacks; the
-- approval event itself is outside this proof, so only those two tables' guards are paused.
alter table public.domain_events disable trigger user;
alter table public.event_outbox disable trigger user;
-- Schema-only databases lack the seeded correction-process registry rows the always-on triggers read.
insert into gridex_correction_process.epochs(table_name,complete)
  select t, false from unnest(array['customer_contracts','customer_sites','metering_points']) t
  where not exists (select from gridex_correction_process.epochs e where e.table_name=t);
set local session_replication_role = replica;
insert into public.companies(id,name,status,is_active,invoice_export_target_system,billing_provider_environment) values
  ('a2000000-0000-4000-8000-000000000001','Approval tenant A','active',true,'file_export','test'),
  ('a2000000-0000-4000-8000-000000000002','Approval tenant B','active',true,'file_export','test');
insert into auth.users(id,email_confirmed_at) values ('a2000000-0000-4000-8000-000000000010',now());
insert into public.user_profiles(id,user_status) values ('a2000000-0000-4000-8000-000000000010','active');
insert into public.customers(id,company_id,customer_number,name,customer_type,personal_number) values
  ('a2000000-0000-4000-8000-000000000020','a2000000-0000-4000-8000-000000000001','A-1','Reviewed customer','private','19900101-1234');
insert into public.customer_contracts(id,company_id,customer_id,contract_name,starts_at,binding_months) values
  ('a2000000-0000-4000-8000-000000000030','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000020','Reviewed contract','2026-01-01',12),
  ('a2000000-0000-4000-8000-000000000031','a2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000021','Foreign contract','2026-01-01',36);
insert into public.billing_underlays(id,company_id,customer_id,customer_contract_id,status,readiness_status,missing_values_count,total_kwh,price_area) values
  ('a2000000-0000-4000-8000-000000000040','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000020',
   'a2000000-0000-4000-8000-000000000030','validated','ready',0,10,'SE3');
insert into public.pricing_runs(id,company_id,billing_underlay_id,status,locked_at,total_ex_vat,vat_amount,total_inc_vat) values
  ('a2000000-0000-4000-8000-000000000050','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000040','locked',now(),100,25,125);
insert into public.invoice_export_runs(id,company_id,billing_month,provider,environment) values
  ('a2000000-0000-4000-8000-000000000060','a2000000-0000-4000-8000-000000000001','2026-11','file_export','test');
insert into public.invoice_export_items(id,company_id,export_run_id,customer_id,customer_contract_id,billing_underlay_id,pricing_run_id,
  status,metadata,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,provider,environment) values
  ('a2000000-0000-4000-8000-000000000070','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000060',
   'a2000000-0000-4000-8000-000000000020','a2000000-0000-4000-8000-000000000030','a2000000-0000-4000-8000-000000000040',
   'a2000000-0000-4000-8000-000000000050','pending','{}',10,100,25,125,'file_export','test');
insert into public.customer_invoices(id,company_id,invoice_export_item_id,customer_id,billing_underlay_id,customer_contract_id,status,
  invoice_reference,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,price_area_code,calculation_snapshot_sha256,metadata) values
  ('a2000000-0000-4000-8000-000000000080','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000070',
   'a2000000-0000-4000-8000-000000000020','a2000000-0000-4000-8000-000000000040','a2000000-0000-4000-8000-000000000030','draft',
   'approval-ref',10,100,25,125,'SE3',repeat('a',64),'{}');
insert into public.billing_export_runs(id,company_id,period_month) values
  ('a2000000-0000-4000-8000-000000000090','a2000000-0000-4000-8000-000000000001','2026-11');
insert into public.billing_export_run_items(id,company_id,billing_export_run_id,invoice_recipient,invoice_address_snapshot) values
  ('a2000000-0000-4000-8000-000000000070','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000090',
   'Reviewed recipient','{"street":"Reviewed street","postal_code":"12345","city":"Stad","country":"SE"}');
set local session_replication_role = origin;

-- The service builds the snapshot from the rows it read; this mirrors that projection.
create schema approval_test;
create function approval_test.section(row_data jsonb, cols text[]) returns jsonb language sql as $$
  select case when row_data is null then 'null'::jsonb
    else (select jsonb_object_agg(e.key,e.value) from jsonb_each(row_data) e where e.key=any(cols)) end $$;
create function approval_test.snapshot() returns jsonb language sql as $$
  select jsonb_build_object('schema','gridex_invoice_approval_snapshot_v1',
    'customer',approval_test.section((select to_jsonb(c) from public.customers c where c.id='a2000000-0000-4000-8000-000000000020'),
      array['id','customer_number','external_customer_id','customer_type','name','full_name','company_name','first_name','last_name',
        'org_number','personal_number','vat_number','email','phone','invoice_channel','street','address_line_1','full_address','postal_code','city','country']),
    'site','null'::jsonb,'metering_point','null'::jsonb,
    'contract',approval_test.section((select to_jsonb(c) from public.customer_contracts c where c.id='a2000000-0000-4000-8000-000000000030'),
      array['id','contract_name','contract_number','contract_type','actual_start_date','actual_start_at','confirmed_start_date','confirmed_start_at',
        'starts_at','expected_start_at','ends_at','binding_months','notice_months','auto_renew_enabled','fixed_price_ore_per_kwh',
        'spot_markup_ore_per_kwh','markup_ore_per_kwh','monthly_fee_sek']),
    'distribution',approval_test.section((select to_jsonb(r) from public.billing_export_run_items r where r.id='a2000000-0000-4000-8000-000000000070'),
      array['id','invoice_recipient','invoice_email','invoice_reference','invoice_address_snapshot']),
    'payment_terms',jsonb_build_object('payment_days',20,'basis','file_default')) $$;
create function approval_test.context(extra jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'item',(select to_jsonb(i) from public.invoice_export_items i where i.id='a2000000-0000-4000-8000-000000000070'),
    'invoice',(select to_jsonb(i) from public.customer_invoices i where i.id='a2000000-0000-4000-8000-000000000080'),
    'underlay',(select to_jsonb(u) from public.billing_underlays u where u.id='a2000000-0000-4000-8000-000000000040'),
    'pricing_run',(select to_jsonb(p) from public.pricing_runs p where p.id='a2000000-0000-4000-8000-000000000050'),
    'invoice_snapshot',approval_test.snapshot(),'invoice_snapshot_sha256',repeat('5',64),
    'reviewed',jsonb_build_object('selection_sha256',repeat('e',64),
      'invoice_export_item_id','a2000000-0000-4000-8000-000000000070','customer_invoice_id','a2000000-0000-4000-8000-000000000080',
      'calculation_snapshot_sha256',repeat('a',64))) || extra $$;
create function approval_test.approve(ctx jsonb) returns jsonb language sql as $$
  select public.gridex_approve_invoice_export_item_v1('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000070',
    'a2000000-0000-4000-8000-000000000010',ctx,repeat('c',64)) $$;
grant usage on schema approval_test to service_role;
grant execute on all functions in schema approval_test to service_role;

set local role service_role;
set local request.jwt.claim.role = 'service_role';

-- OPS-1811-08
select throws_ok($$select approval_test.approve(approval_test.context('{}') - 'reviewed')$$, '22023', 'invoice_approval_context_required',
  'a first approval without the reviewed selection entry is refused');
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('reviewed',
    (approval_test.context('{}')->'reviewed') || jsonb_build_object('calculation_snapshot_sha256',repeat('b',64))))$$,
  '40001', 'invoice_approval_selection_changed', 'an invoice version other than the shown one is refused');
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('reviewed',
    (approval_test.context('{}')->'reviewed') || jsonb_build_object('customer_invoice_id','a2000000-0000-4000-8000-000000000081')))$$,
  '40001', 'invoice_approval_selection_changed', 'another invoice than the shown one is refused');

-- OPS-1711-71 / OPS-1811B-05
select throws_ok($$select approval_test.approve(approval_test.context('{}') - 'invoice_snapshot')$$, '22023', 'invoice_approval_snapshot_required',
  'a first approval without the frozen snapshot is refused');
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('invoice_snapshot',
    jsonb_set(approval_test.snapshot(),'{customer,personal_number}','"20000101-9999"')))$$,
  '40001', 'invoice_approval_context_changed', 'a snapshot identity number that differs from the customer row is refused');
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('invoice_snapshot',
    jsonb_set(approval_test.snapshot(),'{distribution,invoice_recipient}','"Other recipient"')))$$,
  '40001', 'invoice_approval_context_changed', 'a snapshot recipient that differs from the prepared distribution is refused');
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('invoice_snapshot',
    jsonb_set(approval_test.snapshot(),'{payment_terms,basis}','"provider_config"')))$$,
  '22023', 'invoice_approval_snapshot_required', 'a file approval must freeze the file payment term');
reset role;
set local session_replication_role = replica;
update public.billing_underlays set customer_contract_id='a2000000-0000-4000-8000-000000000031' where id='a2000000-0000-4000-8000-000000000040';
update public.invoice_export_items set customer_contract_id='a2000000-0000-4000-8000-000000000031' where id='a2000000-0000-4000-8000-000000000070';
set local session_replication_role = origin;
set local role service_role;
select throws_ok($$select approval_test.approve(approval_test.context('{}') || jsonb_build_object('invoice_snapshot',
    jsonb_set(approval_test.snapshot(),'{contract}',approval_test.section((select to_jsonb(c) from public.customer_contracts c
      where c.id='a2000000-0000-4000-8000-000000000031'),array['id','contract_name','starts_at','binding_months']))))$$,
  '40001', 'invoice_approval_context_changed', 'another tenant''s contract is never frozen into the approval');
reset role;
set local session_replication_role = replica;
update public.billing_underlays set customer_contract_id='a2000000-0000-4000-8000-000000000030' where id='a2000000-0000-4000-8000-000000000040';
update public.invoice_export_items set customer_contract_id='a2000000-0000-4000-8000-000000000030' where id='a2000000-0000-4000-8000-000000000070';
set local session_replication_role = origin;
set local role service_role;

-- Accepted approval stores the exact snapshot, its hash and the reviewed selection on both copies.
create temporary table receipt on commit drop as select approval_test.approve(approval_test.context('{}')) as r;
select is((select r->>'approved_now' from receipt), 'true', 'the reviewed and verified invoice is approved');
select is((select metadata#>'{approval,invoice_snapshot}' from public.invoice_export_items where id='a2000000-0000-4000-8000-000000000070'),
  approval_test.snapshot(), 'the item approval stores the verified snapshot');
select is((select metadata#>>'{approval,invoice_snapshot_sha256}' from public.invoice_export_items where id='a2000000-0000-4000-8000-000000000070'),
  repeat('5',64), 'the snapshot hash is stored');
select is((select metadata->'approval' from public.customer_invoices where id='a2000000-0000-4000-8000-000000000080'),
  (select metadata->'approval' from public.invoice_export_items where id='a2000000-0000-4000-8000-000000000070'),
  'the invoice mirror stores the identical approval with the selection hash');
reset role;
update public.customers set personal_number='20000101-9999', name='Live name' where id='a2000000-0000-4000-8000-000000000020';
set local role service_role;
select is((select r->>'approved_now' from (select approval_test.approve(approval_test.context('{}')) r) x), 'false',
  'a replay after a live change returns the stored approval');
select is((select metadata#>>'{approval,invoice_snapshot,customer,personal_number}' from public.invoice_export_items
  where id='a2000000-0000-4000-8000-000000000070'), '19900101-1234', 'the approved identity number stays frozen');

select * from finish();
rollback;
