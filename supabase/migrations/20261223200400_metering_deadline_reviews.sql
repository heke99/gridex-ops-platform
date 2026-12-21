-- R44.3 rad 40–46, 48–52, 47 och 231: underlag ur databasen till reviewMetering
-- (lib/ediel/operations/meteringDeadlines.ts). Funktionerna nedan läser bara; utfallet sparas
-- i ediel_rule_reviews (20261223200100) av lib/metering/meteringDeadlineReviews.ts.
--
-- Ingen regel eller frist avgörs här. Det som databasen inte vet lämnas tomt:
--   * när värdet blev tillgängligt hos nätföretaget (M04)
--   * felavhjälpande platsbesök och huvudsäkring (M05/M06)
--   * seriens rapportkalender (M07) och tiden för den preliminära beräkningen (M13)
-- En handläggare registrerar uppgiften från nätföretaget med referens. p_company_id och
-- objektets id används då för att pröva om just det objektet.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE INDEX meter_reading_series_shares_idx ON public.meter_reading_series (created_at) WHERE message_code IN ('S03', 'E31');

-- Leveransperiodens miljö är miljön för meddelandet som startade leveransen.
CREATE FUNCTION public.gridex_metering_period_scope_v1(p_company_id uuid, p_period_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('companyId', sp.company_id, 'supplyPeriodId', sp.id, 'customerId', sp.customer_id,
    'siteId', coalesce(p.customer_site_id, p.site_id), 'meteringPointId', p.id,
    'pointReference', coalesce(p.metering_point_id, p.meter_point_id, p.ediel_reference),
    'direction', coalesce(p.product_direction, p.measurement_type), 'gridAreaId', p.grid_area_code,
    'gridOwnerEdielId', coalesce(p.grid_owner_ediel_id, g.ediel_id),
    'environment', coalesce(m.environment, CASE WHEN p.is_test_data THEN 'test' ELSE 'production' END),
    'startsAt', coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE INTERVAL '+01:00'),
    'endsAt', coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE INTERVAL '+01:00'),
    'startKind', CASE
      WHEN sp.source_process IN ('assigned_supply', 'production_receipt_obligation') THEN 'commenced'
      -- Z03L är ett leverantörsbyte (övertagande) och Z03LK en inflyttning (påbörjande).
      WHEN s.z03_variant = 'L' THEN 'takeover' WHEN s.z03_variant = 'LK' THEN 'commenced' END,
    'class', (SELECT r.outcome FROM public.ediel_rule_reviews r WHERE r.company_id = sp.company_id
      AND r.rule_id = 'M02' AND r.subject_type = 'supply_settlement_class' AND r.subject_key = sp.id::text))
    FROM public.customer_supply_periods sp
    JOIN public.metering_points p ON p.company_id = sp.company_id AND p.id = sp.metering_point_id
    LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id
    LEFT JOIN public.ediel_messages m ON m.company_id = sp.company_id AND m.id = sp.source_message_id
    LEFT JOIN public.supplier_switch_requests s ON s.company_id = sp.company_id AND s.id = sp.source_switch_request_id
   WHERE sp.company_id = p_company_id AND sp.id = p_period_id
$$;

-- Leveransperioder vars mät- och avräkningsmetod ska fastställas ur daterat källunderlag.
CREATE FUNCTION public.gridex_metering_class_candidates_v1(p_now timestamp with time zone, p_limit integer) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT public.gridex_metering_period_scope_v1(sp.company_id, sp.id)
    FROM public.customer_supply_periods sp
    LEFT JOIN public.ediel_rule_reviews r ON r.company_id = sp.company_id AND r.rule_id = 'M02'
      AND r.subject_type = 'supply_settlement_class' AND r.subject_key = sp.id::text
   WHERE sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
     AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamptz) < p_now + interval '31 days'
     AND coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamptz, 'infinity'::timestamptz) > p_now - interval '93 days'
     AND (r.id IS NULL OR r.last_reviewed_at < p_now - interval '1 day')
   ORDER BY r.last_reviewed_at NULLS FIRST, sp.id
   LIMIT least(greatest(coalesce(p_limit, 20), 1), 200)
