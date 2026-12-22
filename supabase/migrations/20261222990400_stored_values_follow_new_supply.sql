-- Mätvärden som lagrats på den tidigare kunden följer den nya leveransen när den täcker deras tid.
-- Hittills rättades bara värden i karantän, så sena värden mellan den gamla leveransens slut och flytten av
-- mätpunkten blev kvar på den tidigare kunden.

-- Fakturerat, krediterat eller med i ett underlag som inte är makulerat: flyttas aldrig.
CREATE OR REPLACE FUNCTION gridex_private.normalized_value_is_invoiced_v1(p_company_id uuid, p_value_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.normalized_metering_values n WHERE n.id = p_value_id AND n.company_id = p_company_id
                  AND (n.billing_status IN ('invoiced', 'credited')
                    OR EXISTS (SELECT 1 FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id = i.billing_underlay_id
                        WHERE u.status <> 'cancelled' AND i.company_id = p_company_id
                          AND (i.source_normalized_metering_value_id = n.id OR i.meter_value_id = n.source_metering_value_id))))
$function$;
REVOKE ALL ON FUNCTION gridex_private.normalized_value_is_invoiced_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION gridex_private.metering_value_is_invoiced_v1(p_company_id uuid, p_value_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.metering_values v WHERE v.id = p_value_id AND v.company_id = p_company_id AND v.billing_status IN ('invoiced', 'credited'))
      OR EXISTS (SELECT 1 FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id = i.billing_underlay_id
                  WHERE i.company_id = p_company_id AND i.meter_value_id = p_value_id AND u.status <> 'cancelled')
      OR EXISTS (SELECT 1 FROM public.normalized_metering_values n WHERE n.company_id = p_company_id AND n.source_metering_value_id = p_value_id
                  AND gridex_private.normalized_value_is_invoiced_v1(p_company_id, n.id))
