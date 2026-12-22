-- R44.3 rad 40, 41, 43, 44 och 45 (M01, M02, M04, M05, M06): två rättningar i den dagliga
-- mätvärdeskontrollen.
--
-- 1. received_at var kontrollens körtid (p_now). Nu är det mottagningstiden för de värden
--    som gjorde dygnet komplett: Ediel-meddelandets message_received_at, annars tiden då
--    värdet registrerades i systemet. received_basis anger vilken av dem det är. Rader som
--    stängdes före den här migreringen har received_basis NULL: deras received_at är en
--    körtid och kan inte räknas om säkert.
-- 2. Bevakningen stängdes så snart dygnet hade full täckning, även med preliminära värden.
--    Nu krävs slutvärde. Ett fullt dygn med preliminära värden får status 'preliminar' och
--    blir 'forsenad' efter slutdagen. Dygn som redan vid första kontrollen är fulla men
--    preliminära får också en bevakning.
--
-- Källa för slutvärde: UTILTS 25.A fält 520 (V44-F520-PRIMA, -21, -46, -56, -ANNAN).
-- Individuell E66-energi är fastställd utan kod eller med 56 (fastställt beräknat värde).
-- 21 är temporär, 46 saknat värde, 113 och 125 hör inte till individuell E66. Ett 21-värde
-- övergår aldrig av sig självt till slutvärde när tiden går. För andra källor än Ediel
-- gäller samma tolkning som lib/metering/normalizedQuality.ts.
--
-- Mottagning, rapportering och ersättning hålls isär (M05): preliminary_received_at är när
-- dygnet först blev fullt, received_at när slutvärdena var mottagna och
-- final_recorded_at när slutvärdena registrerades i systemet. När värdet blev
-- tillgängligt hos nätföretaget (M04) framgår inte av meddelandet och fylls inte i.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.metering_series_watch
  ADD COLUMN preliminary_received_at timestamptz,
  ADD COLUMN received_basis text,
  ADD COLUMN received_message_id uuid,
  ADD COLUMN final_recorded_at timestamptz;
ALTER TABLE public.metering_series_watch
  ADD CONSTRAINT metering_series_watch_received_basis_check
  CHECK (received_basis IN ('ediel_message', 'value_registered'));
ALTER TABLE public.metering_series_watch DROP CONSTRAINT metering_series_watch_status_check;
ALTER TABLE public.metering_series_watch
  ADD CONSTRAINT metering_series_watch_status_check
  CHECK (status IN ('saknas', 'efterlys', 'preliminar', 'forsenad', 'mottagen'));

CREATE FUNCTION public.gridex_metering_value_is_final_v1(p_source_type text, p_quality text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_source_type = 'ediel_utilts'
    THEN coalesce(btrim(p_quality), '') IN ('', '56')
    ELSE lower(coalesce(btrim(p_quality), '')) NOT IN ('temporary', 'temp', 'preliminary') END
$$;

-- Den riktning som dygnets serie ska ha. Utbruten ur gridex_metering_day_coverage_seconds_v1
-- utan ändring; tomt svar betyder att avtalsriktningen inte är utredd.
CREATE FUNCTION public.gridex_metering_day_direction_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone)
    RETURNS TABLE(direction text, supply_id uuid)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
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
     AND (ct.ends_at IS NULL OR (ct.ends_at + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' >= p_to)
$$;

-- Dygnets värden med mottagningstid och slutvärdesmarkering. Ersatta revisioner ingår så
-- att den första tidpunkten med full täckning kan fastställas i efterhand.
CREATE FUNCTION public.gridex_metering_day_values_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone)
    RETURNS TABLE(span tstzrange, is_current boolean, is_final boolean, received_at timestamp with time zone, message_id uuid, recorded_at timestamp with time zone)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT tstzrange(greatest(v.period_start, p_from), least(v.period_end, p_to), '[)'),
         v.revision_status = 'current',
         public.gridex_metering_value_is_final_v1(v.source_type, v.quality_status),
         coalesce(m.message_received_at, v.created_at),
         CASE WHEN m.message_received_at IS NOT NULL THEN m.id END,
         v.created_at
    FROM public.normalized_metering_values v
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
     AND v.period_start < p_to AND v.period_end > p_from
$$;

-- Täckta sekunder nu, för alla värden och för slutvärden. NULL skiljer outredd
-- avtalsriktning från en styrkt men saknad serie.
CREATE FUNCTION public.gridex_metering_day_state_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone)
    RETURNS TABLE(coverage_seconds numeric, final_seconds numeric)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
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
    FROM ranges CROSS JOIN expected
$$;

CREATE OR REPLACE FUNCTION public.gridex_metering_day_coverage_seconds_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone) RETURNS numeric
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT s.coverage_seconds
    FROM public.gridex_metering_day_state_v1(p_company_id, p_metering_point_id, p_customer_id, p_from, p_to) s
