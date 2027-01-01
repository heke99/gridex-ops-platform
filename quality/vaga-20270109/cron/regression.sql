-- This check runs before timing and rolls back even its successful case.
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
SET LOCAL row_security = on;
DO $$
DECLARE
  tenant uuid;
  other_tenant uuid;
  run_id uuid;
  points uuid[];
  answer jsonb;
  expected integer;
BEGIN
  IF has_function_privilege('authenticated', 'public.gridex_store_missing_forecast_batch_v1(uuid,uuid,uuid[],date,date)', 'execute')
      OR has_function_privilege('anon', 'public.gridex_store_missing_forecast_batch_v1(uuid,uuid,uuid[],date,date)', 'execute') THEN
    RAISE EXCEPTION 'forecast_batch_grant';
  END IF;
  SELECT id INTO STRICT tenant FROM public.companies WHERE name='Extra 4';
  SELECT id INTO STRICT other_tenant FROM public.companies WHERE name='Extra 5';
  SELECT array_agg(id ORDER BY id) INTO points FROM public.metering_points WHERE company_id=tenant;
  INSERT INTO public.forecast_runs(company_id,forecast_type,period_start,period_end,status,method)
  VALUES (tenant,'consumption','2026-12-01','2027-01-01','running','hybrid') RETURNING id INTO run_id;
  BEGIN
    PERFORM public.gridex_store_missing_forecast_batch_v1(other_tenant,run_id,points,'2026-12-01','2027-01-01');
    RAISE EXCEPTION 'forecast_batch_foreign_run';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.gridex_store_missing_forecast_batch_v1(tenant,run_id,points[2:250],'2026-12-01','2027-01-01');
    RAISE EXCEPTION 'forecast_batch_partial';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  UPDATE public.metering_points SET estimated_annual_consumption_kwh=1 WHERE company_id=tenant AND id=points[1];
  answer := public.gridex_store_missing_forecast_batch_v1(tenant,run_id,points,'2026-12-01','2027-01-01');
  IF answer IS DISTINCT FROM '{"applied":false}'::jsonb OR EXISTS (
      SELECT FROM public.forecast_run_items WHERE forecast_run_id=run_id)
      OR EXISTS (SELECT FROM public.data_quality_issues WHERE issue_type='forecast_basis_missing') THEN
    RAISE EXCEPTION 'forecast_batch_expected_individual';
  END IF;
  UPDATE public.metering_points SET estimated_annual_consumption_kwh=0 WHERE company_id=tenant AND id=points[1];
  UPDATE public.customer_sites SET annual_consumption_kwh=100 WHERE company_id=tenant AND id=(
    SELECT site_id FROM public.metering_points WHERE company_id=tenant AND id=points[1]);
  IF public.gridex_store_missing_forecast_batch_v1(tenant,run_id,points,'2026-12-01','2027-01-01')
      IS DISTINCT FROM '{"applied":false}'::jsonb THEN
    RAISE EXCEPTION 'forecast_batch_site_estimate';
  END IF;
  UPDATE public.customer_sites SET annual_consumption_kwh=NULL WHERE company_id=tenant;
  UPDATE public.metering_points SET estimated_annual_consumption_kwh=NULL WHERE company_id=tenant AND id=points[1];
  answer := public.gridex_store_missing_forecast_batch_v1(tenant,run_id,points,'2026-12-01','2027-01-01');
  IF answer IS DISTINCT FROM jsonb_build_object('applied',true,'companyId',tenant,'runId',run_id,'items',250)
    OR (SELECT count(*) FROM public.forecast_run_items WHERE forecast_run_id=run_id AND company_id=tenant
       AND method='missing_basis' AND confidence_score=0 AND forecast_kwh IS NULL AND actual_kwh IS NULL) <> 250
    OR (SELECT count(*) FROM public.data_quality_issues WHERE company_id=tenant
       AND issue_type='forecast_basis_missing' AND period_month='2026-12-01' AND status='open') <> 250 THEN
    RAISE EXCEPTION 'forecast_batch_receipts';
  END IF;
  PERFORM public.gridex_scan_data_quality_v1(tenant,'2026-12-01',NULL);
  SELECT count(*) INTO expected FROM public.gridex_actionable_data_quality_issues_v
   WHERE company_id=tenant AND source='gridex_data_quality';
  IF NOT EXISTS (SELECT FROM public.dashboard_alerts WHERE company_id=tenant AND alert_type='data_quality'
      AND status='open' AND split_part(title,' ',1)=expected::text) THEN
    RAISE EXCEPTION 'quality_summary_count';
  END IF;
  UPDATE public.data_quality_issues SET status='resolved',resolved_at=now(),updated_at=now(),resolution_reason='condition_cleared' WHERE company_id=tenant;
  PERFORM public.gridex_reconcile_dashboard_alerts_v1(tenant);
  IF EXISTS (SELECT FROM public.dashboard_alerts WHERE company_id IN (tenant,other_tenant)
      AND source='gridex_data_quality' AND status='open') THEN RAISE EXCEPTION 'quality_alert_closure'; END IF;
