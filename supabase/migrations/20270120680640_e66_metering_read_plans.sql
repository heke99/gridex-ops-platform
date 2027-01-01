-- SIM-65. Samma källor och ordning, en sökning per nyckel.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_e66_intake.source_probe_of_v1(uuid,uuid,text,integer,jsonb,text)'::regprocedure) IS DISTINCT FROM '293a462b9a8259b395a4667a3df2bbd4'
 THEN RAISE EXCEPTION 'unexpected definition of gridex_e66_intake.source_probe_of_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION gridex_e66_intake.source_probe_of_v1(p_company_id uuid, p_source_message_id uuid, p_transaction_id text, p_observation_ordinal integer, p_contract jsonb, p_graph text) RETURNS TABLE(series_row public.meter_reading_series, graph_key text, cohort_key jsonb, source_ids uuid[])
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE v_attribution jsonb;v_observation jsonb;v_key text;v_raw jsonb;
BEGIN
 SELECT h.* INTO series_row FROM public.ediel_ack_transaction_results a
 JOIN public.meter_reading_series h ON h.id=a.persisted_series_id
 WHERE a.company_id=p_company_id AND a.source_message_id=p_source_message_id AND a.source_transaction_id=p_transaction_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_consumption_not_accepted' USING ERRCODE='P0U01'; END IF;
 cohort_key:=jsonb_build_array(p_company_id::text,series_row.series_kind,series_row.message_code,
  coalesce(series_row.external_metering_point_id,''),coalesce(series_row.grid_area_id,''),
  series_row.period_start,series_row.period_end,series_row.resolution,coalesce(series_row.product_id,''));
 -- Seriens underlag är stort i en månadsserie. Det packas upp en gång, och inte alls när anroparen redan har läst det i samma transaktion.
 IF p_contract IS NOT NULL THEN graph_key:=p_graph;v_attribution:=p_contract->'metering';v_observation:=p_contract#>ARRAY['observations',p_observation_ordinal::text];
 ELSE
 v_raw:=series_row.raw_transaction||'{}'::jsonb;
 SELECT concat_ws('|',p_company_id::text,o.environment,coalesce(v_raw->>'seriesKind','actual'),
  o.message_code,coalesce(v_raw->>'externalMeteringPointId',''),coalesce(v_raw->>'gridAreaId',''),
  coalesce(v_raw->>'periodStart',''),coalesce(v_raw->>'periodEnd',''),
  coalesce(v_raw->>'resolution','UNKNOWN'),coalesce(v_raw->>'productId','')) INTO graph_key FROM public.ediel_messages o WHERE o.id=p_source_message_id;
 v_attribution:=v_raw#>'{consumptionContract,metering}';
 v_observation:=v_raw#>ARRAY['consumptionContract','observations',p_observation_ordinal::text];
 END IF;
 v_key:=concat_ws('|',p_company_id::text,v_attribution->>'meteringPointId',v_observation->>'periodStart',v_observation->>'periodEnd',
  coalesce(v_observation->>'registerCode','default-register'),coalesce(v_observation->>'productCode','default-product'),v_observation->>'direction',v_observation->>'unit');
 WITH current_values AS MATERIALIZED (
  SELECT m.id,m.company_id,m.source_ediel_message_id FROM public.metering_values m
   WHERE m.company_id=p_company_id AND m.canonical_dedupe_key=v_key AND m.is_current
 )
 SELECT (SELECT array_agg(DISTINCT source_id ORDER BY source_id) FROM (
   SELECT p_source_message_id AS source_id
   UNION ALL SELECT h.source_ediel_message_id FROM public.meter_reading_series h WHERE h.company_id=p_company_id AND coalesce(h.external_metering_point_id,'')=coalesce(series_row.external_metering_point_id,'')
     AND coalesce(h.period_start,'-infinity'::timestamptz)=coalesce(series_row.period_start,'-infinity'::timestamptz)
     AND jsonb_build_array(h.company_id::text,h.series_kind,h.message_code,coalesce(h.external_metering_point_id,''),
    coalesce(h.grid_area_id,''),h.period_start,h.period_end,h.resolution,coalesce(h.product_id,''))=cohort_key
   UNION ALL SELECT m.source_ediel_message_id FROM current_values m
   UNION ALL SELECT l.source_ediel_message_id FROM current_values m
    CROSS JOIN LATERAL (SELECT s.source_ediel_message_id FROM public.metering_value_sources s
     WHERE s.company_id=m.company_id AND s.metering_value_id=m.id OFFSET 0) l
  ) sources WHERE source_id IS NOT NULL) INTO source_ids;
 RETURN NEXT;
END
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_billing_source.basis_key_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM 'd41076985c06fada05274a08e6b907b6'
 THEN RAISE EXCEPTION 'unexpected definition of gridex_billing_source.basis_key_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION gridex_billing_source.basis_key_v1(p_company uuid, p_value uuid) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 RETURN (SELECT concat_ws('/',n.company_id,n.id,n.ctid,n.xmin,m.id,m.ctid,m.xmin) FROM public.normalized_metering_values n
  LEFT JOIN public.metering_values m ON m.id=n.source_metering_value_id AND m.company_id=n.company_id
  WHERE n.company_id=p_company AND n.id=p_value);
END;
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_received_sources.supply_basis_key_v1(uuid,uuid)'::regprocedure) IS DISTINCT FROM '5595f50f94b5b2f6e68231f3b073769b'
 THEN RAISE EXCEPTION 'unexpected definition of gridex_received_sources.supply_basis_key_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION gridex_received_sources.supply_basis_key_v1(p_company uuid, p_period uuid) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 RETURN (SELECT concat_ws('/',p.company_id,p.id,p.ctid,p.xmin) FROM public.customer_supply_periods p WHERE p.company_id=p_company AND p.id=p_period);
END;
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_utilts_binding.remember_reading_v1(text,text,jsonb)'::regprocedure) IS DISTINCT FROM 'abe306dafd6fafb447b3c02f08a9540f'
 THEN RAISE EXCEPTION 'unexpected definition of gridex_utilts_binding.remember_reading_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION gridex_utilts_binding.remember_reading_v1(p_reader text, p_key text, p_reading jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 INSERT INTO gridex_utilts_binding.prepared_readings(reader,content_sha256,reading) VALUES(p_reader,sha256(convert_to(p_key,'UTF8')),coalesce(p_reading,'null')) ON CONFLICT DO NOTHING;
END;
$$;

COMMIT;
