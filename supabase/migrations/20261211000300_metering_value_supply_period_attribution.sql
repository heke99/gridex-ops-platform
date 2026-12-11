-- Steg 9 (dataattribution), mätvärden. Idempotent och bara framåt.
--
-- Ett mätvärde för en elhandlare (DDQ) knyts vid lagring till den
-- leveransperiod som täcker hela värdets intervall för samma bolag och
-- mätpunkt, och kunden är periodens kund, inte mätpunktens nuvarande ägare.
-- Ett DGI-värde (metering_values.permission_id satt) knyts redan vid lagring
-- till sitt tillstånd (gridex_e66_intake); det lämnas orört här.
--
-- Läge per bolag (rättningsplanens utrullning: "logg" före "aktiv"):
-- * logg (grundläge): supply_period_id sätts när exakt en period täcker värdet
--   och dess kund är den lagrade kunden. Saknad, tvetydig eller avvikande
--   period listas i data_attribution_anomalies (en rad per mätpunkt och typ).
--   Inget annat ändras.
-- * aktiv: kunden och supply_period_id sätts ur den täckande perioden. Saknas
--   period, eller är den tvetydig, hålls värdet i karantän (beslut E13):
--   customer_id NULL (ingen visning i portalen), status 'quarantined' och
--   fakturagrinden 'blocked'. När en täckande period registreras frisläpps
--   värdet (gridex_release_metering_quarantine_v1, trigger på
--   customer_supply_periods).
-- Kvittensen E50 för en känd punkt utanför leveransen (beslut E14) beslutas i
-- mottagningsvalideringen (steg 6) och ändras inte här.
--
-- En ny kund på samma mätpunkt i samma bolag: gridex_transfer_metering_point_customer_v1
-- flyttar mätpunkten till den nya kunden först när den tidigare kundens
-- leveransperioder har slutat före bytesdagen. Tidigare värden behåller den
-- tidigare kunden genom sin period.

CREATE TABLE IF NOT EXISTS public.metering_period_attribution_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies (id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'logg' CHECK (mode IN ('logg', 'aktiv')),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (note IS NULL OR length(note) <= 500)
);
ALTER TABLE public.metering_period_attribution_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metering_period_attribution_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.metering_period_attribution_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.metering_period_attribution_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.metering_period_attribution_settings TO service_role;
DROP POLICY IF EXISTS metering_period_attribution_settings_company_read ON public.metering_period_attribution_settings;
CREATE POLICY metering_period_attribution_settings_company_read ON public.metering_period_attribution_settings
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS metering_period_attribution_settings_company_guard ON public.metering_period_attribution_settings;
CREATE POLICY metering_period_attribution_settings_company_guard ON public.metering_period_attribution_settings
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS metering_period_attribution_settings_service ON public.metering_period_attribution_settings;
CREATE POLICY metering_period_attribution_settings_service ON public.metering_period_attribution_settings
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('metering_period_attribution_settings', 'tenant',
  'Läge (logg/aktiv) för periodbunden mätvärdesattribution per bolag; company_id är primärnyckel.', NULL,
  'migration:20261211000300')
ON CONFLICT (table_name) DO NOTHING;

