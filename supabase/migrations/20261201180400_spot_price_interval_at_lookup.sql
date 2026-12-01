-- API-101: look up the spot price interval covering an instant with a range index.
--
-- The current-price read filtered time_start <= t AND time_end > t, sorted by
-- time_start and asked for 20 rows. Only one or two rows can cover t per source,
-- so the LIMIT was never reached and the btree scan walked the whole history of
-- the source/area; with a gap after the last interval it returned nothing after
-- the same walk. Measured in an isolated PG17 container with 701 280 synthetic
-- intervals (2 sources x 4 areas x hour + quarter-hour, two years):
--   current instant 531 -> 19 shared buffers, gap after history 531 -> 1,
--   historical instant 136 -> 19; identical rows, including at interval joins.
-- The index uses only the core range GiST operator class (no extension).
-- Start is inclusive and end exclusive ('[)'), exactly as before.
--
-- The function is SECURITY INVOKER (callers keep their own table privileges and
-- RLS), STABLE, has an empty search_path, validates its inputs and is
-- executable only by service_role, the current caller of the market price API.

create index if not exists spot_price_intervals_active_range_idx
  on public.spot_price_intervals using gist (tstzrange(time_start, time_end, '[)'));

create function public.gridex_spot_price_intervals_at_v1(
  p_sources text[],
  p_price_area text,
  p_at timestamptz
) returns table(
  source text,
  price_area text,
  time_start timestamptz,
  time_end timestamptz,
  sek_per_kwh numeric,
  resolution text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select i.source, i.price_area, i.time_start, i.time_end, i.sek_per_kwh, i.resolution
  from public.spot_price_intervals i
  where cardinality(p_sources) between 1 and 20
    and p_at is not null
    and i.source = any(p_sources)
    and i.price_area = p_price_area
    and tstzrange(i.time_start, i.time_end, '[)') @> p_at
  order by i.time_start desc
  limit 20
$$;

revoke all on function public.gridex_spot_price_intervals_at_v1(text[], text, timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_spot_price_intervals_at_v1(text[], text, timestamptz) to service_role;
