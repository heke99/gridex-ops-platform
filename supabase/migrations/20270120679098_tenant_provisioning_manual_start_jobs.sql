-- The six manual onboarding records are inserted alongside the original
-- provisioning request in one transaction. Both tables use now() for created_at.
-- Keep earlier jobs with another origin, and unknown job types, visible to the
-- worker. Preserve every existing status, including retries and dead letters.
BEGIN;

DO $migration$
DECLARE
  target constant regprocedure := 'public.canonical_claim_company_provisioning_jobs(text,integer,integer)'::regprocedure;
  definition text := pg_get_functiondef(target);
  eligible_anchor constant text := $anchor$        where pending.status in ('pending','retry')$anchor$;
  ranked_anchor constant text := $anchor$    join eligible_companies eligible on eligible.company_id = job.company_id
    where job.status in ('pending','retry')$anchor$;
  -- Use the same qualification before choosing companies and before ranking jobs.
  exclusion constant text := $filter$
%2$sand not (
%2$s  %1$I.job_key in ('legal_profile','email_configuration','capability_review',
%2$s                     'onboarding_tasks','admin_access','ediel_configuration')
%2$s  and exists (
%2$s    select 1 from public.canonical_provisioning_requests origin
%2$s    where origin.company_id = %1$I.company_id
%2$s      and origin.idempotency_key = %1$I.idempotency_key
%2$s      and origin.created_at = %1$I.created_at
%2$s  )
%2$s)$filter$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
       IS DISTINCT FROM '5b74e12e135121137d4dac9e4ddb9553f94a5b90a21476bc84289d277b9aa284'
     OR cardinality(string_to_array(definition,eligible_anchor)) <> 2
     OR cardinality(string_to_array(definition,ranked_anchor)) <> 2
  THEN
    RAISE EXCEPTION 'tenant_provisioning_claim_prerequisite_changed' USING ERRCODE='55000';
  END IF;
  definition := replace(definition,eligible_anchor,eligible_anchor || format(exclusion,'pending','          '));
  definition := replace(definition,ranked_anchor,ranked_anchor || format(exclusion,'job','      '));
  EXECUTE definition;
END $migration$;

COMMIT;