END;
$$;
ROLLBACK;

-- Exactly the first instant of the twelve-month history in Stockholm (summer).
BEGIN;
SET LOCAL session_replication_role=replica;
INSERT INTO public.metering_values(company_id,customer_id,metering_point_id,period_start,read_at,value_kwh)
  SELECT p.company_id,p.customer_id,p.id,'2025-06-30T22:00Z','2025-06-30T22:15Z',1
  FROM public.metering_points p JOIN public.companies c ON c.id=p.company_id
  WHERE c.name='Extra 5' ORDER BY p.id LIMIT 1;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
SET LOCAL row_security=on;
DO $$
DECLARE
  tenant uuid;
  run_id uuid;
  points uuid[];
BEGIN
  SELECT id INTO STRICT tenant FROM public.companies WHERE name='Extra 5';
  SELECT array_agg(id ORDER BY id) INTO points FROM public.metering_points WHERE company_id=tenant;
  INSERT INTO public.forecast_runs(company_id,forecast_type,period_start,period_end,status,method)
    VALUES (tenant,'consumption','2026-07-01','2026-08-01','running','hybrid') RETURNING id INTO run_id;
  IF public.gridex_store_missing_forecast_batch_v1(tenant,run_id,points,'2026-07-01','2026-08-01')
    IS DISTINCT FROM '{"applied":false}'::jsonb THEN RAISE EXCEPTION 'forecast_batch_history'; END IF;
END;
$$;
ROLLBACK;

-- Rerun the same scanner after one customer has changed eligibility.
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
SET LOCAL row_security=on;
DO $$
DECLARE
  tenant uuid;
  other_tenant uuid;
  point uuid;
  owner_id uuid;
BEGIN
  SELECT id INTO STRICT tenant FROM public.companies WHERE name='Extra 6';
  SELECT id INTO STRICT other_tenant FROM public.companies WHERE name='Extra 7';
  SELECT id,customer_id INTO STRICT point,owner_id FROM public.metering_points
    WHERE company_id=tenant ORDER BY id LIMIT 1;
  IF public.gridex_data_quality_active_status_v1('LIVE') IS NOT TRUE
     OR public.gridex_data_quality_active_status_v1(NULL) IS NOT FALSE
     OR public.gridex_data_quality_source_exists_v1(tenant,'metering_point',point,true) IS NOT TRUE
     OR public.gridex_data_quality_source_exists_v1(other_tenant,'metering_point',point,true) IS NOT FALSE
     OR public.gridex_data_quality_source_exists_v1(tenant,'unknown',point,true) IS NOT NULL THEN
    RAISE EXCEPTION 'quality_source_scope';
  END IF;
  PERFORM public.gridex_scan_data_quality_v1(tenant,'2026-12-01',NULL);
  IF (SELECT count(*) FROM public.data_quality_issues
      WHERE company_id=tenant AND entity_id=point AND status='open') < 2 THEN
    RAISE EXCEPTION 'quality_multiple_findings';
  END IF;
  UPDATE public.customers SET source='ediel_portal_test' WHERE company_id=tenant AND id=owner_id;
  IF public.gridex_data_quality_source_exists_v1(tenant,'metering_point',point,true) IS NOT FALSE
     OR public.gridex_data_quality_source_exists_v1(tenant,'metering_point',point,false) IS NOT TRUE
     OR public.gridex_data_quality_source_exists_v1(tenant,'customer',owner_id,true) IS NOT FALSE
     OR gridex_quality.operational_customer_source_v1(tenant,'metering_point',point) IS NOT FALSE THEN
    RAISE EXCEPTION 'quality_portal_eligibility';
  END IF;
  PERFORM public.gridex_scan_data_quality_v1(tenant,'2026-12-01',NULL);
  IF EXISTS (SELECT FROM public.data_quality_issues WHERE company_id=tenant AND status='open'
       AND entity_id IN (point,owner_id)) OR NOT EXISTS (SELECT FROM public.data_quality_issues
       WHERE company_id=tenant AND status='open' AND entity_id<>point) THEN
    RAISE EXCEPTION 'quality_source_reconciliation';
  END IF;
END;
$$;
ROLLBACK;
