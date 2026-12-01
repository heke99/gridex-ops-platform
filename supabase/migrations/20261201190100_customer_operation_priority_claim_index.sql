-- API-208: the claim sorted every eligible job by priority before taking a
-- bounded prefix (top-N heapsort over the whole overdue queue), and the final
-- UPDATE ... FROM candidates hash-joined the full table. A partial index in the
-- claim's sort order lets the priority prefix stop after 2*limit rows, and the
-- update probes the primary key for the claimed ids only. Selection, tenant
-- status, lifecycle block, heartbeat-aware lock and skip-locked semantics are
-- unchanged. customer_operation_jobs was measured empty in production (read-only),
-- so a plain CREATE INDEX is used; a populated table is refused.
DO $migration$
DECLARE
  idx oid := to_regclass('public.customer_operation_jobs_priority_claim_idx');
  expected_index constant text := $definition$CREATE INDEX customer_operation_jobs_priority_claim_idx ON public.customer_operation_jobs USING btree (priority, run_after, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]))$definition$;
  target constant regprocedure := 'public.gridex_claim_customer_operation_jobs(text,integer)'::regprocedure;
  predecessor_hash constant text := '06775796a593b4a6e36d50b9785c8ed911c811e3fb2fc470db9995196d56259c';
  successor constant text := $body$
declare
  v_limit constant integer := greatest(1,least(coalesce(p_limit,20),100));
begin
  -- Exhausted jobs are terminalized by the separate, bounded
  -- gridex_terminalize_exhausted_customer_operation_jobs (API-207).

  -- Select a bounded priority prefix before locking. A second batch leaves
  -- room for a concurrent worker without sorting every eligible row.
  return query
  with priority_prefix as materialized (
    select jobs.id
    from public.customer_operation_jobs jobs
    join public.companies company on company.id=jobs.company_id
    where company.status in ('active','onboarding')
      and coalesce(jobs.lifecycle_blocked_by_tenant,false)=false
      and jobs.attempts < jobs.max_attempts
      and (
        (
          jobs.status='queued'
          and jobs.run_after<=now()
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
        or
        (
          jobs.status='running'
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
      )
    order by jobs.priority asc,jobs.run_after asc,jobs.created_at asc
    limit (2 * v_limit)
  ), fast_candidates as materialized (
    select jobs.id
    from public.customer_operation_jobs jobs
    join priority_prefix prefix on prefix.id=jobs.id
    join public.companies company on company.id=jobs.company_id
    where company.status in ('active','onboarding')
      and coalesce(jobs.lifecycle_blocked_by_tenant,false)=false
      and jobs.attempts < jobs.max_attempts
      and (
        (
          jobs.status='queued'
          and jobs.run_after<=now()
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
        or
        (
          jobs.status='running'
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
      )
    order by jobs.priority asc,jobs.run_after asc,jobs.created_at asc
    for update of jobs skip locked
    limit v_limit
  ), remaining as materialized (
    -- Use the existing search only if the full prefix was present and a
    -- concurrent change or lock prevented this worker from filling the batch.
    select jobs.id
    from public.customer_operation_jobs jobs
    join public.companies company on company.id=jobs.company_id
    where company.status in ('active','onboarding')
      and coalesce(jobs.lifecycle_blocked_by_tenant,false)=false
      and jobs.attempts < jobs.max_attempts
      and (
        (
          jobs.status='queued'
          and jobs.run_after<=now()
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
        or
        (
          jobs.status='running'
          and (jobs.locked_at is null or jobs.lock_token is null or greatest(jobs.locked_at,jobs.heartbeat_at)<now()-interval '15 minutes')
        )
      )
      and not exists (select 1 from fast_candidates picked where picked.id=jobs.id)
    order by jobs.priority asc,jobs.run_after asc,jobs.created_at asc
    for update of jobs skip locked
    limit case
      when (select count(*) from priority_prefix) = 2 * v_limit
      then v_limit - (select count(*) from fast_candidates)
      else 0
    end
  ), candidates as (
    select id from fast_candidates
    union all
    select id from remaining
  )
  update public.customer_operation_jobs jobs
  set status='running',
      attempts=jobs.attempts+1,
      locked_at=now(),
      locked_by=nullif(trim(p_worker_id),''),
      lock_token=gen_random_uuid(),
      heartbeat_at=now(),
      last_error=case when jobs.status='running'
        then coalesce(jobs.last_error,'stale_customer_operation_lock_reclaimed')
        else jobs.last_error end,
      updated_at=now()
  -- API-208: probe the primary key for the bounded candidate set instead of
  -- letting the planner hash-join the whole table against the CTE.
  where jobs.id = any(array(select candidates.id from candidates))
  returning jobs.*;
end
$body$;
  installed record;
BEGIN
  IF idx IS NULL THEN
    LOCK TABLE public.customer_operation_jobs IN SHARE MODE NOWAIT;
    IF (SELECT count(*) FROM (SELECT 1 FROM public.customer_operation_jobs LIMIT 10001) sample) > 10000 THEN
      RAISE EXCEPTION 'customer_operation_priority_index_requires_concurrent_build';
    END IF;
    CREATE INDEX customer_operation_jobs_priority_claim_idx ON public.customer_operation_jobs
      USING btree (priority, run_after, created_at) WHERE status IN ('queued','running');
    idx := to_regclass('public.customer_operation_jobs_priority_claim_idx');
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_index i WHERE i.indexrelid=idx
       AND i.indrelid='public.customer_operation_jobs'::regclass AND i.indisready AND i.indisvalid AND i.indislive)
     OR pg_catalog.pg_get_indexdef(idx) IS DISTINCT FROM expected_index THEN
    RAISE EXCEPTION 'customer_operation_priority_index_mismatch';
  END IF;

  SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid) AS definition, to_jsonb(p)-'prosrc' AS metadata
  INTO STRICT installed FROM pg_catalog.pg_proc p WHERE p.oid=target;
  IF installed.prosrc=successor THEN RETURN; END IF;
  IF encode(sha256(convert_to(installed.prosrc,'UTF8')),'hex') IS DISTINCT FROM predecessor_hash
    OR (length(installed.definition)-length(replace(installed.definition,installed.prosrc,'')))
        / length(installed.prosrc) <> 1 THEN
    RAISE EXCEPTION 'customer_operation_priority_claim_predecessor_changed';
  END IF;
  EXECUTE replace(installed.definition,installed.prosrc,successor);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid) IS DISTINCT FROM installed.metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=installed.oid) IS DISTINCT FROM successor THEN
    RAISE EXCEPTION 'customer_operation_priority_claim_postimage_changed';
  END IF;
END
$migration$;
