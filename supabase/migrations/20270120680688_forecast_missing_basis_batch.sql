-- A portfolio without readings or annual estimates has the same diagnosis
-- for every selected point. Write it once per run and reconcile alerts once.
-- Any evidence at all sends the whole run through the regular producer.
BEGIN;

CREATE FUNCTION public.gridex_store_missing_forecast_batch_v1(
  p_company_id uuid, p_run_id uuid, p_point_ids uuid[], p_period_start date, p_period_end date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog, pg_temp
SET timezone TO 'Europe/Stockholm'
AS $$
DECLARE
  period_from date;
  period_to date;
  inventory jsonb;
  point_ids uuid[];
  item_count integer;
  issue_count integer;
BEGIN
  SELECT r.period_start, r.period_end INTO STRICT period_from, period_to
    FROM public.forecast_runs r
   WHERE r.company_id=p_company_id AND r.id=p_run_id
     AND r.status='running' AND r.forecast_type='consumption'
     AND r.period_start=p_period_start AND r.period_end=p_period_end
   FOR UPDATE;
  IF period_from <> date_trunc('month', period_from)::date
     OR period_to <> (period_from + interval '1 month')::date
     OR cardinality(p_point_ids) NOT BETWEEN 1 AND 10000 OR p_point_ids IS NULL
     OR EXISTS (SELECT FROM public.forecast_run_items f
                 WHERE f.company_id=p_company_id AND f.forecast_run_id=p_run_id) THEN
    RAISE EXCEPTION 'forecast_batch_scope_invalid' USING ERRCODE='22023';
  END IF;
  PERFORM public.gridex_quality_lock_company_v1(p_company_id);

  -- Use the canonical inventory again under the run lock. Never accept a
  -- client-authored inventory, an omitted point or another tenant's site.
  SELECT i.points INTO STRICT inventory
    FROM public.gridex_forecast_point_inventory_v2(p_company_id, period_from, period_to) i
   WHERE jsonb_array_length(i.points)=i.total_count;
  SELECT array_agg((point->>'id')::uuid ORDER BY (point->>'id')::uuid)
    INTO point_ids FROM jsonb_array_elements(inventory) point
   WHERE point #>> '{source_customer,source}' IS DISTINCT FROM 'ediel_portal_test';
  IF point_ids IS DISTINCT FROM p_point_ids THEN
    RAISE EXCEPTION 'forecast_batch_inventory_changed' USING ERRCODE='40001';
  END IF;

  -- The test is deliberately broader than the two forecast readers. Even a
  -- partial history must still be interpreted by the normal calculator.
  IF EXISTS (
    SELECT FROM public.metering_values_readable_v1 v
     WHERE v.company_id=p_company_id AND v.metering_point_id=ANY(point_ids)
       AND v.period_start >= (period_from - interval '12 months')::timestamptz
       AND v.period_start < period_to::timestamptz
  ) OR EXISTS (
    SELECT FROM public.metering_points p
    LEFT JOIN public.customer_sites s ON s.company_id=p.company_id AND s.id=p.site_id
    WHERE p.company_id=p_company_id AND p.id=ANY(point_ids)
      AND (p.estimated_annual_consumption_kwh > 0 OR s.annual_consumption_kwh > 0)
  ) THEN
    RETURN jsonb_build_object('applied',false);
  END IF;

  INSERT INTO public.forecast_run_items(
    company_id, forecast_run_id, customer_id, site_id, metering_point_id, grid_owner_id, bidding_zone_code,
    period_start, period_end, forecast_kwh, actual_kwh, diff_kwh, diff_percent, confidence_score, method, notes,
    metering_point_status, metering_method, customer_type, filter_basis_recorded)
  SELECT p_company_id, p_run_id, (point->>'customer_id')::uuid, (point->>'site_id')::uuid,
    (point->>'id')::uuid, (point->>'grid_owner_id')::uuid, point->>'bidding_zone_code',
    period_from, period_to, NULL, NULL, NULL, NULL, 0, 'missing_basis', 'forecast_basis_missing',
    point->>'metering_point_status', point->>'metering_method', point->>'customer_type', true
  FROM jsonb_array_elements(inventory) point
  WHERE point #>> '{source_customer,source}' IS DISTINCT FROM 'ediel_portal_test';
  GET DIAGNOSTICS item_count = ROW_COUNT;

  INSERT INTO public.data_quality_issues(
    company_id, entity_type, entity_id, issue_type, severity, message, status, source, period_month, detected_at, updated_at)
  SELECT p_company_id, rule.entity_type, mp.id, rule.issue_type, rule.severity, rule.message,
    'open', 'gridex_data_quality', period_from, now(), now()
  FROM public.metering_points mp
  CROSS JOIN public.gridex_data_quality_rule_catalog_v rule
  WHERE mp.company_id=p_company_id AND mp.id=ANY(point_ids)
    AND rule.issue_type='forecast_basis_missing' AND rule.entity_type='metering_point' AND rule.period_dependent
  ON CONFLICT(company_id,open_key) DO UPDATE SET
    severity=excluded.severity, message=excluded.message, detected_at=excluded.detected_at, updated_at=excluded.updated_at;
  GET DIAGNOSTICS issue_count = ROW_COUNT;
  IF item_count <> cardinality(point_ids) OR issue_count <> item_count THEN
    RAISE EXCEPTION 'forecast_batch_count_invalid' USING ERRCODE='23514';
  END IF;
  PERFORM public.gridex_reconcile_dashboard_alerts_v1(p_company_id);
  RETURN jsonb_build_object('applied',true,'companyId',p_company_id,'runId',p_run_id,'items',item_count);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_store_missing_forecast_batch_v1(uuid,uuid,uuid[],date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_store_missing_forecast_batch_v1(uuid,uuid,uuid[],date,date) TO service_role;
COMMIT;