$function$;
REVOKE ALL ON FUNCTION gridex_private.metering_value_is_invoiced_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Bara mätpunkter som har bytt kund, och bara värden som exakt en leveransperiod täcker.
CREATE OR REPLACE FUNCTION gridex_private.move_stored_values_to_period_v1(p_company_id uuid, p_metering_point_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_moved integer := 0;
  v_count integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.metering_point_handovers h WHERE h.company_id = p_company_id AND h.metering_point_id = p_metering_point_id) THEN
    RETURN 0;
  END IF;
  WITH matched AS (
    SELECT v.id, public.gridex_metering_supply_period_match_v1(v.company_id, v.metering_point_id, v.period_start, v.period_end) AS m
      FROM public.metering_values v
     WHERE v.company_id = p_company_id AND v.metering_point_id = p_metering_point_id AND v.status IS DISTINCT FROM 'quarantined'
       AND v.permission_id IS NULL
       -- Värdets egen leveransperiod gäller inte (längre) för dess tid.
       AND NOT EXISTS (SELECT 1 FROM public.customer_supply_periods sp
              WHERE sp.id = v.supply_period_id AND sp.customer_id = v.customer_id AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
                AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') <= v.period_start
                AND v.period_end <= coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz))
  ), target AS (
    SELECT x.id, (x.m ->> 'customerId')::uuid AS customer_id, (x.m ->> 'supplyPeriodId')::uuid AS period_id,
           gridex_private.metering_point_site_for_customer_v1(p_company_id, p_metering_point_id, (x.m ->> 'customerId')::uuid) AS site_id
      FROM matched x WHERE x.m ->> 'status' = 'matched'
  )
  UPDATE public.metering_values v
     SET customer_id = t.customer_id, supply_period_id = t.period_id,
         site_id = CASE WHEN v.customer_id IS NOT DISTINCT FROM t.customer_id THEN v.site_id ELSE t.site_id END,
         customer_site_id = CASE WHEN v.customer_id IS NOT DISTINCT FROM t.customer_id THEN v.customer_site_id ELSE t.site_id END,
         billing_status = CASE WHEN v.revision_status = 'current' THEN 'pending_match' ELSE v.billing_status END,
         billing_gate_status = CASE WHEN v.revision_status = 'current' THEN 'pending_match' ELSE v.billing_gate_status END,
         billing_gate_reasons = CASE WHEN v.revision_status = 'current' THEN '[]'::jsonb ELSE v.billing_gate_reasons END,
         billing_gate_snapshot = CASE WHEN v.revision_status = 'current' THEN '{}'::jsonb ELSE v.billing_gate_snapshot END,
         updated_at = statement_timestamp()
    FROM target t
   WHERE v.id = t.id AND v.company_id = p_company_id AND NOT gridex_private.metering_value_is_invoiced_v1(p_company_id, v.id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_moved := v_moved + v_count;

  WITH matched AS (
    SELECT v.id, public.gridex_metering_supply_period_match_v1(v.company_id, v.metering_point_id, v.period_start, v.period_end) AS m
      FROM public.normalized_metering_values v
     WHERE v.company_id = p_company_id AND v.metering_point_id = p_metering_point_id AND v.status IS DISTINCT FROM 'quarantined'
       -- Värdets egen leveransperiod gäller inte (längre) för dess tid.
       AND NOT EXISTS (SELECT 1 FROM public.customer_supply_periods sp
              WHERE sp.id = v.supply_period_id AND sp.customer_id = v.customer_id AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
                AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') <= v.period_start
                AND v.period_end <= coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz))
  ), target AS (
    SELECT x.id, (x.m ->> 'customerId')::uuid AS customer_id, (x.m ->> 'supplyPeriodId')::uuid AS period_id,
           gridex_private.metering_point_site_for_customer_v1(p_company_id, p_metering_point_id, (x.m ->> 'customerId')::uuid) AS site_id
      FROM matched x WHERE x.m ->> 'status' = 'matched'
  )
  UPDATE public.normalized_metering_values v
     SET customer_id = t.customer_id, supply_period_id = t.period_id,
         site_id = CASE WHEN v.customer_id IS NOT DISTINCT FROM t.customer_id THEN v.site_id ELSE t.site_id END,
         customer_site_id = CASE WHEN v.customer_id IS NOT DISTINCT FROM t.customer_id THEN v.customer_site_id ELSE t.site_id END,
         billing_status = CASE WHEN v.revision_status = 'current' THEN 'pending_match' ELSE v.billing_status END,
         billing_gate_status = CASE WHEN v.revision_status = 'current' THEN 'pending_match' ELSE v.billing_gate_status END,
         billing_gate_reasons = CASE WHEN v.revision_status = 'current' THEN '[]'::jsonb ELSE v.billing_gate_reasons END,
         billing_gate_snapshot = CASE WHEN v.revision_status = 'current' THEN '{}'::jsonb ELSE v.billing_gate_snapshot END,
         updated_at = statement_timestamp()
    FROM target t
   WHERE v.id = t.id AND v.company_id = p_company_id AND NOT gridex_private.normalized_value_is_invoiced_v1(p_company_id, v.id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_moved := v_moved + v_count;

  -- Fakturerade värden som hör till en annan kunds leverans rättas av personal med kredit eller tilläggsfaktura.
  SELECT count(*) INTO v_count FROM public.normalized_metering_values v
   WHERE v.company_id = p_company_id AND v.metering_point_id = p_metering_point_id AND v.revision_status = 'current' AND v.status IS DISTINCT FROM 'quarantined'
     AND NOT EXISTS (SELECT 1 FROM public.customer_supply_periods sp
            WHERE sp.id = v.supply_period_id AND sp.customer_id = v.customer_id AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
              AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') <= v.period_start
              AND v.period_end <= coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz))
     AND (public.gridex_metering_supply_period_match_v1(v.company_id, v.metering_point_id, v.period_start, v.period_end) ->> 'customerId')::uuid <> v.customer_id;
  IF v_count > 0 AND NOT EXISTS (SELECT 1 FROM public.data_attribution_anomalies a WHERE a.company_id = p_company_id AND a.source_table = 'metering_points'
       AND a.source_row_id = p_metering_point_id AND a.anomaly_kind = 'metering_value_period_customer_mismatch' AND a.resolved_at IS NULL
       AND a.details ->> 'reason' = 'already_invoiced_for_previous_customer' AND a.details ->> 'values' = v_count::text) THEN
    PERFORM public.gridex_record_data_attribution_anomaly_v1(p_company_id, 'metering_value_period_customer_mismatch', 'metering_points', p_metering_point_id,
      jsonb_build_object('reason', 'already_invoiced_for_previous_customer', 'value_table', 'normalized_metering_values', 'values', v_count), 1);
  ELSIF v_count = 0 THEN
    UPDATE public.data_attribution_anomalies a SET resolved_at = statement_timestamp(), resolution_note = 'supply_period_registered'
     WHERE a.company_id = p_company_id AND a.source_table = 'metering_points' AND a.source_row_id = p_metering_point_id
       AND a.anomaly_kind = 'metering_value_period_customer_mismatch' AND a.resolved_at IS NULL;
  END IF;
  RETURN v_moved;
