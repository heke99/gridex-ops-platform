-- PM.14. A missing observation cannot complete a production day. Keep
-- valid zero production and corrections, and retain the existing read source.
BEGIN;
SET LOCAL check_function_bodies = on;

DO $watch$
DECLARE
  target regprocedure := 'public.gridex_metering_day_values_v1(uuid,uuid,uuid,timestamptz,timestamptz)'::regprocedure;
  original text;
  anchor constant text := 'AND v.revision_status <> ''void''';
BEGIN
  SELECT prosrc INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = target;
  -- 2.17a changes only the relation. Check both installations against the
  -- same baseline, then patch the live definition including its permission gate.
  IF encode(sha256(convert_to(replace(original,
       'public.normalized_metering_values_readable_v1 ', 'public.normalized_metering_values '), 'UTF8')), 'hex')
       IS DISTINCT FROM '6b47d380b99639a0194bf758709643e8ad716edc005ecd7b1096e0540af6e7c7' THEN
    RAISE EXCEPTION 'metering_day_values_source_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target), anchor, anchor || $predicate$
     AND (v.direction <> 'production' OR v.source_type <> 'ediel_utilts' OR (
       v.period_end - v.period_start = interval '15 minutes'
       AND mod(extract(epoch FROM v.period_start), 900) = 0
       AND v.quantity_kwh >= 0 AND v.quantity_kwh < 'Infinity'::numeric
       AND btrim(v.quality_status) IS DISTINCT FROM '46'
     ))$predicate$);
END
$watch$;

COMMIT;
