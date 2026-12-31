-- Without table statistics the planner merge joins on the series alone and compares every value in the file
-- with every stored value. A month then exceeds the 8 second limit on every turn and the file gets no answer.
-- Only the plan setting changes: the body, rights and answers stay the same.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $m$
DECLARE target oid:=to_regprocedure('gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)'); attributes jsonb; config text[];
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'e66_newer_period_function_missing'; END IF;
  SELECT to_jsonb(p)-'proconfig',p.proconfig INTO attributes,config FROM pg_proc p WHERE p.oid=target;
  ALTER FUNCTION gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid) SET enable_mergejoin=off;
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND to_jsonb(p)-'proconfig'=attributes
    AND p.proconfig=array_remove(config,'enable_mergejoin=off')||'enable_mergejoin=off'::text)
  THEN RAISE EXCEPTION 'e66_newer_period_attributes_changed'; END IF;
END $m$;
COMMIT;
