-- E05 / OPS-040 och OPS-041. Ett värde som kom innan leveransperioden var registrerad hålls åtskilt
-- och får då inget kvitto. När perioden blir känd släpps värdet, men kvittot skrevs aldrig. Filen
-- kunde därför aldrig stänga begäran som den svarade på. Nu skrivs kvittot innan filen avslutas,
-- men bara när värdet fortfarande är filens eget, oförändrat och gällande, och kund, plats, punkt
-- och begäran fortfarande hör ihop. Annars stannar filen med sitt ärende, som förut.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_e66_intake.receipt_released_values_v1(p_company uuid,p_environment text,p_source uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE hour record; owner jsonb; o jsonb; point uuid;
BEGIN
  FOR hour IN
    SELECT e.ordinal,m value,k.contract,k.series_id,k.contract_hash
    FROM gridex_e66_metering_stage.jobs j
    JOIN gridex_utilts_binding.contracts k ON (k.company_id,k.environment,k.source_message_id,k.transaction_id,k.contract_hash)
      =(j.company_id,j.environment,j.source_id,j.transaction_id,j.contract_hash)
    JOIN gridex_e66_metering_stage.effects e ON e.source_id=j.source_id
    JOIN public.metering_values m ON (m.company_id,m.id)=(j.company_id,e.metering_id)
    WHERE (j.company_id,j.environment,j.source_id)=(p_company,p_environment,p_source)
      AND j.ready_ordinal=j.observation_count
      AND m.source_ediel_message_id=p_source AND m.is_current AND m.revision_status='current'
      AND m.status IS DISTINCT FROM 'quarantined' AND m.customer_id IS NOT NULL
      AND NOT EXISTS(SELECT FROM gridex_utilts_binding.metering_application_receipts r
        WHERE (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal)
          =(j.company_id,j.environment,j.source_id,j.transaction_id,e.ordinal))
    ORDER BY e.ordinal
  LOOP
    o:=hour.contract->'observations'->hour.ordinal;
    owner:=gridex_utilts_binding.e66_observation_owner_v1(p_company,hour.series_id,hour.contract->'metering',o);
    IF ((hour.value).customer_id::text,(hour.value).site_id::text,(hour.value).customer_site_id::text,(hour.value).metering_point_id::text,(hour.value).source_request_id::text)
        IS DISTINCT FROM (owner->>'customerId',owner->>'siteId',owner->>'customerSiteId',owner->>'meteringPointId',owner->>'sourceRequestId')
      OR ((hour.value).period_start,(hour.value).period_end,(hour.value).value_kwh,(hour.value).quality_code)
        IS DISTINCT FROM ((o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz,(o->>'quantity')::numeric,o->>'quality')
    THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
    PERFORM gridex_utilts_binding.record_value_application_v1(hour.value,hour.contract,hour.ordinal,p_source,decode(hour.contract_hash,'hex'));
    point:=(hour.value).metering_point_id;
  END LOOP;
  -- Stänger bara ärendet om perioden när varje värde i filen har sin kund och sitt kvitto.
  IF point IS NOT NULL THEN PERFORM gridex_utilts_binding.resolve_period_review_v1(p_company,p_source,point,p_actor); END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.receipt_released_values_v1(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $apply$
DECLARE target regprocedure:='public.gridex_seal_e66_with_request_handoff_v1(uuid,text,uuid,uuid,uuid,uuid)'::regprocedure;
  src text; updated text; attributes jsonb;
  mark constant text:=$a$ SELECT array_agg(e.metering_id ORDER BY e.ordinal) INTO meter_ids$a$;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
  IF cardinality(string_to_array(src,mark))<>2 THEN RAISE EXCEPTION 'e66_receipts_predecessor_changed'; END IF;
  -- Efter alla kontroller av bolag, uppdrag och begäran, i samma transaktion som avslutet.
  updated:=replace(src,mark,$b$ PERFORM gridex_e66_intake.receipt_released_values_v1(p_company,p_environment,p_source,p_actor);
$b$||mark);
  EXECUTE replace(pg_get_functiondef(target),src,updated);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
  THEN RAISE EXCEPTION 'e66_receipts_attributes_changed'; END IF;
END $apply$;
COMMIT;
