-- En dygnsbevakning får inte fyllas av intervall från olika riktningar.
-- För blandade punkter behålls den längsta enskilda
-- täckningen. Netto och brutto räknas aldrig ihop.
BEGIN;
CREATE OR REPLACE FUNCTION public.gridex_metering_day_coverage_seconds_v1(
  p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamptz, p_to timestamptz
) RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  WITH series AS (
    SELECT v.direction,
           range_agg(tstzrange(greatest(v.period_start, p_from), least(v.period_end, p_to), '[)')) AS intervals
      FROM public.normalized_metering_values v
      JOIN public.metering_points mp ON mp.company_id = v.company_id AND mp.id = v.metering_point_id
     WHERE v.company_id = p_company_id
       AND v.metering_point_id = p_metering_point_id
       AND v.customer_id IS NOT DISTINCT FROM p_customer_id
       AND coalesce(mp.product_direction, mp.measurement_type) IN (v.direction, 'mixed')
       AND v.status IS DISTINCT FROM 'quarantined'
       AND v.revision_status = 'current'
       AND v.period_start < p_to AND v.period_end > p_from
     GROUP BY v.direction
  ), coverage AS (
    SELECT sum(extract(epoch FROM upper(r) - lower(r))) AS seconds
      FROM series CROSS JOIN LATERAL unnest(intervals) AS r
     GROUP BY direction
  )
  SELECT coalesce(max(seconds), 0) FROM coverage
$$;
COMMIT;
