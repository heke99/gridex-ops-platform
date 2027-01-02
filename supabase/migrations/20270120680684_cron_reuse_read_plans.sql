-- Scheduled monthly and daily controls call these stable readers for each
-- point and each finding. Keep the same SELECT, privileges and search_path.
-- PL/pgSQL can cache the statement plan across calls on one connection.
-- No data is cached and no table or view is bypassed.
BEGIN;

CREATE OR REPLACE FUNCTION gridex_quality.operational_customer_source_v1(p_company uuid, p_entity_type text, p_entity_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    SET plan_cache_mode TO 'force_generic_plan'
    AS $$
BEGIN
  RETURN (
 select not exists(
  select 1 from public.customers c where p_entity_type='customer'
   and c.company_id=p_company and c.id=p_entity_id and c.source='ediel_portal_test'
  union all
  select 1 from public.metering_points p join public.customers c
   on c.id=p.customer_id and c.company_id=p.company_id
   where p_entity_type='metering_point' and p.company_id=p_company and p.id=p_entity_id and c.source='ediel_portal_test'
  union all
  select 1 from public.metering_values v join public.metering_points p
   on p.id=v.metering_point_id and p.company_id=v.company_id
   join public.customers c on c.id=p.customer_id and c.company_id=p.company_id
   where p_entity_type='metering_value' and v.company_id=p_company and v.id=p_entity_id and c.source='ediel_portal_test'
 )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_data_quality_source_exists_v1(p_company uuid, p_entity_type text, p_entity_id uuid, p_requires_active boolean DEFAULT false) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    SET plan_cache_mode TO 'force_generic_plan'
    AS $$
BEGIN
  RETURN (
 select case p_entity_type
  when 'metering_point' then exists(select 1 from public.metering_points p
   where p.company_id=p_company and p.id=p_entity_id and (not p_requires_active or (
    public.gridex_data_quality_active_status_v1(p.status)
    and gridex_quality.operational_customer_source_v1(p_company,p_entity_type,p_entity_id))))
  when 'customer' then exists(select 1 from public.customers p where p.company_id=p_company and p.id=p_entity_id
   and (not p_requires_active or (public.gridex_data_quality_active_status_v1(p.status)
    and gridex_quality.operational_customer_source_v1(p_company,p_entity_type,p_entity_id))))
  when 'metering_value' then exists(select 1 from public.metering_values p where p.company_id=p_company and p.id=p_entity_id)
  when 'ediel_message' then exists(select 1 from public.ediel_messages p where p.company_id=p_company and p.id=p_entity_id)
  when 'grid_owner_data_request' then exists(select 1 from public.grid_owner_data_requests p where p.company_id=p_company and p.id=p_entity_id)
  else null end
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_metering_day_direction_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone) RETURNS TABLE(direction text, supply_id uuid)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  WITH point AS MATERIALIZED (
    SELECT coalesce(mp.product_direction, mp.measurement_type) AS direction
      FROM public.metering_points mp
     WHERE mp.company_id = p_company_id AND mp.id = p_metering_point_id
  )
  SELECT point.direction, NULL::uuid FROM point WHERE point.direction <> 'mixed'
  UNION ALL
  SELECT ct.energy_direction, sp.id
    FROM point
    JOIN public.customer_supply_periods sp
      ON point.direction = 'mixed' AND sp.company_id = p_company_id
     AND sp.metering_point_id = p_metering_point_id AND sp.customer_id = p_customer_id
     AND sp.id = (public.gridex_metering_supply_period_match_v1(
       p_company_id, p_metering_point_id, p_from, p_to) ->> 'supplyPeriodId')::uuid
    JOIN public.customer_contracts ct
      ON ct.company_id = sp.company_id AND ct.customer_id = sp.customer_id
     AND ct.metering_point_id = sp.metering_point_id
     AND ct.id = coalesce(sp.contract_id, sp.customer_contract_id)
     AND (sp.customer_contract_id IS NULL OR sp.customer_contract_id = ct.id)
   WHERE (ct.status IN ('signed', 'active')
          OR (ct.status IN ('terminated', 'expired') AND isfinite(ct.ends_at)))
     AND ct.energy_direction IN ('consumption', 'production')
     AND coalesce(ct.actual_start_date, ct.actual_start_at, ct.confirmed_start_date,
           ct.confirmed_start_at, ct.grid_owner_confirmed_start_at, ct.ediel_confirmed_start_at,
           sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm' <= p_from
     AND (ct.ends_at IS NULL OR (ct.ends_at + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' >= p_to);
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_metering_day_values_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone) RETURNS TABLE(span tstzrange, is_current boolean, is_final boolean, received_at timestamp with time zone, message_id uuid, recorded_at timestamp with time zone)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  SELECT tstzrange(greatest(v.period_start, p_from), least(v.period_end, p_to), '[)'),
         v.revision_status = 'current',
         public.gridex_metering_value_is_final_v1(v.source_type, v.quality_status),
         coalesce(m.message_received_at, v.created_at),
         CASE WHEN m.message_received_at IS NOT NULL THEN m.id END,
         v.created_at
    FROM public.normalized_metering_values_readable_v1 v
    JOIN public.gridex_metering_day_direction_v1(p_company_id, p_metering_point_id, p_customer_id, p_from, p_to) e
      ON e.direction = v.direction
     AND (e.supply_id IS NULL OR v.supply_period_id IS NULL OR v.supply_period_id = e.supply_id)
    LEFT JOIN public.ediel_messages m
      ON m.id = v.source_message_id AND m.company_id = v.company_id
   WHERE v.company_id = p_company_id
     AND v.metering_point_id = p_metering_point_id
     AND v.customer_id IS NOT DISTINCT FROM p_customer_id
     AND v.status IS DISTINCT FROM 'quarantined'
     AND v.revision_status <> 'void'
     AND (v.direction <> 'production' OR v.source_type <> 'ediel_utilts' OR (
       v.period_end - v.period_start = interval '15 minutes'
       AND mod(extract(epoch FROM v.period_start), 900) = 0
       AND v.quantity_kwh >= 0 AND v.quantity_kwh < 'Infinity'::numeric
       AND btrim(v.quality_status) IS DISTINCT FROM '46'
     ))
     AND v.period_start < p_to AND v.period_end > p_from;
END;
$$;

CREATE OR REPLACE FUNCTION public.gridex_metering_day_state_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone) RETURNS TABLE(coverage_seconds numeric, final_seconds numeric)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  WITH ranges AS (
    SELECT range_agg(span) AS every_value, range_agg(span) FILTER (WHERE is_final) AS final_value
      FROM public.gridex_metering_day_values_v1(p_company_id, p_metering_point_id, p_customer_id, p_from, p_to)
     WHERE is_current
  ), expected AS (
    SELECT EXISTS (SELECT 1 FROM public.gridex_metering_day_direction_v1(
      p_company_id, p_metering_point_id, p_customer_id, p_from, p_to)) AS known
  )
  SELECT CASE WHEN expected.known THEN coalesce((
           SELECT sum(extract(epoch FROM upper(r) - lower(r))) FROM unnest(ranges.every_value) AS r), 0) END,
         CASE WHEN expected.known THEN coalesce((
           SELECT sum(extract(epoch FROM upper(r) - lower(r))) FROM unnest(ranges.final_value) AS r), 0) END
    FROM ranges CROSS JOIN expected;
END;
$$;

COMMIT;
