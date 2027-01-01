-- När svarslarmets tidsfönster har löpt ut ska den öppna svarsuppgiften
-- inte ge ett nytt larm via den ordinarie uppgiftskön. För en separat
-- registrering gäller samma tidsvillkor och leveranskvitton som förut.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target constant regprocedure := 'gridex_answer_alarms.covered_v1()'::regprocedure;
  prior constant text := '8c2a189d86b5b0c8f6ed9576d1c0505cbb69f8550870fdf1e741b76e369bc72f';
  wanted constant text := 'ffb004257c8600cb9e300944435a5fc446df752f4f5ac4604a22c2c771b03942';
  attrs jsonb;
  definition text;
  original text;
  digest text;
BEGIN
  SELECT to_jsonb(p)-'prosrc', pg_get_functiondef(p.oid), p.prosrc, encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    INTO STRICT attrs, definition, original, digest FROM pg_catalog.pg_proc p WHERE p.oid=target;
  IF digest = prior THEN
    EXECUTE replace(definition,original,replace(replace(original,
      $before$with active as materialized (
  select o.* from gridex_answer_alarms.open_v1() o$before$,
      $after$with opened as materialized (
  select o.* from gridex_answer_alarms.open_v1() o
 ), active as materialized (
  select o.* from opened o$after$),
      'select task_id from active where task_id is not null',
      'select task_id from opened where task_id is not null'));
  ELSIF digest IS DISTINCT FROM wanted THEN
    RAISE EXCEPTION 'answer_task_coverage_predecessor_changed';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=wanted AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'answer_task_coverage_definition_changed';
  END IF;
END
$migration$;
COMMIT;
