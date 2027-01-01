-- SIM-65. Ett E66-värde prövas både vid inläsning och när den normaliserade raden skapas.
-- Låt PL/pgSQL återanvända frågeplanen. Frågorna och anroparens ögonblicksbild är desamma.
-- Inga uppslag eller resultat sparas mellan rader.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='gridex_utilts_binding.exact_keys_v1(jsonb,text)'::regprocedure) IS DISTINCT FROM '193506c70c0a4c3d3ac8a413f2c3768a'
 THEN RAISE EXCEPTION 'unexpected definition of gridex_utilts_binding.exact_keys_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION gridex_utilts_binding.exact_keys_v1(v jsonb, k text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  RETURN (
 SELECT CASE WHEN jsonb_typeof(v)='object' THEN
  (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(v) key) =
  (SELECT array_agg(key ORDER BY key) FROM unnest(string_to_array(k,' ')) key)
 ELSE false END
  );
END;
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gridex_metering_supply_period_match_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure) IS DISTINCT FROM '499f928fab91d6d9e332d9bada0058c1'
 THEN RAISE EXCEPTION 'unexpected definition of public.gridex_metering_supply_period_match_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION public.gridex_metering_supply_period_match_v1(p_company_id uuid, p_metering_point_id uuid, p_start timestamp with time zone, p_end timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  RETURN (
  WITH candidates AS (
    SELECT sp.id, sp.customer_id
      FROM public.customer_supply_periods sp
     WHERE p_company_id IS NOT NULL AND p_metering_point_id IS NOT NULL
       AND p_start IS NOT NULL AND p_end IS NOT NULL AND p_end > p_start
       AND sp.company_id = p_company_id
       AND sp.metering_point_id = p_metering_point_id
       AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
       AND coalesce(sp.market_start_at,
             (coalesce(sp.actual_start_date, sp.start_date))::timestamp AT TIME ZONE 'Europe/Stockholm') <= p_start
       AND p_end <= coalesce(sp.market_end_at,
             (CASE WHEN sp.source='ediel_qualified_source' AND sp.source_process='supplier_switch_confirmation'
       AND sp.source_message_id IS NOT NULL AND sp.source_end_message_id IS NULL AND sp.actual_end_date IS NULL
       AND sp.status IN ('active','confirmed_by_grid_owner') AND sp.market_start_at IS NOT NULL
       AND sp.metadata->>'planned_end_source'='customer_lifecycle_close'
       AND sp.metadata->>'planned_end_reason'='move_out' AND sp.metadata->>'planned_end_recorded_at' IS NOT NULL
       THEN (sp.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
       ELSE (coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm' END),
             'infinity'::timestamptz)
  )
  SELECT CASE count(*)
           WHEN 0 THEN jsonb_build_object('status', 'none')
           WHEN 1 THEN jsonb_build_object('status', 'matched', 'supplyPeriodId', min(id::text), 'customerId', min(customer_id::text))
           ELSE jsonb_build_object('status', 'ambiguous')
         END
    FROM candidates
  );
END;
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gridex_metering_period_attribution_mode_v1(uuid)'::regprocedure) IS DISTINCT FROM '73660bef6e44591f7a3804a7c449030a'
 THEN RAISE EXCEPTION 'unexpected definition of public.gridex_metering_period_attribution_mode_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION public.gridex_metering_period_attribution_mode_v1(p_company_id uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  RETURN (
  SELECT coalesce((SELECT s.mode FROM public.metering_period_attribution_settings s WHERE s.company_id = p_company_id), 'logg')
  );
END;
$$;

DO $check$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gridex_metering_value_period_anomalies_v1()'::regprocedure) IS DISTINCT FROM '77953fb19e9e143fa10ca2aee4f1aaea'
 THEN RAISE EXCEPTION 'unexpected definition of public.gridex_metering_value_period_anomalies_v1'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION public.gridex_metering_value_period_anomalies_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  v_row record;
BEGIN
  -- När alla rader redan har en leveransperiod kan den dynamiska frågan inte
  -- ge något svar. Blandade insättningar prövas som tidigare, även för tillstånd.
  IF NOT EXISTS (SELECT FROM inserted_rows i WHERE i.supply_period_id IS NULL) THEN
    RETURN NULL;
  END IF;
  FOR v_row IN EXECUTE format($q$
    SELECT y.company_id, y.metering_point_id, y.kind, y.mode, count(*) AS n,
           max(y.period_start) AS last_start, max(y.period_end) AS last_end
      FROM (
        SELECT i.company_id, i.metering_point_id, i.period_start, i.period_end,
               public.gridex_metering_period_attribution_mode_v1(i.company_id) AS mode,
               CASE x.m ->> 'status'
                 WHEN 'matched' THEN 'metering_value_period_customer_mismatch'
                 WHEN 'ambiguous' THEN 'metering_value_period_ambiguous'
                 ELSE 'metering_value_period_missing' END AS kind
          FROM inserted_rows i
          CROSS JOIN LATERAL (SELECT public.gridex_metering_supply_period_match_v1(
                                i.company_id, i.metering_point_id, i.period_start, i.period_end) AS m) x
         WHERE i.company_id IS NOT NULL AND i.metering_point_id IS NOT NULL AND i.supply_period_id IS NULL %s
      ) y
     GROUP BY y.company_id, y.metering_point_id, y.kind, y.mode$q$,
    CASE WHEN TG_TABLE_NAME = 'metering_values' THEN 'AND i.permission_id IS NULL' ELSE '' END)
  LOOP
    PERFORM public.gridex_record_data_attribution_anomaly_v1(
      v_row.company_id, v_row.kind, 'metering_points', v_row.metering_point_id,
      jsonb_build_object('reason', CASE v_row.kind
                           WHEN 'metering_value_period_customer_mismatch' THEN 'stored_customer_differs_from_period_customer'
                           WHEN 'metering_value_period_ambiguous' THEN 'several_supply_periods_cover_value'
                           ELSE 'no_supply_period_covers_value' END,
                         'mode', v_row.mode, 'value_table', TG_TABLE_NAME,
                         'last_period_start', v_row.last_start, 'last_period_end', v_row.last_end),
      v_row.n);
  END LOOP;
  RETURN NULL;
END
$_$;

COMMIT;
