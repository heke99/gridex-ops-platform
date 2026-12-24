-- r4456: NY.42
BEGIN;
SET LOCAL check_function_bodies = on;

-- Keep the existing identity, assignment, provenance and field checks. The
-- same projection gates the queue, execution and download of an export.
DO $beneficiary$
DECLARE
  target regprocedure := 'gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2(uuid,uuid,uuid,bigint,text,uuid,text[],timestamptz,timestamptz,integer,timestamptz,uuid)';
  body text := pg_get_functiondef(target);
  boundary text := '(x.permission_end_at is null or public.gridex_stockholm_next_day_boundary_v1(x.permission_end_at)>now())';
BEGIN
  IF cardinality(string_to_array(body,boundary)) <> 2 THEN
    RAISE EXCEPTION 'metering_beneficiary_boundary_changed';
  END IF;
  -- A different assignment can keep the site open. This grant must
  -- still be current and its own service contract must not have ended.
  EXECUTE replace(body,boundary,$guard$
    gridex_ediel_ack_replay.permission_site_locked_v1(x.company_id,x.id) IS FALSE
    AND coalesce(least(a.valid_to,g.valid_to)>statement_timestamp(),true)
    AND NOT EXISTS (
      SELECT FROM public.ediel_service_evidence e
      WHERE e.company_id=g.company_id AND e.assignment_id=a.id
        AND e.kind='service_contract' AND e.status='verified'
        AND e.approved_assignment_version=a.scope_basis_version
        AND e.permission_termination_reason IN ('B78','B79','B80','E37')
        AND e.permission_termination_at<=statement_timestamp()
    )$guard$);
END $beneficiary$;

-- Count only current, readable consumption. Clear vanished totals by key:
-- now() is identical across repeated rebuilds in a single transaction.
CREATE OR REPLACE FUNCTION public.gridex_rebuild_metering_monthly_consumption(
  p_company_id uuid, p_from_month date, p_to_month date
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  v_from date := date_trunc('month', p_from_month)::date;
  v_to date := date_trunc('month', p_to_month)::date;
  v_rows integer;
BEGIN
  IF p_company_id IS NULL OR v_from IS NULL OR v_to IS NULL OR v_from > v_to OR v_to-v_from > 800 THEN
    RAISE EXCEPTION 'Invalid company or month range' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('metering_monthly_consumption:'||p_company_id,0));
  WITH fresh AS MATERIALIZED (
    SELECT mv.metering_point_id, date_trunc('month',mv.period_start)::date AS month,
           sum(coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity)) AS kwh, count(*)::integer AS value_count
    FROM public.metering_values_readable_v1 mv
    WHERE mv.company_id=p_company_id AND mv.metering_point_id IS NOT NULL
      AND coalesce(mv.is_current,true) AND coalesce(mv.reading_type,'consumption')='consumption'
      AND coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity) IS NOT NULL
      AND mv.period_start>=v_from AND mv.period_start<v_to+interval '1 month'
    GROUP BY 1,2
  ), cleared AS (
    UPDATE public.metering_point_monthly_consumption c SET kwh=0,value_count=0,computed_at=clock_timestamp()
    WHERE c.company_id=p_company_id AND c.month BETWEEN v_from AND v_to
      AND (c.value_count<>0 OR c.kwh<>0)
      AND NOT EXISTS (SELECT FROM fresh f WHERE f.metering_point_id=c.metering_point_id AND f.month=c.month)
  )
  INSERT INTO public.metering_point_monthly_consumption(company_id,metering_point_id,month,kwh,value_count,computed_at)
    SELECT p_company_id,metering_point_id,month,kwh,value_count,clock_timestamp() FROM fresh
    ON CONFLICT (company_id,metering_point_id,month) DO UPDATE
    SET kwh=excluded.kwh,value_count=excluded.value_count,computed_at=excluded.computed_at;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $$;

-- The persisted total can predate a deadline. Use live sums for linked
-- point-months even if the sweep has not run. Leave ordinary points cached.
CREATE FUNCTION gridex_ediel_ack_replay.readable_point_month_v1(
  p_company_id uuid,p_point_id uuid,p_month date
) RETURNS TABLE(kwh numeric,value_count integer) LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog SET timezone = 'UTC' AS $$
  SELECT coalesce(sum(coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity)),0),count(*)::integer
  FROM public.metering_values_readable_v1 mv
  WHERE mv.company_id=p_company_id AND mv.metering_point_id=p_point_id
    AND mv.period_start>=p_month AND mv.period_start<p_month+interval '1 month'
    AND coalesce(mv.is_current,true) AND coalesce(mv.reading_type,'consumption')='consumption'
    AND coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION gridex_ediel_ack_replay.readable_point_month_v1(uuid,uuid,date)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE VIEW gridex_ediel_ack_replay.readable_months_v1 WITH (security_invoker=true) AS
SELECT c.company_id,c.metering_point_id,c.month,
       coalesce(live.kwh,c.kwh) AS kwh,coalesce(live.value_count,c.value_count) AS value_count
