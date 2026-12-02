-- OPS-1811B-13: contract coverage in the billing gate uses the actual/confirmed start
-- (or the confirmed supply period), never the planned starts_at.
-- Source qualification, locks and the downstream gate writer are stubbed in this rolled-back transaction.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

create or replace function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as $$ select $$;
create or replace function gridex_regulated_supply.lock_graph_v1() returns void language sql as $$ select $$;
create or replace function gridex_billing_source.lock_values_v1(p_company uuid,p_values uuid[],p_period uuid default null) returns void language sql as $$ select $$;
create or replace function gridex_billing_source.basis_v1(p_company uuid,p_value uuid) returns jsonb language sql
  as $$ select '{"qualified":true,"qualityEstablished":true,"quality":null}'::jsonb $$;
create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
  returns jsonb language sql as $$ select '{"qualified":true}'::jsonb $$;
create or replace function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods,contract public.customer_contracts,start_at timestamptz,end_at timestamptz)
  returns boolean language sql as $$ select false $$;
create or replace function gridex_received_sources.planned_move_out_supply_window_v1(period public.customer_supply_periods,contract public.customer_contracts,start_at timestamptz,end_at timestamptz)
  returns boolean language sql as $$ select false $$;
create or replace function gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2(p_company_id uuid,p_metering_value_id uuid,p_normalized_value_id uuid,p_gate jsonb)
  returns jsonb language sql as $$ select jsonb_build_object('gate','accepted') $$;
grant usage on schema gridex_bilateral_prodat,gridex_regulated_supply,gridex_billing_source,gridex_received_sources to postgres;
grant execute on function gridex_bilateral_prodat.lock_supply_v1(),gridex_regulated_supply.lock_graph_v1(),
  gridex_billing_source.lock_values_v1(uuid,uuid[],uuid),gridex_billing_source.basis_v1(uuid,uuid),
  gridex_received_sources.billing_supply_basis_v1(uuid,uuid,timestamptz,timestamptz),
  gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz),
  gridex_received_sources.planned_move_out_supply_window_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz),
  gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2(uuid,uuid,uuid,jsonb) to postgres;

-- The correction-process triggers need registry rows a schema-only database lacks.
insert into gridex_correction_process.epochs(table_name,complete)
  select t,false from unnest(array['customer_contracts','customer_supply_periods']) t
  where not exists (select from gridex_correction_process.epochs e where e.table_name=t);
set local session_replication_role = replica;
insert into public.companies(id,name,status,is_active) values ('b2000000-0000-4000-8000-000000000001','Gate tenant','active',true);
insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at) values
  ('b2000000-0000-4000-8000-000000000030','b2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000020',
   'b2000000-0000-4000-8000-000000000040','active','2026-02-01');
insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date) values
  ('b2000000-0000-4000-8000-000000000050','b2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000020',
   'b2000000-0000-4000-8000-000000000040','b2000000-0000-4000-8000-000000000030','active','2026-01-15');
insert into public.normalized_metering_values(id,company_id,source_metering_value_id,customer_id,metering_point_id,direction,
  quantity_kwh,period_start,period_end,source_type,source_message_id) values
  ('b2000000-0000-4000-8000-000000000060','b2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000061',
   'b2000000-0000-4000-8000-000000000020','b2000000-0000-4000-8000-000000000040','consumption',1,
   '2026-01-19T23:00:00Z','2026-01-20T00:00:00Z','ediel','b2000000-0000-4000-8000-000000000062');
set local session_replication_role = origin;

create schema gate_test;
create function gate_test.gate() returns jsonb language sql as $$
  select public.gridex_set_metering_billing_gate('b2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000061',
    'b2000000-0000-4000-8000-000000000060',jsonb_build_object('billing_status','billable','billing_gate_status','eligible',
    'supply_period_id','b2000000-0000-4000-8000-000000000050','source_message_id','b2000000-0000-4000-8000-000000000062')) $$;
-- Fixture edits bypass the retention/correction triggers (their catalogs are not seeded here).
create function gate_test.contract(p jsonb) returns void language plpgsql as $$ begin
  perform set_config('session_replication_role','replica',true);
  update public.customer_contracts set starts_at=(p->>'starts_at')::date, actual_start_date=(p->>'actual_start_date')::date,
    confirmed_start_date=(p->>'confirmed_start_date')::date, grid_owner_confirmed_start_at=(p->>'grid_owner_confirmed_start_at')::date
  where id='b2000000-0000-4000-8000-000000000030';
  perform set_config('session_replication_role','origin',true);
end $$;
grant usage on schema gate_test to service_role;
grant execute on all functions in schema gate_test to service_role;

select gate_test.contract('{"starts_at":"2026-02-01","confirmed_start_date":"2026-01-15"}');
set local role service_role;
select lives_ok($$select gate_test.gate()$$,'a switch confirmed before the planned start covers the delivered value');
reset role;
select gate_test.contract('{"starts_at":"2026-02-01","grid_owner_confirmed_start_at":"2026-01-15"}');
set local role service_role;
select lives_ok($$select gate_test.gate()$$,'the grid owner''s confirmed start covers the delivered value');
reset role;
select gate_test.contract('{"starts_at":"2026-02-01"}');
set local role service_role;
select lives_ok($$select gate_test.gate()$$,'without a confirmed contract date the confirmed supply period bounds coverage');
reset role;
select gate_test.contract('{"starts_at":"2026-01-01","actual_start_date":"2026-01-25","confirmed_start_date":"2026-01-10"}');
set local role service_role;
select throws_ok($$select gate_test.gate()$$,'23514','billing_gate_supply_contract_scope_mismatch',
  'a value before the actual start is not covered even though the planned start is earlier');
reset role;
select gate_test.contract('{"starts_at":"2026-01-01","confirmed_start_date":"2026-01-21"}');
set local role service_role;
select throws_ok($$select gate_test.gate()$$,'23514','billing_gate_supply_contract_scope_mismatch',
  'a value before the confirmed start is not covered');

select * from finish();
rollback;
