-- NY.32, R5.25. BI för DDQ jämför mot samma anläggnings-id som i
-- leveransunderlaget. Äldre fält används bara när Ediel-id saknas.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE OR REPLACE FUNCTION gridex_ai_processing.bi_supplier_point_v1(
  c uuid,env text,actor uuid,network_id text,at_time timestamptz,item jsonb
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  day date := (at_time AT TIME ZONE 'Europe/Stockholm')::date;
  period_id uuid;
  evidence jsonb;
BEGIN
  SELECT min(p.id::text)::uuid INTO period_id
  FROM public.customer_supply_periods p
  JOIN public.metering_points m ON m.company_id=p.company_id AND m.id=p.metering_point_id
  WHERE p.company_id=c AND m.grid_owner_ediel_id=network_id AND m.grid_area_code=item->>'area'
    AND coalesce(nullif(m.ediel_metering_point_id,''),nullif(m.meter_point_id,''),m.metering_point_id)=item->>'point'
    AND coalesce(p.actual_start_date,p.start_date)<=day
    AND (coalesce(p.actual_end_date,p.end_date) IS NULL OR coalesce(p.actual_end_date,p.end_date)>day)
  HAVING count(*)=1;
  IF period_id IS NULL THEN RETURN false; END IF;
  evidence:=gridex_received_sources.supply_period_source_basis_v1(
    c,period_id,at_time,(day+1)::timestamp AT TIME ZONE 'Europe/Stockholm');
  RETURN (evidence->>'qualified'='true' AND evidence->>'legalActorId'=actor::text
    AND evidence->>'dsoEdielId'=network_id AND EXISTS (
      SELECT FROM public.ediel_messages WHERE company_id=c AND environment=env
        AND id=(evidence->>'initialSourceMessageId')::uuid)
    AND (SELECT count(*) FROM jsonb_array_elements(evidence->'sourceObjects') obj
      WHERE obj->>'point'=item->>'point' AND obj->>'identityAgency'=item->>'agency'
        AND obj->>'gridArea'=item->>'area')=1) IS TRUE;
END $$;
REVOKE ALL ON FUNCTION gridex_ai_processing.bi_supplier_point_v1(uuid,text,uuid,text,timestamptz,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