$$;

-- M01/M02: dygn som inte var kompletta kl. 09.00 nästa dag. M05/M06: dygn utan slutvärde
-- efter den gemensamma tolvdagarsgränsen.
CREATE FUNCTION public.gridex_metering_day_candidates_v1(p_now timestamp with time zone, p_limit integer, p_company_id uuid DEFAULT NULL, p_watch_id uuid DEFAULT NULL) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('scope', public.gridex_metering_period_scope_v1(w.company_id, w.supply_period_id), 'watchId', w.id,
           'day', w.measurement_day, 'status', w.status, 'firstReceivedAt', w.preliminary_received_at, 'finalReceivedAt', w.received_at,
           'receivedMessageId', w.received_message_id,
           'reviews', coalesce((SELECT jsonb_object_agg(r.rule_id, jsonb_build_object('id', r.id, 'final', r.outcome -> 'final', 'documentation', r.documentation))
             FROM public.ediel_rule_reviews r WHERE r.company_id = w.company_id AND r.subject_type = 'metering_series_watch' AND r.subject_key = w.id::text), '{}'::jsonb))
    FROM public.metering_series_watch w
    JOIN public.ediel_rule_reviews c ON c.company_id = w.company_id AND c.rule_id = 'M02'
      AND c.subject_type = 'supply_settlement_class' AND c.subject_key = w.supply_period_id::text
      AND c.outcome ->> 'kind' IN ('production', 'daily_withdrawal_quarter')
    LEFT JOIN LATERAL (
      SELECT max(r.last_reviewed_at) AS reviewed_at,
             bool_or(r.rule_id IN ('M01', 'M02') AND (r.outcome -> 'final' = 'true'::jsonb OR r.status = 'resolved')) AS first_done,
             bool_or(r.rule_id = 'M05' AND (r.outcome -> 'final' = 'true'::jsonb OR r.status = 'resolved')) AS final_done,
             bool_or(r.rule_id = 'M05') AS final_known
        FROM public.ediel_rule_reviews r
       WHERE r.company_id = w.company_id AND r.subject_type = 'metering_series_watch' AND r.subject_key = w.id::text
    ) done ON true
   WHERE w.supply_period_id IS NOT NULL AND w.preliminary_due_at <= p_now AND w.measurement_day >= DATE '2025-06-01'
     AND (p_company_id IS NULL OR w.company_id = p_company_id) AND (p_watch_id IS NULL OR w.id = p_watch_id)
     AND (p_watch_id IS NOT NULL
       OR (done.first_done IS NOT TRUE AND coalesce(w.preliminary_received_at, w.received_at, 'infinity'::timestamptz) > w.preliminary_due_at)
       OR (done.final_done IS NOT TRUE AND (w.status = 'forsenad' OR done.final_known)))
   ORDER BY done.reviewed_at NULLS FIRST, w.measurement_day, w.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- M03: avslutade leveransmånader för månadsavräknade uttag, med när slutvärden för hela
