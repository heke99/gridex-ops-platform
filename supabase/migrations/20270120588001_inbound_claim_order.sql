-- r4456: 18.8. Stable order among available jobs. Concurrent workers still skip locked rows.
-- Selection needs a tie-breaker at page boundaries. UPDATE RETURNING has no order guarantee.
create or replace function public.claim_inbound_processing_jobs(
  p_environment text default null,
  p_limit integer default 50,
  p_worker_id text default 'inbound-mail-engine',
  p_stale_after interval default interval '10 minutes'
)
returns setof public.inbound_processing_jobs
language plpgsql
security invoker
set search_path to public, pg_temp
as $$
begin
  return query
  with candidates as (
    select j.id
    from public.inbound_processing_jobs j
    left join public.inbound_email_messages m on m.id = j.inbound_email_message_id
    where (
      j.status in ('queued', 'retry', 'received')
      or (j.status = 'processing' and j.locked_at < now() - p_stale_after)
    )
      and (j.locked_at is null or j.locked_at < now() - p_stale_after)
      and (p_environment is null or coalesce(m.environment, 'test') = p_environment)
    order by j.created_at asc, j.id asc
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    -- FOR UPDATE OF j: never lock the nullable side of the LEFT JOIN.
    for update of j skip locked
  ), updated as (
    update public.inbound_processing_jobs j
       set status = 'processing',
           step = 'processor_claimed',
           locked_at = now(),
           locked_by = p_worker_id,
           started_at = now(),
           finished_at = null,
           attempts_count = coalesce(j.attempts_count, 0) + 1,
           error_message = case when j.status = 'processing' then coalesce(j.error_message, 'stale_inbound_lock_reclaimed') else null end,
           updated_at = now()
     where j.id in (select id from candidates)
     returning j.*
  )
  select * from updated order by created_at asc, id asc;
end;
$$;
