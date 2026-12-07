-- API-94: purge expired energy lookup cache rows in bounded batches.
--
-- Reads already ignore rows whose expires_at has passed, but nothing deleted
-- them. A read-only production measurement found 47 rows, all expired, the
-- oldest from 2026-08-24. The table is a platform cache shared by the energy
-- resolver (no tenant data is exposed by deleting an expired row; rows without
-- expires_at are kept untouched). The purge runs from the existing energy
-- platform cron (grid area import cron) and deletes at most p_limit of the
-- oldest expired rows per call, skipping rows locked by a concurrent writer.
--
-- The expires_at index lets each batch find the oldest expired rows without
-- scanning live cache rows. SECURITY INVOKER, empty search_path, EXECUTE only
-- for service_role (which already owns all cache writes).

create index if not exists platform_energy_lookup_cache_expires_idx
  on public.platform_energy_lookup_cache (expires_at)
  where expires_at is not null;

create function public.gridex_purge_expired_energy_lookup_cache_v1(p_limit integer)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare v_deleted integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'energy_lookup_cache_purge_limit_invalid' using errcode = '22023';
  end if;
  with expired as (
    select c.id from public.platform_energy_lookup_cache c
    where c.expires_at is not null and c.expires_at <= now()
    order by c.expires_at
    limit p_limit
    for update skip locked
  )
  delete from public.platform_energy_lookup_cache c
  using expired
  where c.id = expired.id
    and c.expires_at <= now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$$;

revoke all on function public.gridex_purge_expired_energy_lookup_cache_v1(integer) from public, anon, authenticated;
grant execute on function public.gridex_purge_expired_energy_lookup_cache_v1(integer) to service_role;