-- Den leveransperiod som täcker hela intervallet [p_start, p_end) för bolagets
-- mätpunkt: {status: matched|none|ambiguous, supplyPeriodId, customerId}.
CREATE OR REPLACE FUNCTION public.gridex_metering_supply_period_match_v1(
  p_company_id uuid, p_metering_point_id uuid, p_start timestamptz, p_end timestamptz
) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
             ((coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm'),
             'infinity'::timestamptz)
  )
  SELECT CASE count(*)
           WHEN 0 THEN jsonb_build_object('status', 'none')
           WHEN 1 THEN jsonb_build_object('status', 'matched', 'supplyPeriodId', min(id::text), 'customerId', min(customer_id::text))
           ELSE jsonb_build_object('status', 'ambiguous')
         END
    FROM candidates
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_supply_period_match_v1(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_supply_period_match_v1(uuid, uuid, timestamptz, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_metering_period_attribution_mode_v1(p_company_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce((SELECT s.mode FROM public.metering_period_attribution_settings s WHERE s.company_id = p_company_id), 'logg')
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_period_attribution_mode_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_period_attribution_mode_v1(uuid) TO service_role;

-- BEFORE INSERT på metering_values och normalized_metering_values.
CREATE OR REPLACE FUNCTION public.gridex_metering_value_period_attribution_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_match jsonb;
  v_mode text;
  v_status text;
BEGIN
  IF NEW.company_id IS NULL OR NEW.metering_point_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- DGI-värden är bundna till sitt tillstånd vid lagring.
  IF TG_TABLE_NAME = 'metering_values' THEN
    IF NEW.permission_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  v_mode := public.gridex_metering_period_attribution_mode_v1(NEW.company_id);
  v_match := public.gridex_metering_supply_period_match_v1(NEW.company_id, NEW.metering_point_id, NEW.period_start, NEW.period_end);
  v_status := v_match ->> 'status';

  IF v_status = 'matched' THEN
    IF NEW.customer_id IS NOT DISTINCT FROM (v_match ->> 'customerId')::uuid OR v_mode = 'aktiv' THEN
      NEW.customer_id := (v_match ->> 'customerId')::uuid;
      NEW.supply_period_id := (v_match ->> 'supplyPeriodId')::uuid;
    END IF;
  ELSIF v_mode = 'aktiv' THEN
    NEW.customer_id := NULL;
    NEW.supply_period_id := NULL;
    NEW.status := 'quarantined';
    NEW.billing_status := 'blocked';
    NEW.billing_gate_status := 'blocked';
    NEW.billing_gate_reasons := coalesce(NEW.billing_gate_reasons, '[]'::jsonb) || jsonb_build_array('supply_period_quarantine');
  END IF;
  -- Avvikelserna listas en gång per sats och mätpunkt (statement-triggern nedan).
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_value_period_attribution_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS metering_values_period_attribution_tg ON public.metering_values;
CREATE TRIGGER metering_values_period_attribution_tg
  BEFORE INSERT ON public.metering_values
  FOR EACH ROW EXECUTE FUNCTION public.gridex_metering_value_period_attribution_v1();
DROP TRIGGER IF EXISTS normalized_metering_values_period_attribution_tg ON public.normalized_metering_values;
CREATE TRIGGER normalized_metering_values_period_attribution_tg
  BEFORE INSERT ON public.normalized_metering_values
  FOR EACH ROW EXECUTE FUNCTION public.gridex_metering_value_period_attribution_v1();

-- Avvikelser per sats: en upsert per bolag, mätpunkt och typ i stället för en
-- per värde. Ett värde utan supply_period_id efter radtriggern saknar period,
-- har flera perioder eller (i läget logg) en annan kund än perioden.
CREATE OR REPLACE FUNCTION public.gridex_metering_value_period_anomalies_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_row record;
BEGIN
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
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_value_period_anomalies_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS metering_values_period_anomalies_tg ON public.metering_values;
CREATE TRIGGER metering_values_period_anomalies_tg
  AFTER INSERT ON public.metering_values REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_metering_value_period_anomalies_v1();
DROP TRIGGER IF EXISTS normalized_metering_values_period_anomalies_tg ON public.normalized_metering_values;
CREATE TRIGGER normalized_metering_values_period_anomalies_tg
  AFTER INSERT ON public.normalized_metering_values REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_metering_value_period_anomalies_v1();

-- Frisläpper karantänhållna värden för en mätpunkt när en täckande period
-- finns. Bolaget krävs och avgränsar varje uppdatering.
CREATE OR REPLACE FUNCTION public.gridex_release_metering_quarantine_v1(p_company_id uuid, p_metering_point_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
  RETURN v_released;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_release_metering_quarantine_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_release_metering_quarantine_v1(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_supply_period_release_quarantine_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  PERFORM public.gridex_release_metering_quarantine_v1(NEW.company_id, NEW.metering_point_id);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_supply_period_release_quarantine_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS customer_supply_periods_release_quarantine_tg ON public.customer_supply_periods;
CREATE TRIGGER customer_supply_periods_release_quarantine_tg
  AFTER INSERT OR UPDATE OF status, start_date, end_date, actual_start_date, actual_end_date, market_start_at, market_end_at
  ON public.customer_supply_periods
  FOR EACH ROW EXECUTE FUNCTION public.gridex_supply_period_release_quarantine_v1();

-- Ny kund på samma mätpunkt i samma bolag. Flyttar automatiskt bara när
-- bolaget har läget 'aktiv', bytesdagen inte ligger i framtiden, ingen
-- leveransperiod för en annan kund pågår på eller efter bytesdagen och den
-- tidigare ägaren har en (inte avbruten) leverans som slutat före bytesdagen.
-- Annars ligger den manuella uppgiften kvar hos anroparen.
CREATE OR REPLACE FUNCTION public.gridex_transfer_metering_point_customer_v1(
  p_company_id uuid, p_metering_point_id uuid, p_new_customer_id uuid, p_new_customer_site_id uuid, p_effective_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_point record;
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL OR p_new_customer_id IS NULL OR p_effective_date IS NULL THEN
    RAISE EXCEPTION 'metering_point_transfer_arguments_required' USING ERRCODE = '22004';
  END IF;
  IF coalesce(current_setting('role', true), '') <> 'service_role' AND current_user <> 'service_role'
     AND NOT public.gridex_can_write_company(p_company_id) THEN
    RAISE EXCEPTION 'metering_point_transfer_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_point FROM public.metering_points
   WHERE id = p_metering_point_id AND company_id = p_company_id FOR UPDATE;
  IF v_point.id IS NULL THEN
    RAISE EXCEPTION 'metering_point_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_new_customer_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF p_new_customer_site_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customer_sites
        WHERE id = p_new_customer_site_id AND company_id = p_company_id AND customer_id = p_new_customer_id) THEN
    RAISE EXCEPTION 'customer_site_not_owned_by_customer' USING ERRCODE = '42501';
  END IF;
  IF v_point.customer_id IS NOT DISTINCT FROM p_new_customer_id THEN
    RETURN jsonb_build_object('transferred', false, 'reason', 'already_owner');
  END IF;
  -- Automatisk flytt bara när värdena stämplas om efter period (läget 'aktiv').
  -- I läget 'logg' skulle sena värden och rättelser för den tidigare kundens
  -- period annars hamna på den nya kunden.
  IF public.gridex_metering_period_attribution_mode_v1(p_company_id) IS DISTINCT FROM 'aktiv' THEN
    RAISE EXCEPTION 'metering_point_transfer_requires_active_mode' USING ERRCODE = '23514';
  END IF;
  -- Bytesdagen får inte ligga i framtiden (svensk kalender).
  IF p_effective_date > (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'metering_point_transfer_effective_date_in_future' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.customer_supply_periods sp
        WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id
          AND sp.customer_id IS DISTINCT FROM p_new_customer_id
          AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending')
          AND coalesce(sp.actual_end_date, sp.end_date, 'infinity'::date) >= p_effective_date) THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  END IF;
  -- Den tidigare ägaren måste ha en leverans på punkten som slutat före
  -- bytesdagen. Utan sådan (t.ex. en kund som fortfarande är i onboarding)
  -- flyttas punkten inte automatiskt; en handläggare avgör.
  IF v_point.customer_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customer_supply_periods sp
        WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id
          AND sp.customer_id = v_point.customer_id
          AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
          AND coalesce(sp.actual_end_date, sp.end_date) < p_effective_date) THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  END IF;
  UPDATE public.metering_points
     SET customer_id = p_new_customer_id,
         customer_site_id = coalesce(p_new_customer_site_id, customer_site_id),
         site_id = coalesce(p_new_customer_site_id, site_id),
         updated_at = statement_timestamp()
   WHERE id = p_metering_point_id AND company_id = p_company_id;
  RETURN jsonb_build_object('transferred', true, 'previousCustomerId', v_point.customer_id, 'customerId', p_new_customer_id,
                            'effectiveDate', p_effective_date);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_transfer_metering_point_customer_v1(uuid, uuid, uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_transfer_metering_point_customer_v1(uuid, uuid, uuid, uuid, date) TO authenticated, service_role;

-- Serien följer perioden (ägarbeslut 2026-12-10, punkt 3). meter_reading_series
-- bär ingen kundkolumn; kunden fanns bara i actor_context, som ingår i seriens
-- oföränderliga original och inte skrivs om. Två nya kolumner sätts vid
-- lagring ur den leveransperiod som täcker hela serien: supply_period_id och
-- attributed_customer_id. Täcker ingen eller flera perioder serien (t.ex. ett
-- byte mitt i serien) lämnas de NULL och varje värde bär sin egen period.
ALTER TABLE public.meter_reading_series ADD COLUMN IF NOT EXISTS supply_period_id uuid;
ALTER TABLE public.meter_reading_series ADD COLUMN IF NOT EXISTS attributed_customer_id uuid;
COMMENT ON COLUMN public.meter_reading_series.attributed_customer_id IS
  'Kunden i den leveransperiod som täcker hela serien (steg 9), inte mätpunktens nuvarande ägare. NULL när ingen eller flera perioder täcker serien.';

CREATE OR REPLACE FUNCTION public.gridex_meter_reading_series_period_attribution_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_match jsonb;
BEGIN
  IF NEW.company_id IS NULL OR NEW.metering_point_id IS NULL THEN
    RETURN NEW;
  END IF;
  v_match := public.gridex_metering_supply_period_match_v1(NEW.company_id, NEW.metering_point_id, NEW.period_start, NEW.period_end);
  IF v_match ->> 'status' = 'matched' THEN
    NEW.supply_period_id := (v_match ->> 'supplyPeriodId')::uuid;
    NEW.attributed_customer_id := (v_match ->> 'customerId')::uuid;
  ELSE
    NEW.supply_period_id := NULL;
    NEW.attributed_customer_id := NULL;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_meter_reading_series_period_attribution_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS meter_reading_series_period_attribution_tg ON public.meter_reading_series;
CREATE TRIGGER meter_reading_series_period_attribution_tg
  BEFORE INSERT ON public.meter_reading_series
  FOR EACH ROW EXECUTE FUNCTION public.gridex_meter_reading_series_period_attribution_v1();

-- Plattformsadministrationen (ägarbeslut 2026-12-10, punkt 3): läget 'aktiv'
-- slås på per bolag av plattformsadmin efter mätning i läget 'logg'.
-- Översikten visar per bolag hur många värden som i läget 'aktiv' skulle ha
-- hamnat i karantän (öppna avvikelser utan eller med tvetydig period) eller
-- fått en annan kund (periodens kund avviker från den lagrade).
CREATE OR REPLACE FUNCTION public.gridex_metering_period_attribution_overview_v1()
RETURNS TABLE (company_id uuid, mode text, changed_at timestamptz, would_quarantine bigint,
               would_restamp bigint, affected_points bigint, quarantined_values bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  IF NOT public.gridex_user_is_platform_admin() THEN
    RAISE EXCEPTION 'platform_admin_required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.id,
         coalesce(s.mode, 'logg'),
         s.changed_at,
         coalesce(sum(coalesce((a.details ->> 'occurrences')::bigint, 1))
                    FILTER (WHERE a.anomaly_kind IN ('metering_value_period_missing', 'metering_value_period_ambiguous')), 0)::bigint,
         coalesce(sum(coalesce((a.details ->> 'occurrences')::bigint, 1))
                    FILTER (WHERE a.anomaly_kind = 'metering_value_period_customer_mismatch'), 0)::bigint,
         count(DISTINCT a.source_row_id),
         (SELECT count(*) FROM public.normalized_metering_values v WHERE v.company_id = c.id AND v.status = 'quarantined')
    FROM public.companies c
    LEFT JOIN public.metering_period_attribution_settings s ON s.company_id = c.id
    LEFT JOIN public.data_attribution_anomalies a
      ON a.company_id = c.id AND a.resolved_at IS NULL AND a.source_table = 'metering_points'
     AND a.anomaly_kind IN ('metering_value_period_missing', 'metering_value_period_ambiguous', 'metering_value_period_customer_mismatch')
     AND a.details ->> 'mode' = 'logg'
   GROUP BY c.id, s.mode, s.changed_at
   ORDER BY c.id;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_period_attribution_overview_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_metering_period_attribution_overview_v1() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_set_metering_period_attribution_mode_v1(
  p_company_id uuid, p_mode text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_previous text;
BEGIN
  IF NOT public.gridex_user_is_platform_admin() OR v_actor IS NULL THEN
    RAISE EXCEPTION 'platform_admin_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_mode NOT IN ('logg', 'aktiv') THEN
    RAISE EXCEPTION 'metering_period_attribution_mode_invalid' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(coalesce(p_note, '')), '') IS NULL OR length(p_note) < 10 OR length(p_note) > 500 THEN
    RAISE EXCEPTION 'metering_period_attribution_note_required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'company_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT s.mode INTO v_previous FROM public.metering_period_attribution_settings s WHERE s.company_id = p_company_id FOR UPDATE;
  INSERT INTO public.metering_period_attribution_settings (company_id, mode, changed_by, changed_at, note)
  VALUES (p_company_id, p_mode, v_actor, statement_timestamp(), btrim(p_note))
  ON CONFLICT (company_id) DO UPDATE
    SET mode = EXCLUDED.mode, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at, note = EXCLUDED.note;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, v_actor, 'metering_period_attribution_settings', p_company_id::text,
          'metering_period_attribution.mode_changed',
          jsonb_build_object('mode', coalesce(v_previous, 'logg')),
          jsonb_build_object('mode', p_mode),
          jsonb_build_object('note', btrim(p_note), 'decision', 'agarbeslut-2026-12-10', 'step', 'steg-9'));
  RETURN jsonb_build_object('companyId', p_company_id, 'previousMode', coalesce(v_previous, 'logg'), 'mode', p_mode);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_set_metering_period_attribution_mode_v1(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_set_metering_period_attribution_mode_v1(uuid, text, text) TO authenticated;