-- månaden var mottagna.
CREATE FUNCTION public.gridex_metering_month_candidates_v1(p_now timestamp with time zone, p_limit integer, p_company_id uuid DEFAULT NULL, p_subject text DEFAULT NULL) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  WITH month AS (
    SELECT (date_trunc('month', (p_now AT TIME ZONE INTERVAL '+01:00')) - make_interval(months => n))::date AS first_day
      FROM generate_series(1, 3) n
  ), bounds AS (
    SELECT first_day, first_day::timestamp AT TIME ZONE INTERVAL '+01:00' AS starts,
           (first_day + interval '1 month') AT TIME ZONE INTERVAL '+01:00' AS ends FROM month
     WHERE first_day >= DATE '2025-06-01'
  ), picked AS MATERIALIZED (
    -- Välj raderna först; mottagningen räknas bara för dem.
    SELECT sp.company_id, sp.id, sp.metering_point_id, sp.customer_id, b.*, r.documentation, r.last_reviewed_at
      FROM bounds b
      JOIN public.customer_supply_periods sp ON sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
       AND coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE INTERVAL '+01:00') <= b.starts
       AND coalesce(sp.market_end_at, (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE INTERVAL '+01:00', 'infinity'::timestamptz) >= b.ends
      JOIN public.ediel_rule_reviews c ON c.company_id = sp.company_id AND c.rule_id = 'M02'
        AND c.subject_type = 'supply_settlement_class' AND c.subject_key = sp.id::text AND c.outcome ->> 'settlementMethod' = 'Z31'
      LEFT JOIN public.ediel_rule_reviews r ON r.company_id = sp.company_id AND r.rule_id = 'M03'
        AND r.subject_type = 'supply_month' AND r.subject_key = sp.id::text || ':' || to_char(b.first_day, 'YYYY-MM')
     WHERE (p_company_id IS NULL OR sp.company_id = p_company_id)
       AND (p_subject IS NULL OR sp.id::text || ':' || to_char(b.first_day, 'YYYY-MM') = p_subject)
       AND (p_subject IS NOT NULL OR r.id IS NULL OR (r.status <> 'resolved' AND r.outcome -> 'final' IS DISTINCT FROM 'true'::jsonb))
     ORDER BY r.last_reviewed_at NULLS FIRST, b.first_day, sp.id
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
  )
  SELECT jsonb_build_object('scope', public.gridex_metering_period_scope_v1(k.company_id, k.id), 'month', to_char(k.first_day, 'YYYY-MM'),
           'lastDay', ((k.first_day + interval '1 month')::date - 1), 'receivedAt', reception.received_at, 'receivedMessageId', reception.message_id,
           'documentation', coalesce(k.documentation, '{}'::jsonb))
    FROM picked k
    LEFT JOIN LATERAL public.gridex_metering_day_reception_v1(k.company_id, k.metering_point_id, k.customer_id, k.starts, k.ends, true) reception ON true
   ORDER BY k.last_reviewed_at NULLS FIRST, k.first_day, k.id
$$;

-- M09/M10: leveransstart för månadsavräknat uttag, med när en prognos (S02) för de tolv
-- månaderna från starten var mottagen.
CREATE FUNCTION public.gridex_metering_start_candidates_v1(p_now timestamp with time zone, p_limit integer) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  WITH starts AS (
    SELECT sp.company_id, sp.id, coalesce(p.metering_point_id, p.meter_point_id, p.ediel_reference) AS point_reference,
           coalesce(sp.market_start_at, coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE INTERVAL '+01:00') AS starts_at
      FROM public.customer_supply_periods sp
      JOIN public.metering_points p ON p.company_id = sp.company_id AND p.id = sp.metering_point_id
      JOIN public.ediel_rule_reviews c ON c.company_id = sp.company_id AND c.rule_id = 'M02'
        AND c.subject_type = 'supply_settlement_class' AND c.subject_key = sp.id::text AND c.outcome ->> 'settlementMethod' = 'Z31'
     WHERE sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
  ), picked AS MATERIALIZED (
    SELECT s.*, r.last_reviewed_at
      FROM starts s
      LEFT JOIN public.ediel_rule_reviews r ON r.company_id = s.company_id AND r.rule_id IN ('M09', 'M10')
        AND r.subject_type = 'supply_start' AND r.subject_key = s.id::text
     WHERE s.starts_at >= timestamptz '2025-06-01T00:00:00+01:00'
       AND s.starts_at BETWEEN p_now - interval '93 days' AND p_now + interval '31 days'
       AND (r.id IS NULL OR (r.status <> 'resolved' AND r.outcome -> 'final' IS DISTINCT FROM 'true'::jsonb))
     ORDER BY r.last_reviewed_at NULLS FIRST, s.starts_at, s.id
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
  )
  SELECT jsonb_build_object('scope', public.gridex_metering_period_scope_v1(k.company_id, k.id), 'startsAt', k.starts_at,
           'forecastReceivedAt', forecast.at, 'forecastSeries', coalesce(forecast.series, '[]'::jsonb))
    FROM picked k
    LEFT JOIN LATERAL (
      WITH series AS (
        SELECT f.id, tstzrange(f.period_start, f.period_end, '[)') AS span, m.message_received_at AS at
          FROM public.meter_reading_series f
          JOIN public.ediel_messages m ON m.company_id = f.company_id AND m.id = f.source_ediel_message_id AND m.message_received_at IS NOT NULL
         WHERE f.company_id = k.company_id AND f.message_code = 'S02' AND f.series_kind = 'forecast'
           AND f.external_metering_point_id = k.point_reference AND f.period_end > f.period_start
      )
      SELECT arrival.at, (SELECT jsonb_agg(x.id ORDER BY x.id) FROM series x WHERE x.at <= arrival.at) AS series
        FROM (SELECT DISTINCT at FROM series) arrival
       WHERE (SELECT range_agg(x.span) FROM series x WHERE x.at <= arrival.at)
             @> tstzrange(k.starts_at, (k.starts_at AT TIME ZONE INTERVAL '+01:00' + interval '12 months') AT TIME ZONE INTERVAL '+01:00', '[)')
       ORDER BY arrival.at LIMIT 1
    ) forecast ON true
   ORDER BY k.last_reviewed_at NULLS FIRST, k.starts_at, k.id
