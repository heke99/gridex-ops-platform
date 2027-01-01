-- The company advisory lock protects the same snapshot for closure, typed
-- alerts and the summary. Read the actionable view only once per company.
BEGIN;
CREATE OR REPLACE FUNCTION public.gridex_reconcile_dashboard_alerts_internal_v1(p_company uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data_quality:' || p_company::text, 0));
  WITH findings AS MATERIALIZED (
    SELECT q.entity_id, q.severity, r.alert_type, r.alert_title, r.alert_message
    FROM public.gridex_actionable_data_quality_issues_v q
    JOIN public.gridex_data_quality_rule_catalog_v r
      ON r.issue_type=q.issue_type AND r.entity_type=q.entity_type
    WHERE q.company_id=p_company AND q.source='gridex_data_quality'
  ), closed AS (
    UPDATE public.dashboard_alerts a SET status='resolved', resolved_at=now(), updated_at=now(),
      resolution_reason='no_current_issues'
    WHERE a.company_id=p_company AND a.source='gridex_data_quality' AND a.status='open'
      AND a.entity_type IS NULL AND a.entity_id IS NULL
      AND (a.alert_type='data_quality' OR EXISTS (
        SELECT FROM public.gridex_data_quality_rule_catalog_v r WHERE r.alert_type=a.alert_type))
      AND NOT EXISTS (
        SELECT FROM findings f WHERE a.alert_type='data_quality' OR f.alert_type=a.alert_type)
  ), typed AS (
    INSERT INTO public.dashboard_alerts(company_id,alert_type,severity,title,message,status,source,updated_at)
    SELECT p_company, alert_type, CASE WHEN bool_or(severity='critical') THEN 'critical' ELSE 'warning' END,
      count(DISTINCT entity_id)||' '||alert_title, alert_message, 'open', 'gridex_data_quality', now()
    FROM findings WHERE alert_type IS NOT NULL
    GROUP BY alert_type,alert_title,alert_message
    ON CONFLICT(company_id,open_key) DO UPDATE SET severity=excluded.severity,
      title=excluded.title,message=excluded.message,updated_at=excluded.updated_at
  )
  INSERT INTO public.dashboard_alerts(company_id,alert_type,severity,title,message,status,source,updated_at)
  SELECT p_company,'data_quality','warning',count(*)||' datakvalitetsfrågor kräver uppföljning',
    'Öppna avvikelser för detaljer och åtgärder.','open','gridex_data_quality',now()
  FROM findings HAVING count(*)>0
  ON CONFLICT(company_id,open_key) DO UPDATE SET
    title=excluded.title,message=excluded.message,updated_at=excluded.updated_at;
END;
$$;
COMMIT;
