-- Rättningsplan 2026-12-07, steg 4 spår C (fortsättning).
-- 1) SMTP-strypning per bolag × motpart × miljö: en token-bucket i databasen så
--    att alla serverlösa arbetare delar samma budget. Kvittenser (CONTRL, APERAK,
--    UTILTS_ERR) tar aldrig token, så 30-minutersfristen hålls; det avgörs i
--    applikationen före anropet och bevakas av testet.
-- 2) Larmslaget smtp_from_fallback: produktionssändning som föll tillbaka till
--    den globala avsändaren eftersom ingen registrerad brevlåda hittades.
-- 3) Gallring av Ediels driftloggar med golv och tak. Golvet är kravet på
--    spårbarhet och arkiv; taket är längsta tillåtna lagring. Ett värde utanför
--    intervallet avvisas av databasen, och gallringen körs alltid senast vid taket.

CREATE TABLE public.ediel_smtp_throttle_buckets (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  counterparty text NOT NULL CHECK (length(counterparty) BETWEEN 1 AND 320),
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  tokens numeric NOT NULL CHECK (tokens >= 0),
  refilled_at timestamptz NOT NULL,
  PRIMARY KEY (company_id, counterparty, environment)
);
ALTER TABLE public.ediel_smtp_throttle_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_smtp_throttle_buckets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_smtp_throttle_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ediel_smtp_throttle_buckets TO service_role;
CREATE POLICY ediel_smtp_throttle_buckets_service_role_all ON public.ediel_smtp_throttle_buckets
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Tar en token om det finns. Atomisk per hink (radlås). company_id är obligatoriskt.
CREATE FUNCTION public.gridex_take_ediel_smtp_token_v1(
  p_company_id uuid, p_counterparty text, p_environment text,
  p_capacity integer, p_refill_per_minute numeric, p_now timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tokens numeric;
  v_refilled timestamptz;
BEGIN
  IF p_company_id IS NULL OR nullif(btrim(p_counterparty), '') IS NULL OR p_environment IS NULL
     OR p_capacity IS NULL OR p_capacity < 1 OR p_refill_per_minute IS NULL OR p_refill_per_minute <= 0 OR p_now IS NULL THEN
    RAISE EXCEPTION 'ediel_smtp_throttle_input_required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ediel_smtp_throttle_buckets (company_id, counterparty, environment, tokens, refilled_at)
  VALUES (p_company_id, lower(btrim(p_counterparty)), p_environment, p_capacity, p_now)
  ON CONFLICT DO NOTHING;
  SELECT tokens, refilled_at INTO v_tokens, v_refilled
    FROM public.ediel_smtp_throttle_buckets
   WHERE company_id = p_company_id AND counterparty = lower(btrim(p_counterparty)) AND environment = p_environment
   FOR UPDATE;
  v_tokens := least(p_capacity::numeric,
    v_tokens + greatest(0, extract(epoch FROM (p_now - v_refilled)) / 60.0) * p_refill_per_minute);
  IF v_tokens < 1 THEN
    UPDATE public.ediel_smtp_throttle_buckets SET tokens = v_tokens, refilled_at = greatest(v_refilled, p_now)
     WHERE company_id = p_company_id AND counterparty = lower(btrim(p_counterparty)) AND environment = p_environment;
    RETURN false;
  END IF;
  UPDATE public.ediel_smtp_throttle_buckets SET tokens = v_tokens - 1, refilled_at = greatest(v_refilled, p_now)
   WHERE company_id = p_company_id AND counterparty = lower(btrim(p_counterparty)) AND environment = p_environment;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_take_ediel_smtp_token_v1(uuid, text, text, integer, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_take_ediel_smtp_token_v1(uuid, text, text, integer, numeric, timestamptz) TO service_role;

ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check;
ALTER TABLE public.ediel_drift_alarms ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK (alarm_kind IN (
  'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio', 'smtp_from_fallback'
));

-- Golv och tak i dagar per klass. Ändras bara med en framåtmigrering.
CREATE TABLE public.ediel_retention_bounds (
  retention_class text PRIMARY KEY,
  floor_days integer NOT NULL CHECK (floor_days >= 1),
  ceiling_days integer NOT NULL,
  basis text NOT NULL CHECK (length(basis) BETWEEN 1 AND 500),
  CONSTRAINT ediel_retention_bounds_order CHECK (ceiling_days >= floor_days)
);
ALTER TABLE public.ediel_retention_bounds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_retention_bounds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ediel_retention_bounds TO service_role;
CREATE POLICY ediel_retention_bounds_service_role_read ON public.ediel_retention_bounds
  FOR SELECT TO service_role USING (true);
INSERT INTO public.ediel_retention_bounds (retention_class, floor_days, ceiling_days, basis) VALUES
  ('ediel_inbound_poll_runs', 90, 400,
   'Driftlogg utan personuppgifter. Golv: spårbarhet för incidenter och kvittensfrister över ett kvartal. Tak: drygt ett år.'),
  ('ediel_drift_alarms_resolved', 365, 1096,
   'Stängda driftlarm. Golv: ett år för revision av driftstörningar. Tak: tre år.');

-- Gallrar en klass med p_retention_days, som måste ligga inom golv och tak.
-- Utan värde används taket. Returnerar antal gallrade rader.
CREATE FUNCTION public.gridex_purge_ediel_operational_logs_v1(
  p_retention_class text, p_retention_days integer, p_now timestamptz
) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b public.ediel_retention_bounds%ROWTYPE;
  v_days integer;
  v_count integer;
BEGIN
  SELECT * INTO b FROM public.ediel_retention_bounds WHERE retention_class = p_retention_class;
  IF NOT FOUND OR p_now IS NULL THEN
    RAISE EXCEPTION 'ediel_retention_class_unknown' USING ERRCODE = '22023';
  END IF;
  v_days := coalesce(p_retention_days, b.ceiling_days);
  IF v_days < b.floor_days OR v_days > b.ceiling_days THEN
    RAISE EXCEPTION 'ediel_retention_outside_bounds' USING ERRCODE = '22023',
      DETAIL = format('%s: %s dagar, tillåtet %s–%s', p_retention_class, v_days, b.floor_days, b.ceiling_days);
  END IF;
  IF p_retention_class = 'ediel_inbound_poll_runs' THEN
    DELETE FROM public.ediel_inbound_poll_runs WHERE started_at < p_now - make_interval(days => v_days);
  ELSE
    DELETE FROM public.ediel_drift_alarms
     WHERE status = 'resolved' AND resolved_at < p_now - make_interval(days => v_days);
  END IF;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_ediel_operational_logs_v1(text, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_ediel_operational_logs_v1(text, integer, timestamptz) TO service_role;