FROM public.metering_point_monthly_consumption c
LEFT JOIN LATERAL (
  SELECT * FROM gridex_ediel_ack_replay.readable_point_month_v1(c.company_id,c.metering_point_id,c.month)
  WHERE EXISTS (
    SELECT FROM gridex_ediel_ack_replay.metering_value_permission_links l
    JOIN public.metering_values mv ON mv.company_id=l.company_id AND mv.id=l.metering_value_id
    WHERE l.company_id=c.company_id AND mv.metering_point_id=c.metering_point_id
      AND mv.period_start >= (c.month::timestamp AT TIME ZONE 'UTC')
      AND mv.period_start < ((c.month+interval '1 month') AT TIME ZONE 'UTC')
  )
) live ON true;
REVOKE ALL ON gridex_ediel_ack_replay.readable_months_v1 FROM PUBLIC, anon, authenticated, service_role;

-- Replace only read sources. Preserve all authorization, bounds and ACLs.
DO $reads$
DECLARE
  r record;
  body text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.gridex_forecast_metering_period_totals_v1(uuid,uuid,timestamptz,timestamptz)','public.metering_values ','public.metering_values_readable_v1 ',1),
    ('public.gridex_metering_day_values_v1(uuid,uuid,uuid,timestamptz,timestamptz)','public.normalized_metering_values ','public.normalized_metering_values_readable_v1 ',1),
    ('public.gridex_missing_metering_points_v1(uuid,date)','public.metering_values ','public.metering_values_readable_v1 ',1),
    ('public.gridex_scan_data_quality_v1(uuid,date,uuid)','public.metering_values ','public.metering_values_readable_v1 ',3),
    ('public.gridex_analytics_point_month_internal(uuid,date)','public.metering_point_monthly_consumption ','gridex_ediel_ack_replay.readable_months_v1 ',1),
    ('public.gridex_customer_portfolio_forecast_accuracy(uuid,date,date)','public.metering_point_monthly_consumption ','gridex_ediel_ack_replay.readable_months_v1 ',1),
    ('public.gridex_customer_portfolio_point_forecast_internal(uuid,date,integer)','public.metering_point_monthly_consumption ','gridex_ediel_ack_replay.readable_months_v1 ',1)
  ) AS sources(signature,old_source,new_source,hits)
  LOOP
    body:=pg_get_functiondef(r.signature::regprocedure);
    IF cardinality(string_to_array(body,r.old_source))<>r.hits+1 THEN
      RAISE EXCEPTION 'metering_read_source_changed: %',r.signature;
    END IF;
    EXECUTE replace(body,r.old_source,r.new_source);
  END LOOP;
END $reads$;

-- Called after locking or reopening a site. A null site includes unassigned
-- sources for the initial refresh. No reading or provenance row is updated.
CREATE OR REPLACE FUNCTION gridex_ediel_ack_replay.refresh_locked_metering_months_v1(
  p_company_id uuid,p_site_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('metering_monthly_consumption:'||p_company_id,0));
  WITH affected AS (
    SELECT mv.metering_point_id,date_trunc('month',mv.period_start)::date AS month
    FROM gridex_ediel_ack_replay.metering_value_permission_links l
    JOIN public.metering_values mv ON mv.company_id=l.company_id AND mv.id=l.metering_value_id
    WHERE l.company_id=p_company_id AND (p_site_id IS NULL OR l.permission_site_id=p_site_id)
      AND mv.period_start IS NOT NULL AND mv.metering_point_id IS NOT NULL
    UNION
    -- Before source links were mandatory a DGI value could be present only
    -- on the reading itself. Repair these cached months once on installation.
    SELECT mv.metering_point_id,date_trunc('month',mv.period_start)::date
    FROM public.metering_values mv
    WHERE p_site_id IS NULL AND mv.company_id=p_company_id
      AND mv.period_start IS NOT NULL AND mv.metering_point_id IS NOT NULL
      AND (mv.permission_id IS NOT NULL OR EXISTS (
        SELECT FROM public.ediel_messages m WHERE m.company_id=mv.company_id
          AND m.id IN (mv.source_message_id,mv.source_ediel_message_id)
          AND m.application_reference LIKE '23-DGI-E66-%'
      ))
  )
  INSERT INTO public.metering_point_monthly_consumption(company_id,metering_point_id,month,kwh,value_count,computed_at)
    SELECT p_company_id,a.metering_point_id,a.month,f.kwh,f.value_count,clock_timestamp()
    FROM affected a CROSS JOIN LATERAL gridex_ediel_ack_replay.readable_point_month_v1(p_company_id,a.metering_point_id,a.month) f
    ON CONFLICT (company_id,metering_point_id,month) DO UPDATE
    SET kwh=excluded.kwh,value_count=excluded.value_count,computed_at=excluded.computed_at;

  INSERT INTO public.customer_consumption_cache_revisions(company_id,customer_id,facility_id)
    SELECT DISTINCT n.company_id,n.customer_id,n.facility_id
    FROM gridex_ediel_ack_replay.metering_value_permission_links l
    JOIN public.normalized_metering_values n ON n.company_id=l.company_id
      AND n.id=l.normalized_metering_value_id
    WHERE l.company_id=p_company_id AND (p_site_id IS NULL OR l.permission_site_id=p_site_id)
      AND n.customer_id IS NOT NULL AND n.facility_id IS NOT NULL
    ORDER BY 1,2,3
    ON CONFLICT (company_id,customer_id,facility_id) DO UPDATE SET revision=excluded.revision;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_ack_replay.refresh_locked_metering_months_v1(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

SELECT gridex_ediel_ack_replay.refresh_locked_metering_months_v1(c.company_id,NULL)
FROM (
  SELECT company_id FROM gridex_ediel_ack_replay.metering_value_permission_links
  UNION SELECT company_id FROM public.metering_point_monthly_consumption
  ORDER BY 1
) c;
COMMIT;