$$;

-- M11–M13: mottagna andelstal (S03 preliminära, E31 slutliga) som inte är prövade, och M08:
-- mottagna E66-revisioner som ändrar ett tidigare fastställt värde.
CREATE FUNCTION public.gridex_metering_series_candidates_v1(p_now timestamp with time zone, p_limit integer, p_company_id uuid DEFAULT NULL, p_series_id uuid DEFAULT NULL) RETURNS SETOF jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('companyId', s.company_id, 'seriesId', s.id, 'messageCode', s.message_code, 'productId', s.product_id,
           'gridAreaId', s.grid_area_id, 'pointReference', s.external_metering_point_id, 'meteringPointId', s.metering_point_id,
           'periodStart', s.period_start, 'periodEnd', s.period_end, 'version', s.version_no, 'previousSeriesId', s.supersedes_series_id,
           'correctionReason', s.correction_reason, 'transactionReference', s.source_transaction_reference,
           'messageId', m.id, 'environment', m.environment, 'receivedAt', m.message_received_at, 'senderEdielId', m.sender_ediel_id,
           'previousMessageId', previous.source_ediel_message_id, 'changedObservations', changed.n, 'changedFinal', changed.final,
           'documentation', coalesce(existing.documentation, '{}'::jsonb))
    FROM public.meter_reading_series s
    JOIN public.ediel_messages m ON m.company_id = s.company_id AND m.id = s.source_ediel_message_id AND m.message_received_at IS NOT NULL
    LEFT JOIN public.meter_reading_series previous ON previous.company_id = s.company_id AND previous.id = s.supersedes_series_id
    LEFT JOIN LATERAL (
      -- Samma observation i båda revisionerna med ändrat värde. Ett tidigare 21-värde är
      -- preliminärt: då ersätts det (M05) och rättas inte (M08).
      SELECT count(*) AS n, count(*) FILTER (WHERE coalesce(old.quality, 'unknown') IN ('unknown', '', '56', 'measured')) AS final
        FROM public.meter_reading_values old
        JOIN public.meter_reading_values new ON new.company_id = old.company_id AND new.series_id = s.id
         AND new.source_order = old.source_order AND new.qualifier IS NOT DISTINCT FROM old.qualifier
         AND new.reading_at IS NOT DISTINCT FROM old.reading_at
       WHERE old.company_id = s.company_id AND old.series_id = s.supersedes_series_id
         AND new.quantity IS DISTINCT FROM old.quantity
    ) changed ON s.message_code = 'E66' AND s.supersedes_series_id IS NOT NULL
    LEFT JOIN public.ediel_rule_reviews existing ON existing.company_id = s.company_id AND existing.subject_type = 'meter_reading_series'
     AND existing.subject_key = s.id::text
     AND existing.rule_id = CASE s.message_code WHEN 'S03' THEN 'M11' WHEN 'E66' THEN 'M08' ELSE CASE WHEN s.version_no > 1 THEN 'M13' ELSE 'M12' END END
   WHERE (s.message_code IN ('S03', 'E31') OR (s.message_code = 'E66' AND changed.final > 0))
     AND (p_company_id IS NULL OR s.company_id = p_company_id) AND (p_series_id IS NULL OR s.id = p_series_id)
     -- En öppen M08- eller M13-prövning prövas om en gång per dygn, så att en passerad dag syns.
     -- En revision som inte ändrar något fastställt värde får ingen prövning och räknas om i 14 dygn.
     AND (p_series_id IS NOT NULL OR (existing.id IS NULL AND (s.message_code <> 'E66' OR s.created_at > p_now - interval '14 days')) OR (existing.status <> 'resolved' AND existing.outcome -> 'final' IS DISTINCT FROM 'true'::jsonb
       AND existing.last_reviewed_at < p_now - interval '1 day'))
   ORDER BY existing.last_reviewed_at NULLS FIRST, s.created_at, s.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- Individuell slutdag för ett mätdygn enligt nätföretagets styrkta uppgift om platsbesök och
