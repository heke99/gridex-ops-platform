-- API-138: retention for integration_api_rate_limit_events.
-- gridex_run_launch_retention_cleanup removed integration_api_requests for the
-- api_logs policy but never the separate 429 events. The same api_logs policy
-- now also deletes rate-limit events older than its retention_days and reports
-- them as data_category 'api_rate_limit_events'. All other categories, the
-- authorization check, SECURITY DEFINER, search_path and grants are unchanged
-- (guarded body replacement against the exact predecessor).
DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_run_launch_retention_cleanup(boolean)'::regprocedure;
  predecessor_hash constant text := 'f43debcda2e8f2522591953d06784921af1bbb9d7857281fa40fac6a3ea37f54';
  successor constant text := $body$
declare
  api_days integer;
  webhook_days integer;
  billing_days integer;
  mail_days integer;
  affected bigint;
begin
  if auth.role() <> 'service_role' and not public.gridex_user_is_platform_admin() then
    raise exception 'Only platform admin or service role may run retention cleanup';
  end if;

  select retention_days into api_days from public.gridex_data_retention_policies policy where policy.data_category='api_logs' and is_enabled;
  if api_days is not null and to_regclass('public.integration_api_requests') is not null then
    if dry_run then
      execute 'select count(*) from public.integration_api_requests where created_at < now() - ($1::int * interval ''1 day'')' into affected using api_days;
    else
      execute 'delete from public.integration_api_requests where created_at < now() - ($1::int * interval ''1 day'')' using api_days;
      get diagnostics affected = row_count;
    end if;
    data_category := 'api_logs'; affected_rows := affected; action_taken := case when dry_run then 'dry_run_delete' else 'delete' end; return next;
  end if;

  -- API-138: 429 events are API logs too and follow the same api_logs policy.
  if api_days is not null and to_regclass('public.integration_api_rate_limit_events') is not null then
    if dry_run then
      execute 'select count(*) from public.integration_api_rate_limit_events where created_at < now() - ($1::int * interval ''1 day'')' into affected using api_days;
    else
      execute 'delete from public.integration_api_rate_limit_events where created_at < now() - ($1::int * interval ''1 day'')' using api_days;
      get diagnostics affected = row_count;
    end if;
    data_category := 'api_rate_limit_events'; affected_rows := affected; action_taken := case when dry_run then 'dry_run_delete' else 'delete' end; return next;
  end if;

  select retention_days into webhook_days from public.gridex_data_retention_policies policy where policy.data_category='webhook_logs' and is_enabled;
  if webhook_days is not null and to_regclass('public.webhook_deliveries') is not null then
    if dry_run then
      execute 'select count(*) from public.webhook_deliveries where created_at < now() - ($1::int * interval ''1 day'') and status in (''sent'',''dead_letter'',''skipped'')' into affected using webhook_days;
    else
      execute 'delete from public.webhook_deliveries where created_at < now() - ($1::int * interval ''1 day'') and status in (''sent'',''dead_letter'',''skipped'')' using webhook_days;
      get diagnostics affected = row_count;
    end if;
    data_category := 'webhook_logs'; affected_rows := affected; action_taken := case when dry_run then 'dry_run_delete' else 'delete' end; return next;
  end if;

  select retention_days into billing_days from public.gridex_data_retention_policies policy where policy.data_category='billing_provider_webhooks' and is_enabled;
  if billing_days is not null and to_regclass('public.billing_provider_webhook_events') is not null then
    if dry_run then
      execute 'select count(*) from public.billing_provider_webhook_events where created_at < now() - ($1::int * interval ''1 day'')' into affected using billing_days;
    else
      execute 'update public.billing_provider_webhook_events set payload = public.gridex_mask_sensitive_payload(payload), metadata = coalesce(metadata,''{}''::jsonb) || jsonb_build_object(''masked_by_retention'', true, ''masked_at'', now()) where created_at < now() - ($1::int * interval ''1 day'')' using billing_days;
      get diagnostics affected = row_count;
    end if;
    data_category := 'billing_provider_webhooks'; affected_rows := affected; action_taken := case when dry_run then 'dry_run_mask' else 'mask' end; return next;
  end if;

  select retention_days into mail_days from public.gridex_data_retention_policies policy where policy.data_category='mail_failure_logs' and is_enabled;
  if mail_days is not null and to_regclass('public.communication_logs') is not null then
    if dry_run then
      execute 'select count(*) from public.communication_logs where created_at < now() - ($1::int * interval ''1 day'') and status in (''failed'',''bounced'',''cancelled'')' into affected using mail_days;
    else
      execute 'delete from public.communication_logs where created_at < now() - ($1::int * interval ''1 day'') and status in (''failed'',''bounced'',''cancelled'')' using mail_days;
      get diagnostics affected = row_count;
    end if;
    data_category := 'mail_failure_logs'; affected_rows := affected; action_taken := case when dry_run then 'dry_run_delete' else 'delete' end; return next;
  end if;
end;
$body$;
  installed record;
BEGIN
  SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid) AS definition,
    to_jsonb(p)-'prosrc' AS metadata
  INTO STRICT installed
  FROM pg_catalog.pg_proc p
  WHERE p.oid=target;

  IF installed.prosrc=successor THEN
    RETURN;
  END IF;
  IF encode(sha256(convert_to(installed.prosrc,'UTF8')),'hex') IS DISTINCT FROM predecessor_hash
    OR (length(installed.definition)-length(replace(installed.definition,installed.prosrc,'')))
        / length(installed.prosrc) <> 1 THEN
    RAISE EXCEPTION 'launch_retention_rate_limit_events_predecessor_changed';
  END IF;

  EXECUTE replace(installed.definition,installed.prosrc,successor);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid)
        IS DISTINCT FROM installed.metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid)
        IS DISTINCT FROM successor THEN
    RAISE EXCEPTION 'launch_retention_rate_limit_events_postimage_changed';
  END IF;
END
$migration$;