END
$function$;
REVOKE ALL ON FUNCTION gridex_private.move_stored_values_to_period_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_release_metering_quarantine_v1(p_company_id uuid, p_metering_point_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_released integer := 0;
  v_count integer;
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL THEN
    RAISE EXCEPTION 'company_and_metering_point_required' USING ERRCODE = '22004';
  END IF;
  WITH matched AS (
    SELECT v.id, public.gridex_metering_supply_period_match_v1(v.company_id, v.metering_point_id, v.period_start, v.period_end) AS m
      FROM public.normalized_metering_values v
     WHERE v.company_id = p_company_id AND v.metering_point_id = p_metering_point_id AND v.status = 'quarantined'
  )
  UPDATE public.normalized_metering_values v
     SET customer_id = (x.m ->> 'customerId')::uuid,
         supply_period_id = (x.m ->> 'supplyPeriodId')::uuid,
         status = 'stored', billing_status = 'pending_match', billing_gate_status = 'pending_match',
         billing_gate_reasons = coalesce((SELECT jsonb_agg(r) FROM jsonb_array_elements(v.billing_gate_reasons) r
                                           WHERE r <> to_jsonb('supply_period_quarantine'::text)), '[]'::jsonb),
         updated_at = statement_timestamp()
    FROM matched x
   WHERE v.id = x.id AND v.company_id = p_company_id AND x.m ->> 'status' = 'matched';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_released := v_released + v_count;

  WITH matched AS (
    SELECT v.id, public.gridex_metering_supply_period_match_v1(v.company_id, v.metering_point_id, v.period_start, v.period_end) AS m
      FROM public.metering_values v
     WHERE v.company_id = p_company_id AND v.metering_point_id = p_metering_point_id AND v.status = 'quarantined'
       AND v.permission_id IS NULL
  )
  UPDATE public.metering_values v
     SET customer_id = (x.m ->> 'customerId')::uuid,
         supply_period_id = (x.m ->> 'supplyPeriodId')::uuid,
         status = NULL, billing_status = 'pending_match', billing_gate_status = 'pending_match',
         billing_gate_reasons = coalesce((SELECT jsonb_agg(r) FROM jsonb_array_elements(v.billing_gate_reasons) r
                                           WHERE r <> to_jsonb('supply_period_quarantine'::text)), '[]'::jsonb),
         updated_at = statement_timestamp()
    FROM matched x
   WHERE v.id = x.id AND v.company_id = p_company_id AND x.m ->> 'status' = 'matched';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_released := v_released + v_count;

  IF NOT EXISTS (SELECT 1 FROM public.normalized_metering_values
                  WHERE company_id = p_company_id AND metering_point_id = p_metering_point_id AND status = 'quarantined')
     AND NOT EXISTS (SELECT 1 FROM public.metering_values
                      WHERE company_id = p_company_id AND metering_point_id = p_metering_point_id AND status = 'quarantined') THEN
    UPDATE public.data_attribution_anomalies
       SET resolved_at = statement_timestamp(), resolution_note = 'supply_period_registered'
     WHERE company_id = p_company_id AND source_table = 'metering_points' AND source_row_id = p_metering_point_id
       AND anomaly_kind IN ('metering_value_period_missing', 'metering_value_period_ambiguous')
       AND resolved_at IS NULL
       AND (details ->> 'mode') = 'aktiv';
  END IF;
  v_released := v_released + gridex_private.move_stored_values_to_period_v1(p_company_id, p_metering_point_id);
  RETURN v_released;
END
$function$;