-- huvudsäkring (M05/M06). Bara den interna bevakningen flyttas. Prövningen måste höra till
-- samma bolag och dygn och ha räknat just den dagen.
CREATE FUNCTION public.gridex_metering_watch_individual_due_v1(p_company_id uuid, p_actor_user_id uuid, p_watch_id uuid, p_review_id uuid, p_now timestamp with time zone DEFAULT statement_timestamp()) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_review public.ediel_rule_reviews%ROWTYPE;
  v_watch public.metering_series_watch%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_review FROM public.ediel_rule_reviews r WHERE r.company_id = p_company_id AND r.id = p_review_id
    AND r.rule_id = 'M05' AND r.subject_type = 'metering_series_watch' AND r.subject_key = p_watch_id::text;
  SELECT * INTO v_watch FROM public.metering_series_watch w WHERE w.company_id = p_company_id AND w.id = p_watch_id FOR UPDATE;
  IF v_review.id IS NULL OR v_watch.id IS NULL OR v_review.due_on IS NULL OR v_review.outcome ->> 'evidence' IS DISTINCT FROM 'documented' THEN
    RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.metering_series_watch w SET final_due_date = v_review.due_on,
      -- Den ordinarie kontrollen avgör läget på nytt mot den individuella dagen.
      status = CASE WHEN w.status = 'forsenad' AND (p_now AT TIME ZONE 'Europe/Stockholm')::date <= v_review.due_on THEN 'efterlys' ELSE w.status END
    WHERE w.company_id = p_company_id AND w.id = p_watch_id RETURNING * INTO v_watch;
  RETURN jsonb_build_object('finalDueDate', v_watch.final_due_date, 'status', v_watch.status);
END;
$$;

-- Nätföretagets redovisning av ett mätfel (M08) ska vara ett sparat inkommande meddelande i
-- samma bolag: ett Ediel-meddelande eller ett mejl.
CREATE FUNCTION public.gridex_metering_report_message_v1(p_company_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id AND m.direction = 'inbound')
      OR EXISTS (SELECT FROM public.inbound_email_messages e WHERE e.company_id = p_company_id AND e.id = p_message_id)
$$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gridex_metering_period_scope_v1(uuid, uuid)', 'gridex_metering_report_message_v1(uuid, uuid)',
    'gridex_metering_class_candidates_v1(timestamp with time zone, integer)', 'gridex_metering_day_candidates_v1(timestamp with time zone, integer, uuid, uuid)',
    'gridex_metering_month_candidates_v1(timestamp with time zone, integer, uuid, text)', 'gridex_metering_start_candidates_v1(timestamp with time zone, integer)',
    'gridex_metering_series_candidates_v1(timestamp with time zone, integer, uuid, uuid)', 'gridex_metering_watch_individual_due_v1(uuid, uuid, uuid, uuid, timestamp with time zone)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END
$grants$;