$$;

-- Första tidpunkten då mottagna värden täckte hela dygnet (p_final_only: bara slutvärden).
-- basis är 'ediel_message' när ett Ediel-meddelandes mottagningstid avgjorde tidpunkten.
CREATE FUNCTION public.gridex_metering_day_reception_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_final_only boolean)
    RETURNS TABLE(received_at timestamp with time zone, basis text, message_id uuid, recorded_at timestamp with time zone)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  WITH day_values AS MATERIALIZED (
    SELECT * FROM public.gridex_metering_day_values_v1(p_company_id, p_metering_point_id, p_customer_id, p_from, p_to) v
     WHERE v.is_final OR NOT p_final_only
  ), complete AS (
    SELECT arrival.at
      FROM (SELECT DISTINCT v.received_at AS at FROM day_values v) arrival
     WHERE (SELECT coalesce(sum(extract(epoch FROM upper(r) - lower(r))), 0)
              FROM unnest((SELECT range_agg(v.span) FROM day_values v WHERE v.received_at <= arrival.at)) AS r)
           >= extract(epoch FROM p_to - p_from)
     ORDER BY arrival.at LIMIT 1
  )
  SELECT complete.at,
         CASE WHEN decisive.message_id IS NULL THEN 'value_registered' ELSE 'ediel_message' END,
         decisive.message_id,
         (SELECT max(v.recorded_at) FROM day_values v WHERE v.received_at <= complete.at)
    FROM complete CROSS JOIN LATERAL (
      SELECT v.message_id FROM day_values v WHERE v.received_at = complete.at
       ORDER BY v.message_id NULLS LAST LIMIT 1
    ) decisive
$$;

