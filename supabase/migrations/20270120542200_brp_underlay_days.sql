-- r4456: 14.2, F10, T18, G2-BRP-ANSVAR
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Intern avstämning av ett befintligt underlag för uttag. Returnera NULL vid
-- oklar avgränsning eller ofullständig mätserie. Saknat registerstöd för ett
-- enskilt dygn ger NULL på det dygnets ansvar, aldrig ett antaget byte.
CREATE FUNCTION gridex_brp_changes.reconcile_underlay_v1(p_company_id uuid, p_underlay_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog AS $$
 WITH scope AS MATERIALIZED (
   SELECT u.id, u.company_id, u.customer_id, u.contract_id, u.metering_point_id, u.supply_period_id,
     p.market_start_at, p.market_end_at, u.total_kwh, u.source_meter_value_count, m.grid_area_code AS area, m.grid_owner_ediel_id AS network,
     gridex_invoice_file_archive.correction_period_v1(
       u.billing_period_start, u.billing_period_end, u.payload) AS bounds
   FROM public.billing_underlays u
   JOIN public.customer_supply_periods p ON p.company_id=u.company_id AND p.id=u.supply_period_id
     AND p.customer_id=u.customer_id AND p.metering_point_id=u.metering_point_id
     AND coalesce(p.customer_contract_id,p.contract_id)=u.contract_id
     AND p.status IN ('active','confirmed_by_grid_owner','ending','ended')
     AND (p.status NOT IN ('ending','ended') OR p.market_end_at IS NOT NULL)
   JOIN public.metering_points m ON m.company_id=u.company_id AND m.id=u.metering_point_id
     AND coalesce(m.product_direction,m.measurement_type)='consumption' AND NOT m.is_test_data
   WHERE u.company_id=p_company_id AND u.id=p_underlay_id
     AND u.energy_direction='consumption' AND u.settlement_type='invoice'
     AND u.source_system='normalized_metering_values' AND u.status IN ('validated','exported')
     AND u.readiness_status='ready' AND u.missing_values_count=0
 ), intervals AS MATERIALIZED (
   SELECT i.period_start, i.period_end, i.quantity_kwh,
     (i.period_start AT TIME ZONE 'Etc/GMT-1')::date AS market_day,
     lag(i.period_end) OVER (ORDER BY i.period_start, i.id) AS previous_end,
     (v.id IS NOT NULL AND i.customer_id=s.customer_id AND i.contract_id=s.contract_id
      AND i.metering_point_id=s.metering_point_id AND i.source_table='normalized_metering_values'
      AND i.energy_direction='consumption' AND i.settlement_type='invoice' AND i.unit='kWh'
      AND i.quantity=i.quantity_kwh AND i.quantity_kwh>=0 AND i.quantity_kwh<'Infinity'::numeric
      AND i.grid_area=s.area AND i.period_start<i.period_end
      AND (i.period_start AT TIME ZONE 'Etc/GMT-1')::date =
          ((i.period_end-interval '1 microsecond') AT TIME ZONE 'Etc/GMT-1')::date) IS TRUE AS matches
   FROM scope s
   JOIN public.billing_underlay_items i ON i.company_id=s.company_id AND i.billing_underlay_id=s.id
   LEFT JOIN public.normalized_metering_values v ON v.company_id=s.company_id
     AND v.id=i.source_normalized_metering_value_id AND v.customer_id=s.customer_id
     AND v.metering_point_id=s.metering_point_id AND v.supply_period_id=s.supply_period_id
     AND v.period_start=i.period_start AND v.period_end=i.period_end
     AND v.quantity_kwh=i.quantity_kwh AND v.unit='kWh' AND v.direction='consumption' AND v.grid_area=s.area
 ), checked AS (
   SELECT * FROM scope s
   WHERE s.market_start_at<=lower(s.bounds)
     AND (s.market_end_at IS NULL OR upper(s.bounds)<=s.market_end_at)
     AND (
       SELECT bool_and(matches AND (previous_end IS NULL OR previous_end=period_start))
         AND min(period_start)=lower(s.bounds) AND max(period_end)=upper(s.bounds)
         AND count(*)=s.source_meter_value_count AND sum(quantity_kwh)=s.total_kwh
       FROM intervals
     )
 ), days AS (
   -- Behåll även ofullständiga marknadsdygn vid fakturans båda gränser.
   SELECT market_day, market_day::timestamp AT TIME ZONE 'Etc/GMT-1' AS starts_at,
     trim_scale(sum(quantity_kwh))::text AS kwh
   FROM intervals GROUP BY market_day
 ), daily AS (
   SELECT d.market_day, d.kwh, s.total_kwh,
     CASE WHEN g.id IS NOT NULL AND g.dso_ediel_id=s.network
       AND (g.valid_to IS NULL OR g.valid_to>=d.starts_at+interval '24 hours')
       AND g.id=(gridex_brp_changes.registered_ground_v1(s.company_id,'production',s.area,'consumption',
         d.starts_at+interval '24 hours'-interval '1 microsecond')).id
       AND gridex_production_settings.delivery_registry_basis_v1(s.company_id,'production',
         s.network,s.area,g.brp_ediel_id,d.starts_at,g.id) IS NOT NULL
       THEN g.id END AS ground_id, g.brp_ediel_id, z.notice
   FROM checked s CROSS JOIN days d
   LEFT JOIN LATERAL gridex_brp_changes.registered_ground_v1(
     s.company_id,'production',s.area,'consumption',d.starts_at) g ON true
   -- En anmälan eller ett tekniskt kvitto kan aldrig ersätta registret.
   LEFT JOIN LATERAL (
     SELECT jsonb_build_object('eventId',v.event_id,'brpEdielId',v.brp_ediel_id,
       'aperakConfirmed',c.event_id IS NOT NULL,
       'sourceRevoked',EXISTS (SELECT FROM gridex_brp_changes.revocations r
         WHERE r.target_kind='event' AND r.target_id=v.event_id)) AS notice
     FROM gridex_brp_changes.period_versions v
     LEFT JOIN gridex_brp_changes.confirmations c ON c.company_id=v.company_id
       AND c.environment=v.environment AND c.event_id=v.event_id
     WHERE v.company_id=s.company_id AND v.environment='production' AND v.supply_period_id=s.supply_period_id
       AND v.effective_at<=d.starts_at
     ORDER BY v.effective_at DESC LIMIT 1
   ) z ON true
 )
 SELECT jsonb_build_object('marketActivationProven',false,'totalKwh',total_kwh::text,
   'days',jsonb_agg(jsonb_build_object('day',market_day,'kwh',kwh,
     'registryGroundId',ground_id,'registeredBrpEdielId',CASE WHEN ground_id IS NOT NULL THEN brp_ediel_id END,
     'z09',notice) ORDER BY market_day))
 FROM daily GROUP BY total_kwh
$$;

REVOKE ALL ON FUNCTION gridex_brp_changes.reconcile_underlay_v1(uuid,uuid)
 FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
