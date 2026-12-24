-- r4456: 14.2b, G2-BRP-ANSVAR. Enbart i en ny, lokal provdatabas med schemat och 14.2.
-- Kör på nytt efter 14.2b. Samma månadsavstämning, 1 000 punkter i ett nätområde.
-- Använd samma grunddata som i loadRetentionCatalogs. Ett dygnsvärde per punkt och dag.
-- Klockan startar efter förberedelserna. Båda körningarna avslutas med ROLLBACK.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL session_replication_role=replica;
INSERT INTO gridex_correction_process.epochs(table_name)
  SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  WHERE t.tgname='e035_process_after_write' ON CONFLICT DO NOTHING;
CREATE TEMP TABLE sample ON COMMIT DROP AS
  SELECT n, '142b0000-0000-4000-8000-000000000001'::uuid company, gen_random_uuid() customer,
    gen_random_uuid() point, gen_random_uuid() site, gen_random_uuid() contract, gen_random_uuid() supply,
    gen_random_uuid() bill FROM generate_series(1,1000) n;
INSERT INTO public.companies(id,name,status,is_active,billing_provider_environment)
  SELECT DISTINCT company,'Elhandel','active',true,'production' FROM sample;
INSERT INTO public.customers(id,company_id,customer_type,full_name)
  SELECT customer,company,'private','Syntetisk kund' FROM sample;
INSERT INTO public.customer_sites(id,company_id,customer_id) SELECT site,company,customer FROM sample;
INSERT INTO public.metering_points(id,company_id,customer_id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
  SELECT point,company,customer,site,'7359998880'||lpad(n::text,8,'0'),'54321','TES' FROM sample;
INSERT INTO public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
  SELECT supply,company,customer,point,contract,'2027-01-01','2027-01-01 00:00+01' FROM sample;
INSERT INTO public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
    billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
    total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
  SELECT bill,company,customer,point,contract,supply,'2027-01-01','2027-02-01',2027,1,
    31,0,93,123.45,'normalized_metering_values','ready','validated','{}' FROM sample;
WITH sources AS (
  INSERT INTO public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
    period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
  SELECT company,customer,point,supply,d,d+interval '24 hours',3,'ediel_utilts','TES','billable','eligible'
  FROM sample CROSS JOIN generate_series('2027-01-01 00:00+01'::timestamptz,
    '2027-01-31 00:00+01'::timestamptz,interval '24 hours') d
  RETURNING *
)
INSERT INTO public.billing_underlay_items(company_id,billing_underlay_id,customer_id,metering_point_id,contract_id,
  source_normalized_metering_value_id,source_table,period_start,period_end,quantity,quantity_kwh,unit,grid_area)
  SELECT company,bill,customer,point,contract,id,'normalized_metering_values',period_start,period_end,quantity_kwh,quantity_kwh,unit,grid_area
    FROM sources JOIN sample ON company_id=company AND point=metering_point_id;
INSERT INTO public.automation_locks(lock_key,company_id,lock_token,locked_at,expires_at)
  SELECT 'billing-monthly-prepare:'||company||':2027-01',company,gen_random_uuid(),now(),now()+interval '6 hours' FROM sample LIMIT 1;
INSERT INTO public.billing_automation_runs(company_id,billing_year,billing_month,period_month,status,lock_key,lock_token)
  SELECT company_id,2027,1,'2027-01','running',lock_key,lock_token FROM public.automation_locks
    WHERE company_id='142b0000-0000-4000-8000-000000000001';
SET LOCAL session_replication_role=origin;
ANALYZE public.billing_underlays;
ANALYZE public.billing_underlay_items;
ANALYZE public.normalized_metering_values;
ANALYZE public.metering_points;
ANALYZE public.customer_supply_periods;
ANALYZE public.customer_operation_tasks;
DO $measure$
DECLARE
  started timestamptz:=clock_timestamp();
  r public.billing_automation_runs;
  item record;
  held integer:=0;
  tasks integer;
BEGIN
  SELECT * INTO STRICT r FROM public.billing_automation_runs WHERE company_id='142b0000-0000-4000-8000-000000000001';
  FOR item IN SELECT n,bill FROM sample WHERE company=r.company_id ORDER BY n LOOP
    held:=held+(public.gridex_reconcile_brp_days_v1(r.company_id,r.id,r.lock_token,item.bill)->>'heldDays')::integer;
    IF item.n%100=0 THEN RAISE NOTICE 'Punkter %, tid %',item.n,clock_timestamp()-started; END IF;
  END LOOP;
  SELECT count(*) INTO tasks FROM public.customer_operation_tasks WHERE company_id=r.company_id AND task_type='brp_daily_review' AND status='open';
  RAISE NOTICE 'Dygn %, öppna ärenden %, tid %',held,tasks,clock_timestamp()-started;
  IF held IS DISTINCT FROM 31000 THEN RAISE EXCEPTION 'Ofullständig avstämning'; END IF;
  IF to_regclass('gridex_brp_changes.review_periods') IS NOT NULL THEN
    IF tasks<>1 OR NOT EXISTS (
      SELECT FROM public.customer_operation_tasks WHERE company_id=r.company_id AND task_type='brp_daily_review'
        AND status='open' AND customer_id IS NULL AND metering_point_id IS NULL
        AND metadata @> '{"gridArea":"TES","marketDayFrom":"2027-01-01","marketDayTo":"2027-01-31","pointCount":1000}'
    ) THEN RAISE EXCEPTION 'Väntade ett ärende för hela området med 1 000 mätpunkter'; END IF;
  ELSIF tasks<>31000 THEN
    RAISE EXCEPTION 'Väntade 31 000 ärenden i ursprungsversionen';
  END IF;
END $measure$;
ROLLBACK;
