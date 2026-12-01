-- API-198 (owner decision): the automatic retry claimed needs_review/failed provider events by
-- received_at with no next-attempt time or cap, so the same 50 older review rows filled every
-- batch and newer failures never ran.
--  * Automatic claim: a needs_review/failed row is due when processed_at + wait has passed, where
--    wait = 15 min * 2^(attempt_count-1), at most 24 h. After 8 attempts the row is not claimed
--    automatically again; it stays visible as needs_review (never dead_letter).
--  * Operator "Ombearbeta" has its own tenant-scoped function that skips the wait and the cap.
--  * Tenant filter, FOR UPDATE SKIP LOCKED, the age limit and stale-processing reclaim are kept.
-- Signature, SECURITY DEFINER, search_path and grants of the existing claim are preserved.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE OR REPLACE FUNCTION public.gridex_claim_invoice_provider_events(p_company_id uuid, p_statuses text[], p_limit integer, p_processing_token uuid, p_max_age_days integer DEFAULT 365) RETURNS SETOF public.invoice_provider_events
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  evaluated_at timestamptz;
  received_cutoff timestamptz;
  reclaim_cutoff timestamptz;
  max_attempts constant integer := 8;
begin
  if p_processing_token is null or p_statuses is null or coalesce(array_length(p_statuses,1),0)=0
     or p_limit is null or p_limit < 1 or p_limit > 500
     or p_max_age_days is null or p_max_age_days < 1 or p_max_age_days > 3650 then
    raise exception 'invalid_provider_event_claim_arguments' using errcode='22023';
  end if;
  if exists(select 1 from unnest(p_statuses) s where s not in ('received','needs_review','failed')) then
    raise exception 'invalid_provider_event_claim_status' using errcode='22023';
  end if;

  evaluated_at := clock_timestamp();
  received_cutoff := evaluated_at-(p_max_age_days::text||' days')::interval;
  reclaim_cutoff := evaluated_at-interval '15 minutes';

  return query
  with candidates as (
    select e.id
      from public.invoice_provider_events e
     where e.company_id is not null
       and (p_company_id is null or e.company_id=p_company_id)
       and e.received_at >= received_cutoff
       and e.status IN ('received','needs_review','failed','processing')
       and (
         e.status='received' and e.status=any(p_statuses)
         or (e.status in ('needs_review','failed') and e.status=any(p_statuses)
             and e.attempt_count < max_attempts
             and (e.processed_at is null
                  or e.processed_at + least(interval '15 minutes' * power(2, greatest(e.attempt_count,1)-1)::integer,
                                            interval '24 hours') <= evaluated_at))
         or (e.status='processing' and e.processing_started_at < reclaim_cutoff)
       )
     order by e.received_at,e.id
     for update skip locked
     limit p_limit
  ), claimed as (
    update public.invoice_provider_events e
       set status='processing',
           processing_token=p_processing_token,
           processing_started_at=clock_timestamp(),
           attempt_count=coalesce(e.attempt_count,0)+1,
           failure_reason=null
      from candidates c
     where e.id=c.id
     returning e.*
  )
  select * from claimed order by received_at,id;
end;
$$;

-- Operator reprocess: one explicit company, needs_review/failed only, no wait and no cap.
CREATE OR REPLACE FUNCTION public.gridex_claim_invoice_provider_events_for_operator_v1(p_company_id uuid, p_limit integer, p_processing_token uuid, p_max_age_days integer DEFAULT 30) RETURNS SETOF public.invoice_provider_events
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  received_cutoff timestamptz;
begin
  if p_company_id is null or p_processing_token is null
     or p_limit is null or p_limit < 1 or p_limit > 500
     or p_max_age_days is null or p_max_age_days < 1 or p_max_age_days > 3650 then
    raise exception 'invalid_provider_event_operator_claim_arguments' using errcode='22023';
  end if;
  received_cutoff := clock_timestamp()-(p_max_age_days::text||' days')::interval;

  return query
  with candidates as (
    select e.id
      from public.invoice_provider_events e
     where e.company_id=p_company_id
       and e.received_at >= received_cutoff
       and e.status in ('needs_review','failed')
     order by e.received_at,e.id
     for update skip locked
     limit p_limit
  ), claimed as (
    update public.invoice_provider_events e
       set status='processing',
           processing_token=p_processing_token,
           processing_started_at=clock_timestamp(),
           attempt_count=coalesce(e.attempt_count,0)+1,
           failure_reason=null
      from candidates c
     where e.id=c.id
     returning e.*
  )
  select * from claimed order by received_at,id;
end;
$$;
REVOKE ALL ON FUNCTION public.gridex_claim_invoice_provider_events_for_operator_v1(uuid,integer,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_invoice_provider_events_for_operator_v1(uuid,integer,uuid,integer) TO service_role;

-- Already exhausted failures become visible review cases; nothing is moved to dead_letter.
UPDATE public.invoice_provider_events
   SET status='needs_review',
       failure_reason='retry_exhausted: '||coalesce(failure_reason,'okänt fel')
 WHERE status='failed' AND attempt_count >= 8;

NOTIFY pgrst, 'reload schema';
