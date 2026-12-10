-- Steg 9: daglig mätvärdeskontroll och bevakning av saknade serier
-- (G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER). Idempotent och bara framåt.
--
-- Matris v55 H-7.4.3-01 (EMH 26B §7.4.3 s. 165; EIFS 2025:1 7 kap. 4-5 §§):
-- elhandlaren kontrollerar dagligen att alla nätrelaterade mätvärdesserier
-- finns och efterlyser saknade värden hos nätet. Preliminära värden ska komma
-- senast kl. 09.00 dagen efter mätdygnet (ingen helgflytt i bevakningen,
-- ägarens svar Ei nr 2); slutgiltiga senast tolfte dagen efter mätdygnet med
-- helgflytt enligt lag (1930:173) 2 §. Den slutliga dagen räknas i
-- applikationen med den gemensamma kalendern och skickas in som parameter.
--
-- metering_series_watch har en rad per bolag, mätpunkt och mätdygn där en
-- leveransperiod täcker hela dygnet men lagrade, gällande värden inte täcker
-- dygnet. Status: saknas -> efterlys (efter kl. 09.00 dagen efter) ->
-- forsenad (efter den slutliga dagen); mottagen när värdena täcker dygnet.
-- Själva efterlysningen (E73) sänds av sändningsflödet; bevakningen säger
-- vilka dygn som ska efterlysas och när.

CREATE TABLE IF NOT EXISTS public.metering_series_watch (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  metering_point_id uuid NOT NULL,
  supply_period_id uuid,
  measurement_day date NOT NULL,
  status text NOT NULL DEFAULT 'saknas' CHECK (status IN ('saknas', 'efterlys', 'forsenad', 'mottagen')),
  preliminary_due_at timestamptz NOT NULL,
  final_due_date date NOT NULL,
  first_detected_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  request_due_since timestamptz,
  received_at timestamptz,
  -- Ägarbeslut 2026-12-10: mottagna rader gallras 13 månader efter received_at, utom vid legal hold.
  legal_hold boolean NOT NULL DEFAULT false,
  CONSTRAINT metering_series_watch_point_fkey FOREIGN KEY (company_id, metering_point_id)
    REFERENCES public.metering_points (company_id, id) ON DELETE CASCADE,
  CONSTRAINT metering_series_watch_unique UNIQUE (company_id, metering_point_id, measurement_day)
);
CREATE INDEX IF NOT EXISTS metering_series_watch_company_open_idx
  ON public.metering_series_watch (company_id, status, measurement_day) WHERE status <> 'mottagen';

ALTER TABLE public.metering_series_watch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metering_series_watch FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.metering_series_watch FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.metering_series_watch TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.metering_series_watch TO service_role;
DROP POLICY IF EXISTS metering_series_watch_company_read ON public.metering_series_watch;
CREATE POLICY metering_series_watch_company_read ON public.metering_series_watch
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS metering_series_watch_company_guard ON public.metering_series_watch;
CREATE POLICY metering_series_watch_company_guard ON public.metering_series_watch
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS metering_series_watch_service ON public.metering_series_watch;
CREATE POLICY metering_series_watch_service ON public.metering_series_watch
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('metering_series_watch', 'tenant',
  'Bevakning av saknade mätvärdesserier per bolag, mätpunkt och mätdygn (EMH 26B §7.4.3); company_id NOT NULL.', NULL,
  'migration:20261211000400')
ON CONFLICT (table_name) DO NOTHING;

