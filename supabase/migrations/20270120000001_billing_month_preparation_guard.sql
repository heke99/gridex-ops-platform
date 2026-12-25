-- r4456: F1
CREATE FUNCTION public.gridex_billing_month_ready_v1(
  p_company_id uuid, p_period_month text, p_lock_token uuid, p_run_id uuid
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH latest AS (
    SELECT r.id, r.status, r.lock_key, r.lock_token
    FROM public.billing_automation_runs r
    WHERE r.company_id = p_company_id AND r.period_month = p_period_month
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 1
  )
  SELECT EXISTS (
    SELECT 1 FROM public.automation_locks l
    LEFT JOIN latest r ON true
    WHERE l.company_id = p_company_id AND l.lock_token = p_lock_token
      AND l.lock_key = 'billing-monthly-prepare:' || p_company_id::text || ':' || p_period_month
      AND l.expires_at > clock_timestamp()
      AND CASE WHEN p_run_id IS NULL THEN
        r.id IS NULL OR r.status IN ('completed','completed_with_blockers')
      ELSE
        r.id = p_run_id AND r.status = 'running'
        AND r.lock_key = l.lock_key AND r.lock_token = l.lock_token
      END
  )
$$;
REVOKE ALL ON FUNCTION public.gridex_billing_month_ready_v1(uuid,text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_billing_month_ready_v1(uuid,text,uuid,uuid) TO service_role;
