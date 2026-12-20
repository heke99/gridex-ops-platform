-- U 25.A-5 pp. 52, 95, 97. Allow a missing S02 forecast through the
-- precision check only in tandem with the source check from 20261216000711.
-- Retain the original ownership, grants and validation of other messages.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $forecast$
DECLARE
  precision_guard regprocedure := 'gridex_utilts_binding.decimal_rules_v1(jsonb,text,text)'::regprocedure;
  source_guard regprocedure := 'gridex_utilts_binding.validate_decimal_source_v2(jsonb,jsonb,text)'::regprocedure;
  definition text;
  original constant text := $before$IF value='NULL' AND field IN('516','517') THEN CONTINUE; END IF;$before$;
  updated constant text := $after$IF value='NULL' AND (field IN('516','517')
   OR (code='S02' AND field='515' AND qualifier='135')) THEN CONTINUE; END IF;$after$;
  -- U pp. 52, 92–97. SG11 allows QTY [DTM] STS. Keep the original
  -- quantity grouping and duplicate checks, but refuse an S02 status
  -- whose physical parent has changed, even inside the same SEQ.
  qty_scope constant text := $before$max(pos) FILTER (WHERE tag='QTY') OVER (PARTITION BY seq_pos ORDER BY pos) AS qty_pos,$before$;
  parent_scope constant text := $after$
    max(pos) FILTER (WHERE tag<>'DTM') OVER (PARTITION BY seq_pos ORDER BY pos
      ROWS BETWEEN 2 PRECEDING AND 1 PRECEDING) AS parent_pos,$after$;
  quality constant text := $before$max(token#>>'{elements,2,0}') AS quality_code,$before$;
  own_quality constant text := $after$max(token#>>'{elements,2,0}') AS quality_code,
    bool_and(parent_pos=qty_pos) AS own_status,$after$;
  projection constant text := 'q.quality_count,q.quality_code,q.has_missing_quality,';
  missing_guard constant text := 'IF quantity_scope.quality_count IS DISTINCT FROM 1';
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex')
      FROM pg_catalog.pg_proc WHERE oid=precision_guard) IS DISTINCT FROM
      '23dfcac2d3bc8a865204e675a627d3bcf3934345473b354269ff6afbcbea4569'
  THEN RAISE EXCEPTION 'Unexpected predecessor for forecast precision'; END IF;
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex')
      FROM pg_catalog.pg_proc WHERE oid=source_guard) IS DISTINCT FROM
      '5669b4fd76cfe75492e4635710397754d0138a64db0b4f4355cdc448c64aeb93'
  THEN RAISE EXCEPTION 'Unexpected predecessor for forecast quality'; END IF;
  definition := pg_catalog.pg_get_functiondef(precision_guard);
  IF cardinality(string_to_array(definition,original)) IS DISTINCT FROM 2
  THEN RAISE EXCEPTION 'Missing or ambiguous precision check'; END IF;
  EXECUTE replace(definition,original,updated);
  definition := pg_catalog.pg_get_functiondef(source_guard);
  IF cardinality(string_to_array(definition,qty_scope)) IS DISTINCT FROM 2
    OR cardinality(string_to_array(definition,quality)) IS DISTINCT FROM 2
    OR cardinality(string_to_array(definition,projection)) IS DISTINCT FROM 2
    OR cardinality(string_to_array(definition,missing_guard)) IS DISTINCT FROM 2
  THEN RAISE EXCEPTION 'Missing or ambiguous quantity scope'; END IF;
  definition := replace(replace(definition,qty_scope,qty_scope || parent_scope),quality,own_quality);
  definition := replace(definition,projection,projection || 'q.own_status,');
  EXECUTE replace(definition,missing_guard,missing_guard || ' OR quantity_scope.own_status IS NOT TRUE');
END
$forecast$;
COMMIT;
