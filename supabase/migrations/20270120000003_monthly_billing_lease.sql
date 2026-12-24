-- r4456: F1b
BEGIN;
SET LOCAL check_function_bodies = on;

-- Claim and replace the old running row in one transaction. Lock order
-- matches both the E66 writer and the terminal monthly receipt.
CREATE FUNCTION public.gridex_begin_monthly_billing_run_v1(
  p_company_id uuid, p_period_month text, p_actor_user_id uuid, p_lock_token uuid, p_retry_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  key text := 'billing-monthly-prepare:'||p_company_id||':'||p_period_month;
  previous public.billing_automation_runs%ROWTYPE;
  started timestamptz;
  result uuid := gen_random_uuid();
BEGIN
  IF current_user <> 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL OR p_lock_token IS NULL
    OR (p_period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$') IS NOT TRUE THEN
    RAISE EXCEPTION 'monthly_billing_scope_required' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.automation_locks AS l(lock_key, company_id, lock_token, locked_at, expires_at, metadata)
    VALUES(key,p_company_id,p_lock_token,clock_timestamp(),clock_timestamp()+interval '6 hours',
      jsonb_build_object('domain','monthly_billing_prepare','billingMonth',p_period_month,'meteringAutopilot',true))
    ON CONFLICT(lock_key) DO UPDATE SET lock_token=excluded.lock_token,locked_at=clock_timestamp(),
      expires_at=clock_timestamp()+interval '6 hours',metadata=excluded.metadata
    WHERE l.company_id=p_company_id AND l.expires_at<=clock_timestamp() AND l.lock_token<>p_lock_token;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO previous FROM public.billing_automation_runs r
    WHERE r.company_id=p_company_id AND r.period_month=p_period_month
    ORDER BY (r.status='running') DESC,r.created_at DESC,r.id DESC LIMIT 1 FOR UPDATE;
  IF p_retry_id IS NOT NULL AND (previous.id IS DISTINCT FROM p_retry_id OR previous.status NOT IN ('running','failed')) THEN
    RAISE EXCEPTION 'stale_retry' USING ERRCODE='GX701';
  END IF;
  started:=clock_timestamp();
  IF previous.status='running' THEN
    -- The oldest runs predate lock_key and lock_token. A missing lease
    -- cannot be renewed. Protect any still live, nonstandard legacy key.
    IF previous.lock_token=p_lock_token OR EXISTS (SELECT FROM public.automation_locks l
      WHERE l.company_id=p_company_id AND l.lock_key=previous.lock_key AND l.lock_token=previous.lock_token
        AND l.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'live_prior_owner' USING ERRCODE='GX701';
    END IF;
    UPDATE public.billing_automation_runs SET status='failed',finished_at=started,updated_by=p_actor_user_id,
      failure_reason='Månadskörningen avbröts eftersom den inte förnyade sitt lås i tid.',
      metadata=metadata||jsonb_build_object('interruptedAt',started,'replacedBy',result)
    WHERE company_id=p_company_id AND period_month=p_period_month AND id=previous.id AND status='running';
  END IF;
  INSERT INTO public.billing_automation_runs(id,company_id,billing_year,billing_month,period_month,status,
    started_at,created_at,created_by,updated_by,lock_key,lock_token,export_requested,export_confirmed,metadata)
    VALUES(result,p_company_id,left(p_period_month,4)::int,right(p_period_month,2)::int,p_period_month,'running',
      started,started,p_actor_user_id,p_actor_user_id,key,p_lock_token,false,false,
      jsonb_build_object('source','monthly_billing_prepare_only_v3','approval_required',true,'metering_autopilot',true,'run_id',result));
  RETURN result;
EXCEPTION WHEN SQLSTATE 'GX701' THEN RETURN NULL; -- roll back the claim for an outdated form
END $$;

CREATE FUNCTION public.gridex_renew_monthly_billing_run_v1(
  p_company_id uuid, p_period_month text, p_lock_token uuid, p_run_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE key text := 'billing-monthly-prepare:'||p_company_id||':'||p_period_month;
BEGIN
  PERFORM FROM public.automation_locks l WHERE l.lock_key=key AND l.company_id=p_company_id
    AND l.lock_token=p_lock_token FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.billing_automation_runs r WHERE r.company_id=p_company_id AND r.period_month=p_period_month
    AND r.id=p_run_id AND r.lock_key=key AND r.lock_token=p_lock_token AND r.status='running' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.automation_locks SET expires_at=clock_timestamp()+interval '6 hours'
    WHERE lock_key=key AND company_id=p_company_id AND lock_token=p_lock_token AND expires_at>clock_timestamp();
  RETURN FOUND;
END $$;

-- Existing lock cleanup may remove expired rows. Even an explicit release
-- cannot end a live run early if its terminal receipt was lost.
CREATE FUNCTION public.gridex_keep_running_monthly_lock_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF OLD.expires_at>clock_timestamp() AND EXISTS(SELECT FROM public.billing_automation_runs r
    WHERE r.company_id=OLD.company_id AND r.lock_key=OLD.lock_key AND r.lock_token=OLD.lock_token AND r.status='running')
    THEN RETURN NULL; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER keep_running_monthly_lock BEFORE DELETE ON public.automation_locks
  FOR EACH ROW WHEN (starts_with(OLD.lock_key,'billing-monthly-prepare:'))
  EXECUTE FUNCTION public.gridex_keep_running_monthly_lock_v1();

CREATE FUNCTION public.gridex_monthly_billing_state_v1(p_company_id uuid,p_period_month text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('id',r.id,'status',
    CASE WHEN r.status='running' AND NOT EXISTS(SELECT FROM public.automation_locks l
      WHERE l.lock_key=r.lock_key AND l.company_id=r.company_id AND l.lock_token=r.lock_token AND l.expires_at>clock_timestamp())
      THEN 'interrupted' ELSE r.status END)
  FROM public.billing_automation_runs r WHERE r.company_id=p_company_id AND r.period_month=p_period_month
  ORDER BY (r.status='running') DESC,r.created_at DESC,r.id DESC LIMIT 1
$$;

-- An HTTP worker may pause after checking a lease. Lock again at the actual
-- write, in that transaction, including secondary writes made by RPCs. The
-- request header is a fence only and never grants any additional rights.
CREATE FUNCTION public.gridex_guard_monthly_billing_write_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  scope text[]:=string_to_array(nullif(current_setting('request.headers',true),'')::jsonb->>'x-gridex-billing-run','/');
  company uuid:=scope[1]::uuid;
  key text:='billing-monthly-prepare:'||company||':'||scope[2];
  deadline timestamptz;
BEGIN
  IF scope IS NULL THEN RETURN coalesce(NEW,OLD); END IF;
  IF current_setting('role',true)<>'service_role' OR cardinality(scope)<>4
     OR (TG_OP<>'DELETE' AND NEW.company_id IS DISTINCT FROM company)
     OR (TG_OP<>'INSERT' AND OLD.company_id IS DISTINCT FROM company)
    THEN RAISE EXCEPTION 'monthly_billing_write_scope_required' USING ERRCODE='42501'; END IF;
  SELECT expires_at INTO deadline FROM public.automation_locks
    WHERE lock_key=key AND company_id=company AND lock_token=scope[3]::uuid FOR SHARE;
  PERFORM FROM public.billing_automation_runs
    WHERE id=scope[4]::uuid AND company_id=company AND period_month=scope[2] AND lock_key=key
      AND lock_token=scope[3]::uuid AND status='running' FOR SHARE;
  IF NOT FOUND OR deadline IS NULL OR deadline<=clock_timestamp() THEN
    RAISE EXCEPTION 'monthly_billing_lease_lost' USING ERRCODE='42501';
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;

DO $guards$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['billing_underlays','pricing_runs','invoice_export_runs','invoice_export_items',
    'customer_operation_tasks','customer_data_tasks','grid_owner_data_requests','domain_events','metering_period_gaps',
    'billing_period_locks','billing_adjustment_cases'] LOOP
    EXECUTE format($ddl$CREATE TRIGGER guard_monthly_billing_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I
       FOR EACH ROW WHEN (strpos(current_setting('request.headers',true),'x-gridex-billing-run')>0)
       EXECUTE FUNCTION public.gridex_guard_monthly_billing_write_v1()$ddl$, target);
  END LOOP;
END $guards$;

REVOKE ALL ON FUNCTION public.gridex_keep_running_monthly_lock_v1(),public.gridex_guard_monthly_billing_write_v1(),
  public.gridex_begin_monthly_billing_run_v1(uuid,text,uuid,uuid,uuid),public.gridex_renew_monthly_billing_run_v1(uuid,text,uuid,uuid),
  public.gridex_monthly_billing_state_v1(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_begin_monthly_billing_run_v1(uuid,text,uuid,uuid,uuid),
  public.gridex_renew_monthly_billing_run_v1(uuid,text,uuid,uuid),public.gridex_monthly_billing_state_v1(uuid,text) TO service_role;
COMMIT;
