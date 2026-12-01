-- API-134: let the rate limiter's per-window cleanup use its time index.
--
-- The cleanup predicate compared window_started_at with the volatile
-- expression clock_timestamp() - interval '2 hours'. Postgres cannot use a
-- volatile expression as an index condition, so the first request in every
-- new bucket scanned the whole counter table. The bound is now computed once
-- into a PL/pgSQL variable (a plan parameter). Measured in an isolated PG17
-- container with 60 000 synthetic buckets, 3 expired: 688 -> 8 shared buffers,
-- same 3 rows deleted.
--
-- Body is otherwise identical to the captured definition; signature, SECURITY
-- DEFINER, search_path, ownership, comment and grants are preserved by
-- CREATE OR REPLACE. Grants are restated defensively.

CREATE OR REPLACE FUNCTION public.integration_api_rate_limit_check(p_api_client_id uuid, p_route text, p_limit integer, p_window_seconds integer DEFAULT 60) RETURNS TABLE(allowed boolean, request_count integer, limit_value integer, reset_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_window_seconds integer := greatest(1, least(coalesce(p_window_seconds, 60), 3600));
  v_limit integer := coalesce(p_limit, 0);
  v_route text := nullif(btrim(coalesce(p_route, '')), '');
  v_window_start timestamptz;
  v_company_id uuid;
  v_count integer;
  v_cleanup_before timestamptz;
begin
  if p_api_client_id is null or v_route is null then
    raise exception 'api_client_id and route are required' using errcode = '22023';
  end if;

  if v_limit <= 0 then
    raise exception 'rate limit must be greater than zero' using errcode = '22023';
  end if;

  select c.company_id
  into v_company_id
  from public.integration_api_clients c
  where c.id = p_api_client_id
    and c.status = 'active';

  if v_company_id is null then
    raise exception 'active API client not found' using errcode = '42501';
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / v_window_seconds) * v_window_seconds
  );

  insert into public.integration_api_rate_limit_buckets (
    api_client_id,
    company_id,
    route,
    window_started_at,
    request_count,
    updated_at
  ) values (
    p_api_client_id,
    v_company_id,
    left(v_route, 300),
    v_window_start,
    1,
    clock_timestamp()
  )
  on conflict (api_client_id, route, window_started_at)
  do update set
    request_count = public.integration_api_rate_limit_buckets.request_count + 1,
    company_id = excluded.company_id,
    updated_at = clock_timestamp()
  returning integration_api_rate_limit_buckets.request_count into v_count;

  -- Cleanup once per newly opened bucket rather than on every request.
  if v_count = 1 then
    -- API-134: a fixed bound is a plan parameter, so the cleanup index applies.
    v_cleanup_before := clock_timestamp() - interval '2 hours';
    delete from public.integration_api_rate_limit_buckets
    where window_started_at < v_cleanup_before;
  end if;

  return query select
    v_count <= v_limit,
    v_count,
    v_limit,
    v_window_start + make_interval(secs => v_window_seconds);
end;
$$;

REVOKE ALL ON FUNCTION public.integration_api_rate_limit_check(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.integration_api_rate_limit_check(uuid, text, integer, integer) TO service_role;
