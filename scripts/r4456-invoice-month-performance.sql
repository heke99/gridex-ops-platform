-- r4456: 15.1. Run only inside the rollback transaction of the local test.
-- Same qualification boundary as billingUnderlayFixture. Inputs represent accepted values
-- and a verified supply. Underlay writes, price locking and invoice creation use real SQL.
DO $check$
BEGIN
 IF current_database() <> 'c151' OR inet_server_addr() IS NOT NULL
    OR coalesce(current_setting('bench.company',true),'') NOT IN ('1','2','3')
    OR EXISTS (SELECT FROM public.companies) OR EXISTS (SELECT FROM public.customer_invoices)
 THEN RAISE EXCEPTION 'empty_local_billing_benchmark_required'; END IF;
END $check$;
create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid, p_source uuid, p_transaction text) returns jsonb language sql as
      $f$ select contract from gridex_utilts_binding.contracts where (company_id, source_message_id, transaction_id) = (p_company, p_source, p_transaction) $f$;
create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz) returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$;
create or replace function gridex_billing_source.bases_v1(p_company uuid, p_values uuid[], p_precision boolean, p_capture boolean) returns jsonb language sql as
      $f$ select coalesce(jsonb_agg(jsonb_build_object('b', jsonb_build_object('qualified', true, 'quality', null, 'qualityEstablished', true, 'productCode', n.product_code, 'registerCode', n.register_code,
        'version', 1, 'reason', null, 'normalizedValueId', n.id, 'sourceMessageId', n.source_message_id, 'quantityType', '136',
        'quantityKwh', gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i), '[]') from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$;
-- Only fixture creation is outside the trigger path. Normal triggers apply during the benchmark.
set local session_replication_role=replica;
create function pg_temp.uid(n integer) returns uuid language sql immutable as $$select ('82000000-0000-4000-8000-'||lpad(to_hex(n),12,'0'))::uuid$$;
insert into auth.users(id,email) values(pg_temp.uid(3),'staff@example.test');
insert into public.user_profiles(id,email,user_status) values(pg_temp.uid(3),'staff@example.test','active');
create temp table cohort as select i,pg_temp.uid(1+((i-1)%3)) c, pg_temp.uid(100+i*10) u,pg_temp.uid(101+i*10) site,pg_temp.uid(102+i*10) pt, pg_temp.uid(103+i*10) sp,
pg_temp.uid(104+i*10) ct,pg_temp.uid(105+i*10) pr,pg_temp.uid(106+i*10) msg,pg_temp.uid(107+i*10) v,pg_temp.uid(108+i*10) plan,
case when i%2=1 then 15 else 60 end mins from generate_series(1,100) i where (i-1)%3 = current_setting('bench.company')::integer-1;
insert into public.companies(id,name,status,is_active,billing_automation_enabled,invoice_export_enabled,invoice_export_target_system,billing_provider_environment)
select distinct c,c::text,'active',true,true,true,'file_export','test' from cohort;
insert into public.company_memberships(company_id,user_id,status,is_active)
select distinct c,pg_temp.uid(3),'active',true from cohort;
insert into public.customers(id,company_id,customer_number) select u,c,(1000+i)::text from cohort;
insert into public.customer_sites(id,company_id,customer_id) select site,c,u from cohort;
insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type)
select pt,c,u,site,site,(735999000000000000+i)::text,'consumption' from cohort;
insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date)
select sp,c,u,pt,ct,'active','2026-01-01' from cohort;
insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at,contract_price_snapshot_id,price_area_used,price_plan_version_id)
select ct,c,u,pt,'active','2026-01-01',pr,'SE3',v from cohort;
insert into public.contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,source,pricing_model,snapshot_schema_version,base_price_components_snapshot)
select pr,c,u,ct,v,'{"snapshot_schema":"gridex_contract_pricing_v7_signed_receipt","pricing_model":"fixed","price_area":"SE3","energy_direction":"consumption","fixed_price_ore_per_kwh":99,"vat_rate":25}',repeat('a',64),'2026-01-01','signature_prepare','fixed','gridex_contract_pricing_v7_signed_receipt','[{"source_type":"fixed","weight_percent":100,"price_area":"SE3","fixed_price_sek_per_kwh":0.99}]' from cohort;
insert into public.price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256)
select v,c,plan,1,'active',now(),repeat('a',64) from cohort;
insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload)
select msg,c,'inbound','UTILTS','E66','test','UNH+1+UTILTS:D:02B:UN:E5SE5A''BGM+E66+1+9+AB''IDE+24+TX1''LOC+172+735999260731000007::9''CCI+++E02::260''CAV+E01::260''CCI+++E12::260''CAV+E17::260''SEQ++1''UNT+9+1''' from cohort;
create temp table vals as select *,gen_random_uuid() mid,gen_random_uuid() nid,
timestamptz '2026-10-31 23:00Z' + interval '1 minute'*(j*mins) a,timestamptz '2026-10-31 23:00Z' + interval '1 minute'*((j+1)*mins) b,((i+j)%21+51)*0.01 kwh from cohort cross join lateral generate_series(0,43200/mins-1) j;
insert into public.metering_values(id,company_id,customer_id,metering_point_id,value_kwh,period_start,period_end,read_at,canonical_dedupe_key,source_message_id,source_transaction_id)
select mid,c,u,pt,kwh,a,b,b,mid::text,msg,msg::text from vals;
insert into public.normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction,billing_gate_snapshot)
select nid,c,u,site,pt,sp,a,b,kwh,'ediel_utilts',msg,mid,'billable','eligible','8716867000030',msg::text||'|','consumption','{"status":"eligible"}' from vals;
insert into public.metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
select c,mid,nid,msg,'TX1' from vals;
update companies set billing_settings='{"payment_terms":{"due_days":30},"invoice_profile":{"id":"a","status":"active","distribution_method":"customer_choice","ocr_policy":"invoice_number","payment_reference_policy":"ocr"}}' where id in (select c from cohort);
update companies set org_number='559999999'||right(id::text,1) where id in (select c from cohort);
update customers set status='active',full_name='Prov Kund',invoice_email=id::text||'@example.test' where id in (select u from cohort);
update customer_contracts set invoice_recipient='Prov Kund',invoice_email=id::text||'@example.test',vat_rate=25 where id in (select ct from cohort);
insert into billing_provider_connections(company_id,provider,environment,status) select distinct c,'file_export','test','active' from cohort;
set local session_replication_role=origin;

analyze public.normalized_metering_values;
analyze public.metering_value_sources;
analyze public.metering_values;
analyze public.ediel_messages;
