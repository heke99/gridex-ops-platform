-- U 25.A-5 pp. 52, 95, 97. A missing S02 forecast has its own STS+8+46.
-- Keep the existing source membership, quantity windows, timestamps and grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $forecast$
DECLARE
  target regprocedure := 'gridex_utilts_binding.validate_decimal_source_v2(jsonb,jsonb,text)'::regprocedure;
  definition text;
  original constant text := $before$IF source_quantity#>>'{elements,1,0}' IN ('136','220') AND source_quantity#>>'{elements,1,1}'='NULL' THEN$before$;
  updated constant text := $after$IF code='S02' AND source_quantity#>>'{elements,1,0}'='135'
    AND source_quantity#>>'{elements,1,1}'='NULL' THEN
   IF quantity_scope.quality_count IS DISTINCT FROM 1
     OR quantity_scope.quality_code IS DISTINCT FROM '46'
     OR supplied->'quality' IS DISTINCT FROM '"46"'::jsonb
     OR supplied->'value' IS DISTINCT FROM 'null'::jsonb THEN RETURN false; END IF;
  ELSIF source_quantity#>>'{elements,1,0}' IN ('136','220') AND source_quantity#>>'{elements,1,1}'='NULL' THEN$after$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex')
      FROM pg_catalog.pg_proc WHERE oid=target) IS DISTINCT FROM
      '66aa2c0bd61d6361bbf2c0a2395783627ea57e359fad1e5efeeb69c85a102e80'
  THEN RAISE EXCEPTION 'Unexpected predecessor for S02 source quality'; END IF;
  definition := pg_catalog.pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,original)) IS DISTINCT FROM 2
  THEN RAISE EXCEPTION 'Missing or ambiguous source quantity check'; END IF;
  EXECUTE replace(definition,original,updated);
END
$forecast$;
COMMIT;