-- Hur många sekunder av [p_from, p_to) som gällande, ej karantänhållna värden
-- täcker. Unionen av intervallen räknas, så överlappande serier (t.ex. timme
-- och kvart för samma tid) inte räknas dubbelt.
CREATE OR REPLACE FUNCTION public.gridex_metering_day_coverage_seconds_v1(
  p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid, p_from timestamptz, p_to timestamptz
) RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce(sum(extract(epoch FROM upper(r) - lower(r))), 0)
    FROM unnest((
      SELECT range_agg(tstzrange(greatest(v.period_start, p_from), least(v.period_end, p_to), '[)'))
        FROM public.normalized_metering_values v
       WHERE v.company_id = p_company_id
         AND v.metering_point_id = p_metering_point_id
         AND v.customer_id IS NOT DISTINCT FROM p_customer_id
         AND v.status IS DISTINCT FROM 'quarantined'
         AND v.revision_status = 'current'
         AND v.period_start < p_to AND v.period_end > p_from)) AS r
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_day_coverage_seconds_v1(uuid, uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gridex_metering_daily_control_v1(
  p_company_id uuid, p_measurement_day date, p_final_due_date date DEFAULT NULL, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  v_created integer;
  v_received integer;
  v_requested integer;
  v_overdue integer;
  v_today date := (p_now AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF p_company_id IS NULL OR p_measurement_day IS NULL THEN
    RAISE EXCEPTION 'company_and_measurement_day_required' USING ERRCODE = '22004';
  END IF;
  v_from := p_measurement_day::timestamp AT TIME ZONE 'Europe/Stockholm';
  v_to := (p_measurement_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm';

  -- 1. Nya saknade dygn för leveransperioder som täcker hela mätdygnet.
  INSERT INTO public.metering_series_watch (company_id, metering_point_id, supply_period_id, measurement_day,
    preliminary_due_at, final_due_date, first_detected_at, last_checked_at)
  SELECT sp.company_id, sp.metering_point_id, sp.id, p_measurement_day,
         ((p_measurement_day + 1)::timestamp + interval '9 hours') AT TIME ZONE 'Europe/Stockholm',
         coalesce(p_final_due_date, p_measurement_day + 12), p_now, p_now
    FROM public.customer_supply_periods sp
   WHERE sp.company_id = p_company_id
     AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
     AND public.gridex_metering_supply_period_match_v1(sp.company_id, sp.metering_point_id, v_from, v_to) ->> 'supplyPeriodId' = sp.id::text
     AND public.gridex_metering_day_coverage_seconds_v1(sp.company_id, sp.metering_point_id, sp.customer_id, v_from, v_to)
         < extract(epoch FROM v_to - v_from)
  ON CONFLICT (company_id, metering_point_id, measurement_day) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  -- 2. Öppna dygn: mottagna, efterlysta eller försenade.
  UPDATE public.metering_series_watch w
     SET status = 'mottagen', received_at = p_now, last_checked_at = p_now
    FROM public.customer_supply_periods sp
   WHERE w.company_id = p_company_id AND w.status <> 'mottagen'
     AND sp.id = w.supply_period_id AND sp.company_id = w.company_id
     AND public.gridex_metering_day_coverage_seconds_v1(w.company_id, w.metering_point_id, sp.customer_id,
           w.measurement_day::timestamp AT TIME ZONE 'Europe/Stockholm',
           (w.measurement_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm')
         >= extract(epoch FROM ((w.measurement_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm')
                              - (w.measurement_day::timestamp AT TIME ZONE 'Europe/Stockholm'));
  GET DIAGNOSTICS v_received = ROW_COUNT;

  UPDATE public.metering_series_watch w
     SET status = 'forsenad', last_checked_at = p_now, request_due_since = coalesce(w.request_due_since, w.preliminary_due_at)
   WHERE w.company_id = p_company_id AND w.status IN ('saknas', 'efterlys') AND v_today > w.final_due_date;
  GET DIAGNOSTICS v_overdue = ROW_COUNT;

  UPDATE public.metering_series_watch w
     SET status = 'efterlys', last_checked_at = p_now, request_due_since = w.preliminary_due_at
   WHERE w.company_id = p_company_id AND w.status = 'saknas' AND p_now >= w.preliminary_due_at;
  GET DIAGNOSTICS v_requested = ROW_COUNT;

  UPDATE public.metering_series_watch w SET last_checked_at = p_now
   WHERE w.company_id = p_company_id AND w.status <> 'mottagen' AND w.last_checked_at < p_now;

  RETURN jsonb_build_object(
    'companyId', p_company_id, 'measurementDay', p_measurement_day,
    'created', v_created, 'received', v_received, 'requested', v_requested, 'overdue', v_overdue,
    'open', (SELECT count(*) FROM public.metering_series_watch WHERE company_id = p_company_id AND status <> 'mottagen'),
    'quarantinedValues', (SELECT count(*) FROM public.normalized_metering_values
                           WHERE company_id = p_company_id AND status = 'quarantined'),
    'openAttributionAnomalies', (SELECT count(*) FROM public.data_attribution_anomalies
                                  WHERE company_id = p_company_id AND resolved_at IS NULL));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_metering_daily_control_v1(uuid, date, date, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_metering_daily_control_v1(uuid, date, date, timestamptz) TO service_role;
