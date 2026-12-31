-- PROD-273: betalhändelser som avbröts mitt i togs om utan slut, först i kön varje gång.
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

  -- Ett försök som avbryts räknas också. Efter sista försöket behöver en människa titta på händelsen.
  update public.invoice_provider_events e
     set status='needs_review',processed_at=evaluated_at,processing_token=null,processing_started_at=null,
         failure_reason='retry_exhausted: interrupted'
   where e.id in (
     select stuck.id from public.invoice_provider_events stuck
      where stuck.company_id is not null
        and (p_company_id is null or stuck.company_id=p_company_id)
        and stuck.status='processing' and stuck.processing_started_at < reclaim_cutoff
        and coalesce(stuck.attempt_count,0) >= max_attempts
      for update skip locked
   );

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
         or (e.status='processing' and e.processing_started_at < reclaim_cutoff and coalesce(e.attempt_count,0) < max_attempts)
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
