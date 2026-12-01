-- scenario: K09. Native proof for migration 20261202100001 on a full schema.sql load
-- (container fixscen-db, --network none). Expects NOTICE K09_PASS; rolls back.
-- K09 native proof: run inside one transaction and roll back.
\set ON_ERROR_STOP on
begin;
set local session_replication_role = replica;
alter table public.companies disable trigger all;
alter table public.customers disable trigger all;
alter table public.customer_sites disable trigger all;
alter table public.metering_points disable trigger all;
alter table public.customer_supply_periods disable trigger all;
alter table public.metering_values disable trigger all;
insert into public.companies(id,name) values ('c0000000-0000-4000-8000-000000000001','Alfa'),('c0000000-0000-4000-8000-000000000002','Beta');
insert into public.customers(id,company_id,customer_number) values
 ('a0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','K1'),
 ('a0000000-0000-4000-8000-000000000002','c0000000-0000-4000-8000-000000000002','K2');
insert into public.customer_sites(id,company_id,customer_id,street) values
 ('5a000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Gamla vägen 1'),
 ('5a000000-0000-4000-8000-00000000000b','c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Nya gatan 2'),
 ('5a000000-0000-4000-8000-00000000000f','c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','Annans 9');
insert into public.metering_points(id,company_id,customer_id,customer_site_id,site_id,measurement_type,meter_point_id) values
 ('9a000000-0000-4000-8000-00000000000a','c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','5a000000-0000-4000-8000-00000000000a','5a000000-0000-4000-8000-00000000000a','consumption','735999000000000001'),
 ('9a000000-0000-4000-8000-00000000000b','c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','5a000000-0000-4000-8000-00000000000b','5a000000-0000-4000-8000-00000000000b','consumption','735999000000000002'),
 ('9a000000-0000-4000-8000-00000000000f','c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','5a000000-0000-4000-8000-00000000000f','5a000000-0000-4000-8000-00000000000f','consumption','735999000000000009');
insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,status,start_date,actual_start_date,market_start_at) values
 ('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000a','active','2026-11-01','2026-11-01','2026-10-31T23:00:00Z'),
 ('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000b','active','2026-11-01','2026-11-01','2026-10-31T23:00:00Z'),
 ('c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','9a000000-0000-4000-8000-00000000000f','active','2026-11-01','2026-11-01','2026-10-31T23:00:00Z');
insert into public.metering_values(id,company_id,customer_id,metering_point_id,direction,reading_type,value_kwh,period_start,period_end,is_current,revision_status) values
 (gen_random_uuid(),'c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000a','consumption','consumption',1,'2026-11-10T10:00:00Z','2026-11-10T11:00:00Z',true,'current'),
 (gen_random_uuid(),'c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000a','consumption','consumption',2,'2026-11-10T11:00:00Z','2026-11-10T12:00:00Z',true,'current'),
 (gen_random_uuid(),'c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000a','consumption','consumption_old_revision',40,'2026-11-10T11:00:00Z','2026-11-10T12:00:00Z',false,'superseded'),
 (gen_random_uuid(),'c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','9a000000-0000-4000-8000-00000000000b','consumption','consumption',5,'2026-11-12T10:00:00Z','2026-11-12T11:00:00Z',true,'current'),
 (gen_random_uuid(),'c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','9a000000-0000-4000-8000-00000000000f','consumption','consumption',99,'2026-11-12T10:00:00Z','2026-11-12T11:00:00Z',true,'current');
set local session_replication_role = origin;
alter table public.companies enable trigger all;
alter table public.customers enable trigger all;
alter table public.customer_sites enable trigger all;
alter table public.metering_points enable trigger all;
alter table public.customer_supply_periods enable trigger all;
alter table public.metering_values enable trigger all;
create temp table result as
select public.gridex_portal_consumption_page_v1('c0000000-0000-4000-8000-000000000001', array['a0000000-0000-4000-8000-000000000001']::uuid[], '2026-11-01', '2026-11-30') as page;
select jsonb_pretty(jsonb_path_query_array(page, '$.site_months[*] ? (@.month_key == "2026-11")')) from result;
select jsonb_path_query_array(page, '$.months[*].total_kwh') as month_totals from result;
do $assert$
declare p jsonb := (select page from result); a numeric; b numeric; n int;
begin
  select (x->>'total_kwh')::numeric into a from jsonb_array_elements(p->'site_months') x where x->>'site_id' = '5a000000-0000-4000-8000-00000000000a' and x->>'month_key' = '2026-11';
  select (x->>'total_kwh')::numeric into b from jsonb_array_elements(p->'site_months') x where x->>'site_id' = '5a000000-0000-4000-8000-00000000000b' and x->>'month_key' = '2026-11';
  select count(*) into n from jsonb_array_elements(p->'site_months') x where x->>'site_id' = '5a000000-0000-4000-8000-00000000000f';
  if a is distinct from 3 or b is distinct from 5 or n <> 0 then
    raise exception 'K09_FAIL site A=% B=% foreign=%', a, b, n;
  end if;
  if (select sum((x->>'total_kwh')::numeric) from jsonb_array_elements(p->'months') x where x->>'month_key' = '2026-11') is distinct from 8 then
    raise exception 'K09_FAIL month total changed';
  end if;
  raise notice 'K09_PASS site A=3 B=5 foreign=0, month=8';
end
$assert$;
rollback;
