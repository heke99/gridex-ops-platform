-- Efter ordinarie sessions- och behörighetskontroll kan en tom arbetskö
-- besvaras utan att planera och läsa alla källor till importens status.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_read_staff_e66_import_progress_v1(uuid,uuid)'::regprocedure;
  src text;
  definition text;
  anchor constant text := 'RETURN QUERY
  SELECT w.company_id,r.id,r.customer_id,';
  guard constant text := $guard$IF NOT EXISTS (
    SELECT FROM gridex_e66_intake.work w
    WHERE w.company_id=p_company AND w.phase IN ('normalization','readiness')
  ) THEN RETURN; END IF;
  $guard$;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target AND provolatile='s';
  IF array_length(string_to_array(src,anchor),1) IS DISTINCT FROM 2 OR
     position('e66_staff_import_progress_forbidden' in src) NOT BETWEEN 1 AND position(anchor in src) OR
     position('WHERE w.company_id=p_company AND w.phase IN (''normalization'',''readiness'')' in src)=0 THEN
    RAISE EXCEPTION 'Oväntad förlaga för %',target;
  END IF;
  EXECUTE replace(definition,src,replace(src,anchor,guard||anchor));
END
$patch$;
COMMIT;
