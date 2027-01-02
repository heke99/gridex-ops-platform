-- One active incident per schedule, including the two separate environments
-- and the two separate readiness checks. No request or response content.
BEGIN;
CREATE SCHEMA gridex_scheduled_watch;
REVOKE ALL ON SCHEMA gridex_scheduled_watch FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE gridex_scheduled_watch.jobs (
  job text PRIMARY KEY,
  enabled_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  started_at timestamptz,
  failed_since timestamptz,
  CHECK (failed_since IS NULL OR (started_at IS NOT NULL AND failed_since<=started_at))
);
ALTER TABLE gridex_scheduled_watch.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_scheduled_watch.jobs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_scheduled_watch.jobs FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO gridex_scheduled_watch.jobs(job) VALUES
  ('/api/internal/inbound-mail/cron?environment=production'),
  ('/api/internal/inbound-mail/cron?environment=test'),
  ('/api/cron/ediel/drift-alarms?environment=production'),
  ('/api/ediel/outbox/process'),
  ('/api/internal/email/outbox/process'),
  ('/api/internal/manual-email/outbox/process'),
  ('/api/internal/manual-inbound/cron?environment=production'),
  ('/api/cron/pricing/spot-prices'),
  ('/api/cron/pricing/spot-settlement'),
  ('/api/cron/ediel/actor-readiness?mode=full'),
  ('/api/cron/ediel/actor-readiness?mode=gates'),
  ('/api/cron/ediel/ack-deadlines'),
  ('/api/cron/ediel/alarm-mail'),
  ('/api/cron/ediel/crl-refresh'),
  ('/api/cron/ediel/crl-source-proposals'),
  ('/api/cron/ediel/recipient-checks'),
  ('/api/cron/ediel/recipient-certificate-refresh'),
  ('/api/internal/webhooks/dispatch'),
  ('/api/internal/customer-operations/cron'),
  ('/api/internal/system/health'),
  ('/api/internal/platform/grid-areas/import/cron'),
  ('/api/cron/billing/monthly'),
  ('/api/cron/billing/invoice-export-retry'),
  ('/api/cron/billing/invoice-file-reconciliation'),
  ('/api/cron/billing/invoice-dispatch-period'),
  ('/api/cron/analytics/daily'),
  ('/api/cron/analytics/monthly'),
  ('/api/cron/forecast/run'),
  ('/api/cron/metering/deadline'),
  ('/api/cron/data-quality/scan'),
  ('/api/cron/reconciliation/daily'),
  ('/api/cron/reconciliation/end-to-end'),
  ('/api/cron/gdpr/customer-data-purge'),
  ('/api/cron/gdpr/ai-retention'),
  ('/api/cron/gdpr/portal-retention'),
  ('/api/cron/maintenance/test-customer-wipe-storage'),
  ('/api/internal/tenant-provisioning/cron');

CREATE FUNCTION public.gridex_record_scheduled_outcome_v1(p_job text,p_started_at timestamptz,p_ok boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'scheduled_service_required' USING ERRCODE='42501';
  END IF;
  IF p_ok IS NULL OR p_started_at IS NULL OR NOT isfinite(p_started_at)
     OR p_started_at > clock_timestamp()+interval '1 minute'
     OR NOT EXISTS (SELECT FROM gridex_scheduled_watch.jobs WHERE job=p_job) THEN
    RAISE EXCEPTION 'scheduled_receipt_invalid' USING ERRCODE='22023';
  END IF;
  -- Concurrent invocations may finish in reverse order. A replay, or a late
  -- answer from an earlier invocation, cannot undo a newer observation.
  UPDATE gridex_scheduled_watch.jobs
  SET started_at=p_started_at,
      failed_since=CASE WHEN p_ok THEN NULL ELSE coalesce(failed_since,p_started_at) END
  WHERE job=p_job AND (started_at IS NULL OR started_at<p_started_at);
END;
$$;

CREATE FUNCTION public.gridex_admin_scheduled_outcomes_v1(p_actor_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'scheduled_super_admin_required' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('now',statement_timestamp(),'jobs',(
    SELECT jsonb_agg(to_jsonb(j) ORDER BY job) FROM gridex_scheduled_watch.jobs j
  ));
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_record_scheduled_outcome_v1(text,timestamptz,boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_admin_scheduled_outcomes_v1(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_scheduled_outcome_v1(text,timestamptz,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_admin_scheduled_outcomes_v1(uuid) TO service_role;
COMMIT;
