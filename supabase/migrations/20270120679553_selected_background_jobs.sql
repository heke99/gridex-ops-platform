-- PROD-55: ett startjobb som gett upp kan köas om av plattformens administratör. Varje omstart loggas med orsak.
-- PROD-29: den som startar ett jobb från kundkortet kan köra just det jobbet, inte det som råkar stå först i kön.
BEGIN;

CREATE FUNCTION public.gridex_requeue_company_provisioning_job_v1(
  p_company_id uuid, p_job_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  job public.company_provisioning_jobs%rowtype;
BEGIN
  IF NOT public.canonical_actor_is_platform_admin(p_actor_user_id) THEN
    RAISE EXCEPTION 'actor_not_authorized_for_provisioning_requeue' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'provisioning_requeue_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO job FROM public.company_provisioning_jobs
  WHERE id = p_job_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'provisioning_job_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF job.status <> 'dead_letter' THEN
    RETURN jsonb_build_object('changed', false, 'status', job.status);
  END IF;
  UPDATE public.company_provisioning_jobs
  SET status = 'pending', attempt_count = 0, dead_letter_at = NULL, available_at = now(),
      last_error_code = NULL, last_error_message = NULL,
      locked_at = NULL, locked_by = NULL, lease_token = NULL, updated_at = now()
  WHERE id = job.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'company_provisioning_job', job.id::text, 'company_provisioning.job_requeued',
    jsonb_build_object('status', job.status, 'attempt_count', job.attempt_count, 'last_error_code', job.last_error_code),
    jsonb_build_object('status', 'pending', 'attempt_count', 0),
    jsonb_build_object('job_key', job.job_key, 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('changed', true, 'status', 'pending');
END
$$;

REVOKE ALL ON FUNCTION public.gridex_requeue_company_provisioning_job_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_requeue_company_provisioning_job_v1(uuid, uuid, uuid, text) TO service_role;

-- Samma villkor och lås som gridex_claim_customer_operation_jobs, men för ett valt jobb i ett valt bolag.
CREATE FUNCTION public.gridex_claim_customer_operation_job_v1(
  p_worker_id text, p_company_id uuid, p_job_id uuid
) RETURNS SETOF public.customer_operation_jobs
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  WITH picked AS (
    SELECT jobs.id FROM public.customer_operation_jobs jobs
    JOIN public.companies company ON company.id = jobs.company_id
    WHERE jobs.id = p_job_id AND jobs.company_id = p_company_id
      AND company.status IN ('active', 'onboarding')
      AND NOT coalesce(jobs.lifecycle_blocked_by_tenant, false)
      AND jobs.attempts < jobs.max_attempts
      AND (jobs.status = 'running' OR jobs.status = 'queued' AND jobs.run_after <= now())
      AND (jobs.locked_at IS NULL OR jobs.lock_token IS NULL
        OR greatest(jobs.locked_at, jobs.heartbeat_at) < now() - interval '15 minutes')
    FOR UPDATE OF jobs SKIP LOCKED
  )
  UPDATE public.customer_operation_jobs jobs
  SET status = 'running', attempts = jobs.attempts + 1, locked_at = now(),
      locked_by = nullif(btrim(p_worker_id), ''), lock_token = gen_random_uuid(), heartbeat_at = now(),
      last_error = CASE WHEN jobs.status = 'running'
        THEN coalesce(jobs.last_error, 'stale_customer_operation_lock_reclaimed') ELSE jobs.last_error END,
      updated_at = now()
  FROM picked WHERE jobs.id = picked.id
  RETURNING jobs.*
$$;

REVOKE ALL ON FUNCTION public.gridex_claim_customer_operation_job_v1(text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_customer_operation_job_v1(text, uuid, uuid) TO service_role;

COMMIT;
