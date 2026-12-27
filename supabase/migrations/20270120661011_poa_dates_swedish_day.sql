-- r4456, 25.23: en fullmakt som kunden gav efter midnatt svensk tid gäller direkt.
-- Fullmaktens datum är svenska kalenderdagar. current_date är databasens dag i UTC och börjar en eller två timmar senare.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  v_name constant regprocedure := 'public.gridex_commit_customer_application_provisioning(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure;
  v_definition text := pg_get_functiondef(v_name);
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=v_name) IS DISTINCT FROM
      'df80dbde1c87988fb2c74060d65c1ecdbb2908d23445132f1e1db70e1f046ffc'
    OR cardinality(string_to_array(v_definition,'poa.valid_from <= current_date'))<>2 OR cardinality(string_to_array(v_definition,'poa.valid_to >= current_date'))<>2
    OR cardinality(string_to_array(v_definition,'current_date'))<>3 THEN
    RAISE EXCEPTION 'application_provisioning_predecessor_changed' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_definition,'current_date',$day$(now() at time zone 'Europe/Stockholm')::date$day$);
END $change$;
COMMIT;
