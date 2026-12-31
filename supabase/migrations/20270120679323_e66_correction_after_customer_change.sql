-- E05 / OPS-038. En rättelse för en avslutad period gäller kunden som hade perioden, även när
-- mätpunkten nu ligger på en ny kund. Den rättade filens ägare för varje timme är redan prövad och
-- fryst, eller står i den gamla filens underlag när punkten bara hade en kund. Förr krävdes dessutom att punktens nuvarande kund var densamma som när den första filen kom,
-- så varje rättelse efter ett kundbyte stannade. Nu godtas den tidigare ägaren när leveransperioden
-- fortfarande pekar på samma kund, avtal och plats, och punkten finns kvar i bolaget hos samma nätägare.
-- Den nya filen prövas som förut, och båda filerna måste peka på samma kund.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_e66_intake.corrected_hour_owner_v1(p_company uuid,p_series uuid,p_metering jsonb,p_observation jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE kept gridex_utilts_binding.e66_period_owners%rowtype; point public.metering_points%rowtype; current_period jsonb; owner jsonb;
  unchanged boolean; same boolean;
BEGIN
  SELECT * INTO kept FROM gridex_utilts_binding.e66_period_owners x
    WHERE (x.company_id,x.series_id,x.point_id)=(p_company,p_series,(p_metering->>'meteringPointId')::uuid)
      AND (x.period_start,x.period_end)=((p_observation->>'periodStart')::timestamptz,(p_observation->>'periodEnd')::timestamptz)
    FOR UPDATE;
  SELECT * INTO point FROM public.metering_points x WHERE (x.company_id,x.id)=(p_company,(p_metering->>'meteringPointId')::uuid) FOR SHARE;
  unchanged:=CASE WHEN kept.series_id IS NULL THEN point.customer_id::text IS NOT DISTINCT FROM p_metering->>'customerId'
    ELSE kept.live_owner IS NOT DISTINCT FROM jsonb_build_array(point.customer_id,point.site_id,point.customer_site_id,point.grid_owner_id) END;
  IF unchanged OR point.id IS NULL OR point.grid_owner_id::text IS DISTINCT FROM p_metering->>'gridOwnerId'
    OR (kept.series_id IS NOT NULL AND kept.assignment->>'periodId' IS NULL)
  THEN RETURN gridex_utilts_binding.e66_observation_owner_v1(p_company,p_series,p_metering,p_observation); END IF;
  PERFORM FROM public.customer_supply_periods s WHERE (s.company_id,s.metering_point_id)=(p_company,point.id) ORDER BY s.id FOR SHARE;
  PERFORM FROM public.customer_contracts k WHERE (k.company_id,k.metering_point_id)=(p_company,point.id) ORDER BY k.id FOR SHARE;
  current_period:=gridex_utilts_binding.e66_assignment_v1(p_company,point.id,
    (p_observation->>'periodStart')::timestamptz,(p_observation->>'periodEnd')::timestamptz);
  same:=CASE WHEN kept.series_id IS NOT NULL THEN kept.assignment IS NOT DISTINCT FROM current_period
    ELSE (current_period->>'customerId',current_period->>'siteId',current_period->>'customerSiteId')
      IS NOT DISTINCT FROM (p_metering->>'customerId',p_metering->>'siteId',p_metering->>'customerSiteId') END;
  IF current_period->>'periodId' IS NULL OR same IS NOT TRUE
  THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
  -- Begäran jämförs inte här: den hör till den fil som svarade på den.
  owner:=p_metering||current_period||jsonb_build_object('sourceRequestId',NULL);
  PERFORM gridex_utilts_binding.lock_attribution_v1(p_company,owner,false);
  RETURN owner;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.corrected_hour_owner_v1(uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $apply$
DECLARE target regprocedure:='gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)'::regprocedure;
  src text; updated text; attributes jsonb;
  old_text constant text:=$a$gridex_utilts_binding.e66_observation_owner_v1(
          p_company_id,sc046_old.id,$a$;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
  IF cardinality(string_to_array(src,old_text))<>2 THEN RAISE EXCEPTION 'e66_corrected_owner_predecessor_changed'; END IF;
  updated:=replace(src,old_text,$b$gridex_e66_intake.corrected_hour_owner_v1(
          p_company_id,sc046_old.id,$b$);
  EXECUTE replace(pg_get_functiondef(target),src,updated);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
  THEN RAISE EXCEPTION 'e66_corrected_owner_attributes_changed'; END IF;
END $apply$;
COMMIT;
