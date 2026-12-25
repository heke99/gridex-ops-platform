-- 21.7. Disposable, local, synthetic installation database only.
BEGIN;
DO $$
BEGIN
 IF inet_server_addr() IS NOT NULL OR current_database() !~ '^c21data[0-9]*$'
    OR EXISTS (SELECT FROM public.companies) OR EXISTS (SELECT FROM public.ediel_messages)
 THEN RAISE EXCEPTION 'expected empty local installation fixture'; END IF;
END $$;
SET LOCAL TIME ZONE 'UTC';
-- Model imported history. Production triggers are restored at COMMIT,
-- before any migration or observation.
SET LOCAL session_replication_role=replica;
CREATE TEMP TABLE fixture ON COMMIT DROP AS
 SELECT n, gen_random_uuid() company, gen_random_uuid() customer, gen_random_uuid() site,
 gen_random_uuid() point, gen_random_uuid() contract, gen_random_uuid() period
 FROM generate_series(1,3) n;
INSERT INTO public.companies(id,name,slug,customer_number_prefix)
 SELECT company,'Prov '||n,'prov-'||n,'X'||n FROM fixture;
INSERT INTO public.customers(id,company_id,name,customer_number)
 SELECT customer,company,'Provkund '||n,'X'||n||'-000001' FROM fixture;
INSERT INTO public.customer_sites(id,company_id,customer_id)
 SELECT site,company,customer FROM fixture;
INSERT INTO public.metering_points(id,company_id,site_id,customer_id,metering_point_id)
 SELECT point,company,site,customer,'73599999999999900'||n FROM fixture;
INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,metering_point_id)
 SELECT contract,company,customer,site,point FROM fixture;
INSERT INTO public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,status)
 SELECT period,company,customer,point,contract,'2026-01-01','active' FROM fixture;
INSERT INTO public.metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
 SELECT company,customer,site,point,t,t,t+interval '1 hour',n FROM fixture,
 generate_series('2025-12-31 23:00Z'::timestamptz,'2026-12-31 22:00Z',interval '1 hour') t;
INSERT INTO public.normalized_metering_values(company_id,customer_id,customer_site_id,metering_point_id,
 period_start,period_end,quantity_kwh,source_type,source_metering_value_id,supply_period_id)
 SELECT company,customer,site,point,m.period_start,m.period_end,m.value_kwh,'metering_values',m.id,period
 FROM public.metering_values m JOIN fixture ON m.company_id=company AND m.metering_point_id=point;
INSERT INTO public.billing_underlays(company_id,customer_id,metering_point_id,underlay_year,underlay_month,total_kwh,supply_period_id)
 SELECT company,customer,point,2026,k,n*24*((make_date(2026,k,1)+interval '1 month')::date-make_date(2026,k,1)),period
 FROM fixture,generate_series(1,12) k;
INSERT INTO public.customer_invoices(company_id,customer_id,source_system,status,invoice_reference,period_start,period_end,total_kwh)
 SELECT company_id,customer_id,'invoice_group_v1','draft','SYN-'||underlay_month,make_date(2026,underlay_month,1),
 (make_date(2026,underlay_month,1)+interval '1 month')::date,total_kwh FROM public.billing_underlays;
INSERT INTO public.ediel_messages(company_id,customer_id,metering_point_id,environment,direction,message_family,message_code,
 status,message_received_at,created_at,raw_payload)
 SELECT company,customer,point,'test','inbound','UTILTS','E66','received',t,t,
 format('UNB+UNOC:3+60000:14+4000%s:14+%s+%s++23-DDQ-UTILTS++++1''UNZ+0+%s''',n,to_char(t,'YYMMDD:HH24MI'),r,r)
 FROM fixture,generate_series('2025-12-31 23:00Z'::timestamptz,'2026-12-31 22:00Z',interval '1 hour') t,
 LATERAL (SELECT to_char(t,'YYYYMMDDHH24')||n r) ref;
COMMIT;
ANALYZE public.metering_values, public.normalized_metering_values, public.ediel_messages;