CREATE OR REPLACE FUNCTION public.gridex_metering_daily_control_v1(p_company_id uuid, p_measurement_day date, p_final_due_date date DEFAULT NULL::date, p_now timestamp with time zone DEFAULT statement_timestamp()) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  v_created integer;
  v_received integer;
  v_requested integer;
  v_overdue integer;
  v_preliminary integer;
  v_today date := (p_now AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF p_company_id IS NULL OR p_measurement_day IS NULL THEN
    RAISE EXCEPTION 'company_and_measurement_day_required' USING ERRCODE = '22004';
  END IF;
  v_from := p_measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00';
  v_to := (p_measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00';

  -- 1. Nya dygn utan fullständiga slutvärden för leveransperioder som täcker hela mätdygnet.
  INSERT INTO public.metering_series_watch (company_id, metering_point_id, supply_period_id, measurement_day,
    preliminary_due_at, final_due_date, first_detected_at, last_checked_at)
  SELECT sp.company_id, sp.metering_point_id, sp.id, p_measurement_day,
         ((p_measurement_day + 1)::timestamp + interval '9 hours') AT TIME ZONE 'Europe/Stockholm',
         coalesce(p_final_due_date, p_measurement_day + 12), p_now, p_now
    FROM public.customer_supply_periods sp
   WHERE sp.company_id = p_company_id
     AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
     AND public.gridex_metering_supply_period_match_v1(sp.company_id, sp.metering_point_id, v_from, v_to) ->> 'supplyPeriodId' = sp.id::text
     AND NOT EXISTS (
       SELECT 1 FROM public.customer_supply_periods other
        WHERE other.company_id = sp.company_id AND other.metering_point_id = sp.metering_point_id
          AND other.id <> sp.id AND other.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
          AND coalesce(other.market_start_at,
                coalesce(other.actual_start_date, other.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') < v_to
          AND coalesce(other.market_end_at,
                (coalesce(other.actual_end_date, other.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
                'infinity'::timestamptz) > v_from
     )
     AND coalesce((SELECT s.final_seconds FROM public.gridex_metering_day_state_v1(
           sp.company_id, sp.metering_point_id, sp.customer_id, v_from, v_to) s), 0)
         < extract(epoch FROM v_to - v_from)
  ON CONFLICT (company_id, metering_point_id, measurement_day) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  -- Bind alla övergångar till den ursprungliga leveransen för bevakningens
  -- eget mätdygn. Vid rättelse, överlapp eller bortfall lämnas raden orörd.
  WITH eligible AS MATERIALIZED (
    SELECT w.id, w.status AS prior_status, w.preliminary_due_at, w.final_due_date,
           w.company_id, w.metering_point_id, sp.customer_id, bounds.day_start, bounds.day_end
      FROM public.metering_series_watch w
      JOIN public.customer_supply_periods sp
        ON sp.id = w.supply_period_id AND sp.company_id = w.company_id
       AND sp.metering_point_id = w.metering_point_id
      CROSS JOIN LATERAL (
        SELECT w.measurement_day::timestamp AT TIME ZONE INTERVAL '+01:00' AS day_start,
               (w.measurement_day + 1)::timestamp AT TIME ZONE INTERVAL '+01:00' AS day_end
      ) bounds
     WHERE w.company_id = p_company_id AND w.status <> 'mottagen'
       AND public.gridex_metering_supply_period_match_v1(
             w.company_id, w.metering_point_id, bounds.day_start, bounds.day_end
           ) ->> 'supplyPeriodId' = w.supply_period_id::text
       AND NOT EXISTS (
         SELECT 1 FROM public.customer_supply_periods other
          WHERE other.company_id = sp.company_id AND other.metering_point_id = sp.metering_point_id
            AND other.id <> sp.id AND other.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
            AND coalesce(other.market_start_at,
                  coalesce(other.actual_start_date, other.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') < bounds.day_end
            AND coalesce(other.market_end_at,
                  (coalesce(other.actual_end_date, other.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm',
                  'infinity'::timestamptz) > bounds.day_start
       )
     ORDER BY w.id
     FOR UPDATE OF w
  ), observed AS MATERIALIZED (
    SELECT e.*, s.coverage_seconds, s.final_seconds, extract(epoch FROM e.day_end - e.day_start) AS day_seconds
    FROM eligible e CROSS JOIN LATERAL public.gridex_metering_day_state_v1(
      e.company_id, e.metering_point_id, e.customer_id, e.day_start, e.day_end
    ) s
  ), decisions AS MATERIALIZED (
    SELECT e.*,
           CASE
             WHEN e.coverage_seconds IS NULL THEN e.prior_status
             WHEN e.final_seconds >= e.day_seconds THEN 'mottagen'
             WHEN v_today > e.final_due_date THEN 'forsenad'
             WHEN e.prior_status <> 'forsenad' AND e.coverage_seconds >= e.day_seconds THEN 'preliminar'
             -- Preliminära värden som har dragits tillbaka gör dygnet ofullständigt igen.
             WHEN e.prior_status IN ('saknas', 'preliminar')
               THEN CASE WHEN p_now >= e.preliminary_due_at THEN 'efterlys' ELSE 'saknas' END
             ELSE e.prior_status
           END AS next_status
      FROM observed e
  ), changed AS (
    UPDATE public.metering_series_watch w
       SET status = d.next_status,
           last_checked_at = greatest(w.last_checked_at, p_now),
           preliminary_received_at = CASE WHEN d.coverage_seconds >= d.day_seconds
             THEN coalesce(w.preliminary_received_at, (SELECT r.received_at FROM public.gridex_metering_day_reception_v1(
               d.company_id, d.metering_point_id, d.customer_id, d.day_start, d.day_end, false) r))
             ELSE w.preliminary_received_at END,
           received_at = final.received_at,
           received_basis = final.basis,
           received_message_id = final.message_id,
           final_recorded_at = final.recorded_at,
           request_due_since = CASE WHEN d.next_status IN ('efterlys', 'forsenad')
                                     THEN coalesce(w.request_due_since, w.preliminary_due_at)
                                     ELSE w.request_due_since END
      FROM decisions d
      LEFT JOIN LATERAL public.gridex_metering_day_reception_v1(
        d.company_id, d.metering_point_id, d.customer_id, d.day_start, d.day_end, true) final
        ON d.next_status = 'mottagen'
     WHERE w.company_id = p_company_id AND w.id = d.id AND w.status = d.prior_status
       AND (w.status <> d.next_status OR w.last_checked_at < p_now)
    RETURNING d.prior_status, w.status
  )
  SELECT count(*) FILTER (WHERE status = 'mottagen'),
         count(*) FILTER (WHERE status = 'forsenad'),
         count(*) FILTER (WHERE status = 'efterlys'),
         count(*) FILTER (WHERE status = 'preliminar')
    INTO v_received, v_overdue, v_requested, v_preliminary
    FROM changed WHERE prior_status <> status;

  RETURN jsonb_build_object(
    'companyId', p_company_id, 'measurementDay', p_measurement_day,
    'created', v_created, 'received', v_received, 'requested', v_requested, 'overdue', v_overdue,
    'preliminary', v_preliminary,
    'open', (SELECT count(*) FROM public.metering_series_watch WHERE company_id = p_company_id AND status <> 'mottagen'),
    'quarantinedValues', (SELECT count(*) FROM public.normalized_metering_values
                           WHERE company_id = p_company_id AND status = 'quarantined'),
    'openAttributionAnomalies', (SELECT count(*) FROM public.data_attribution_anomalies
                                  WHERE company_id = p_company_id AND resolved_at IS NULL));
END
$$;

REVOKE ALL ON FUNCTION public.gridex_metering_value_is_final_v1(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_metering_day_direction_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_metering_day_values_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_metering_day_state_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_metering_day_reception_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_value_is_final_v1(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_day_direction_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_day_values_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_day_state_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_day_reception_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, boolean) TO service_role;
