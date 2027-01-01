-- Reuse an entity's eligibility within one reconciliation statement.
-- A NULL source and a retained point without a customer stay eligible.
-- The customer join always includes the company, just like the operational
-- source reader. No function gains privileges. The company lock, period
-- conditions and the actionable view used for dashboard alerts are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.gridex_data_quality_active_status_v1(p_status text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  RETURN lower(coalesce(p_status,''))=any(array['active','live','ongoing']);
END;
$$;

CREATE OR REPLACE FUNCTION gridex_quality.operational_customer_source_v1(
  p_company uuid, p_entity_type text, p_entity_id uuid
) RETURNS boolean
LANGUAGE plpgsql STABLE
SET search_path TO 'public', 'pg_temp'
SET plan_cache_mode TO 'force_generic_plan'
AS $$
BEGIN
  IF p_entity_type='customer' THEN
    RETURN NOT EXISTS(SELECT FROM public.customers c
      WHERE c.company_id=p_company AND c.id=p_entity_id AND c.source='ediel_portal_test');
  ELSIF p_entity_type='metering_point' THEN
    RETURN NOT EXISTS(SELECT FROM public.metering_points p
      JOIN public.customers c ON c.id=p.customer_id AND c.company_id=p.company_id
      WHERE p.company_id=p_company AND p.id=p_entity_id AND c.source='ediel_portal_test');
  ELSIF p_entity_type='metering_value' THEN
    RETURN NOT EXISTS(SELECT FROM public.metering_values v
      JOIN public.metering_points p ON p.id=v.metering_point_id AND p.company_id=v.company_id
      JOIN public.customers c ON c.id=p.customer_id AND c.company_id=p.company_id
      WHERE v.company_id=p_company AND v.id=p_entity_id AND c.source='ediel_portal_test');
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_data_quality_source_exists_v1(
  p_company uuid, p_entity_type text, p_entity_id uuid, p_requires_active boolean DEFAULT false
) RETURNS boolean
LANGUAGE plpgsql STABLE
SET search_path TO 'public', 'pg_temp'
SET plan_cache_mode TO 'force_generic_plan'
AS $$
BEGIN
  IF p_entity_type='metering_point' THEN
    RETURN EXISTS(SELECT FROM public.metering_points p
      LEFT JOIN public.customers c ON c.id=p.customer_id AND c.company_id=p.company_id
      WHERE p.company_id=p_company AND p.id=p_entity_id AND (NOT p_requires_active OR (
        public.gridex_data_quality_active_status_v1(p.status) AND c.source IS DISTINCT FROM 'ediel_portal_test')));
  ELSIF p_entity_type='customer' THEN
    RETURN EXISTS(SELECT FROM public.customers c WHERE c.company_id=p_company AND c.id=p_entity_id
      AND (NOT p_requires_active OR (
        public.gridex_data_quality_active_status_v1(c.status) AND c.source IS DISTINCT FROM 'ediel_portal_test')));
  ELSIF p_entity_type='metering_value' THEN
    RETURN EXISTS(SELECT FROM public.metering_values v WHERE v.company_id=p_company AND v.id=p_entity_id);
  ELSIF p_entity_type='ediel_message' THEN
    RETURN EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company AND m.id=p_entity_id);
  ELSIF p_entity_type='grid_owner_data_request' THEN
    RETURN EXISTS(SELECT FROM public.grid_owner_data_requests g WHERE g.company_id=p_company AND g.id=p_entity_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_reconcile_data_quality_v1(p_company uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.gridex_quality_lock_company_v1(p_company);
  WITH targets AS MATERIALIZED (
    SELECT DISTINCT q.entity_type, q.entity_id, r.requires_active
    FROM public.data_quality_issues q
    JOIN public.gridex_data_quality_rule_catalog_v r ON r.issue_type=q.issue_type AND r.entity_type=q.entity_type
    WHERE q.company_id=p_company AND q.source='gridex_data_quality' AND q.status='open'
  ), obsolete AS MATERIALIZED (
    SELECT t.* FROM targets t
    WHERE NOT public.gridex_data_quality_source_exists_v1(p_company,t.entity_type,t.entity_id,t.requires_active)
  )
  UPDATE public.data_quality_issues q SET status='resolved',resolved_at=now(),updated_at=now(),
    resolution_reason='source_missing_or_inactive'
  FROM public.gridex_data_quality_rule_catalog_v r
  JOIN obsolete o ON o.entity_type=r.entity_type AND o.requires_active IS NOT DISTINCT FROM r.requires_active
  WHERE q.company_id=p_company AND q.source='gridex_data_quality' AND q.status='open'
    AND r.issue_type=q.issue_type AND r.entity_type=q.entity_type AND q.entity_id IS NOT DISTINCT FROM o.entity_id;
  PERFORM public.gridex_reconcile_dashboard_alerts_v1(p_company);
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_scan_data_quality_v1(p_company uuid, p_month date DEFAULT CURRENT_DATE, p_point uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare v_scan uuid:=gen_random_uuid();v_month date:=date_trunc('month',p_month)::date;v_next date;v_issues integer;
begin
 perform public.gridex_quality_lock_company_v1(p_company);
 if v_month is null then raise exception 'data_quality_month_required' using errcode='22023';end if;
 v_next:=(v_month+interval '1 month')::date;
 create temporary table if not exists gridex_quality_findings(scan_id uuid,entity_type text,entity_id uuid,issue_type text,period_month date,severity text,message text) on commit drop;
 insert into pg_temp.gridex_quality_findings
 with missing as materialized (
  select m.metering_point_id from public.gridex_missing_metering_points_v1(p_company,v_month) m
 ), points as (
  select p.*,c.status as customer_status,
   exists(select 1 from public.metering_values_readable_v1 v where v.company_id=p_company and v.metering_point_id=p.id) as has_history,
   m.metering_point_id is null as has_period_values
  from public.metering_points p left join public.customers c on c.id=p.customer_id and c.company_id=p.company_id
  left join missing m on m.metering_point_id=p.id
  where p.company_id=p_company and public.gridex_data_quality_active_status_v1(p.status)
   and c.source is distinct from 'ediel_portal_test' and (p_point is null or p.id=p_point)
 ), detected(entity_type,entity_id,issue_type) as (
  select 'metering_point',p.id,r.kind from points p cross join lateral(values
   ('missing_bidding_zone',p.bidding_zone_code is null),('missing_grid_owner',p.grid_owner_id is null),('missing_start_date',p.start_date is null),
   ('missing_estimated_annual_consumption',coalesce(p.estimated_annual_consumption_kwh,0)=0 and not p.has_history),
   ('active_metering_point_without_active_customer',p.customer_status is not null and not public.gridex_data_quality_active_status_v1(p.customer_status)),
   ('missing_metering_values',not p.has_period_values)) r(kind,failed) where r.failed
  union all select 'metering_value',v.id,'invalid_metering_value' from public.metering_values_readable_v1 v where p_point is null and v.company_id=p_company and gridex_quality.operational_customer_source_v1(p_company,'metering_value',v.id) and coalesce(v.value_kwh,v.quantity_kwh)<0
  union all select 'customer',c.id,'missing_customer_contract' from public.customers c where p_point is null and c.company_id=p_company and public.gridex_data_quality_active_status_v1(c.status)
   and c.source is distinct from 'ediel_portal_test'
   and not exists(select 1 from public.metering_points p where p.company_id=p_company and p.customer_id=c.id and public.gridex_data_quality_active_status_v1(p.status))
  union all select 'customer',c.id,'incomplete_customer_onboarding' from public.customers c where p_point is null and c.company_id=p_company and public.gridex_data_quality_active_status_v1(c.status)
   and c.source is distinct from 'ediel_portal_test'
   and (c.email is null or c.email='' or lower(coalesce(c.onboarding_status,'')) in('draft','incomplete','pending'))
  union all select 'ediel_message',e.id,'failed_ediel_message' from public.ediel_messages e where p_point is null and e.company_id=p_company and e.status in('failed','error','rejected','blocked')
  union all select 'grid_owner_data_request',g.id,'slow_grid_owner_response' from public.grid_owner_data_requests g where p_point is null and g.company_id=p_company and g.status in('pending','queued','sent','waiting_response') and g.created_at<now()-interval '72 hours'
  union select 'metering_point',i.metering_point_id,'forecast_deviation' from public.gridex_current_point_forecasts_v1(p_company,v_month) i join points p on p.id=i.metering_point_id
   where abs(i.diff_percent)>10
 )
 select v_scan,d.entity_type,d.entity_id,d.issue_type,case when r.period_dependent then v_month end,r.severity,r.message
 from detected d join public.gridex_data_quality_rule_catalog_v r on r.issue_type=d.issue_type and r.entity_type=d.entity_type;

 -- The temporary relation has no statistics on first use. A scan can
 -- include several findings for the same point. Avoid comparing every
 -- open issue with every finding in this company.
 create index if not exists gridex_quality_findings_scope
   on pg_temp.gridex_quality_findings (scan_id, entity_id, issue_type, entity_type);
 analyze pg_temp.gridex_quality_findings;

 -- Only rules and periods fully evaluated by THIS successful statement are
 -- resolved. A source/query/write error aborts every transition and alert update.
 update public.data_quality_issues q set status='resolved',resolved_at=now(),updated_at=now(),resolution_reason='condition_cleared'
 from public.gridex_data_quality_rule_catalog_v r
 where q.company_id=p_company and q.source='gridex_data_quality' and q.status='open' and r.scanner and r.issue_type=q.issue_type and r.entity_type=q.entity_type
 and (p_point is null or (q.entity_type='metering_point' and q.entity_id=p_point))
 and (not r.period_dependent or q.period_month=v_month)
 -- Missing numerical evidence is not a positive healthy evaluation. Source
 -- deletion/inactivity is handled independently by lifecycle reconciliation.
 and (q.issue_type<>'forecast_deviation' or exists(select 1 from public.gridex_current_point_forecasts_v1(p_company,v_month) i where i.metering_point_id=q.entity_id and i.diff_percent is not null))
 and (q.issue_type<>'invalid_metering_value' or exists(select 1 from public.metering_values_readable_v1 v where v.company_id=p_company and v.id=q.entity_id and coalesce(v.value_kwh,v.quantity_kwh) is not null))
 and not exists(select 1 from pg_temp.gridex_quality_findings f where f.scan_id=v_scan and f.entity_type=q.entity_type and f.entity_id=q.entity_id and f.issue_type=q.issue_type and f.period_month is not distinct from q.period_month);
 insert into public.data_quality_issues(company_id,entity_type,entity_id,issue_type,severity,message,status,source,period_month,detected_at,updated_at)
 select p_company,f.entity_type,f.entity_id,f.issue_type,f.severity,f.message,'open','gridex_data_quality',f.period_month,now(),now()
 from pg_temp.gridex_quality_findings f where f.scan_id=v_scan
 on conflict(company_id,open_key) do update set severity=excluded.severity,message=excluded.message,detected_at=excluded.detected_at,updated_at=excluded.updated_at;
 select count(*)::integer into v_issues from pg_temp.gridex_quality_findings where scan_id=v_scan;
 delete from pg_temp.gridex_quality_findings where scan_id=v_scan;
 perform public.gridex_reconcile_data_quality_v1(p_company);
 return jsonb_build_object('issues',v_issues);
end$$;

COMMIT;
