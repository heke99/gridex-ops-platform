-- Sök negativa kandidater inom bolaget. Bara läsbara mätvärden kan ge en avvikelse.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_scan_data_quality_v1(uuid,date,uuid)'::regprocedure;
  definition text := pg_get_functiondef(target);
  anchor constant text := $old$union all select 'metering_value',v.id,'invalid_metering_value' from public.metering_values_readable_v1 v where p_point is null and v.company_id=p_company and gridex_quality.operational_customer_source_v1(p_company,'metering_value',v.id) and coalesce(v.value_kwh,v.quantity_kwh)<0$old$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
      IS DISTINCT FROM '7720597a17b42f183e476ca26f5af9decd1dfda042efec01cb88678a184c583b'
     OR cardinality(string_to_array(definition,anchor))<>2 THEN
    RAISE EXCEPTION 'data_quality_scan_source_changed' USING ERRCODE='55000';
  END IF;
  -- Behåll säkerhetsbarriären och pröva både värde och läsbehörighet i vyn.
  -- OFFSET 0 bevarar ett uppslag per kandidat även för en generisk frågeplan.
  EXECUTE replace(definition,anchor,$new$union all select 'metering_value',v.id,'invalid_metering_value'
  from public.metering_values candidate
  cross join lateral (
    select m.id from public.metering_values_readable_v1 m
    where m.company_id=p_company and m.id=candidate.id and coalesce(m.value_kwh,m.quantity_kwh)<0
    offset 0
  ) v
  where p_point is null and candidate.company_id=p_company and coalesce(candidate.value_kwh,candidate.quantity_kwh)<0
    and gridex_quality.operational_customer_source_v1(p_company,'metering_value',v.id)$new$);
END
$migration$;
COMMIT;
