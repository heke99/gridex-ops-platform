-- OPS-096: knappen tog alltid de 100 äldsta händelserna. Gick de inte att matcha kom händelse 101 aldrig med.
-- Nu tas de som prövats minst antal gånger först, så att varje tryck går vidare i kön.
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
     order by coalesce(e.attempt_count,0),e.received_at,e.id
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
