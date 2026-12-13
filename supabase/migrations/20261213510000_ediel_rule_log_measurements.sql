-- Mätning av regler i läget logg, per bolag.
-- En regel i läget logg utvärderas vid mottagning men styr varken kvittens eller
-- affärseffekt. Utfallet sparades tidigare bara i minnet (runtime.regelMatning)
-- och gick förlorat. Tabellen sparar en rad per meddelande, regel, utfall och
-- felkod så att ägaren kan se hur ofta regeln hade avvisat ett meddelande innan
-- den slås om till läget aktiv.
-- Bara metadata: regel-id, bolag, motpartens Ediel-id, meddelandetyp, tidpunkt,
-- utfall och felkod. Ingen payload och inga personuppgifter.

CREATE TABLE public.ediel_rule_log_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ediel_message_id uuid NOT NULL,
  rule_id text NOT NULL CHECK (rule_id ~ '^[A-Z0-9][A-Z0-9-]{0,119}$'),
  counterparty text CHECK (counterparty IS NULL OR length(counterparty) BETWEEN 1 AND 64),
  message_code text NOT NULL CHECK (length(message_code) BETWEEN 1 AND 16),
  outcome text NOT NULL CHECK (outcome IN ('would_reject', 'passed')),
  error_code text NOT NULL DEFAULT '' CHECK (length(error_code) <= 64),
  measured_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ediel_rule_log_measurements_passed_has_no_code CHECK (outcome = 'would_reject' OR error_code = ''),
  -- Idempotent mätning: samma meddelande mäts en gång per regel, utfall och felkod.
  CONSTRAINT ediel_rule_log_measurements_once UNIQUE (company_id, ediel_message_id, rule_id, outcome, error_code)
);
CREATE INDEX ediel_rule_log_measurements_period_idx
  ON public.ediel_rule_log_measurements (company_id, measured_at DESC, rule_id);
CREATE INDEX ediel_rule_log_measurements_retention_idx
  ON public.ediel_rule_log_measurements (measured_at);

ALTER TABLE public.ediel_rule_log_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_rule_log_measurements FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_rule_log_measurements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_rule_log_measurements TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.ediel_rule_log_measurements TO service_role;
CREATE POLICY ediel_rule_log_measurements_company_read ON public.ediel_rule_log_measurements
  FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_rule_log_measurements_service_role_all ON public.ediel_rule_log_measurements
  FOR ALL TO service_role USING (true) WITH CHECK (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT.
CREATE POLICY ediel_rule_log_measurements_company_guard ON public.ediel_rule_log_measurements
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id)))
  WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_rule_log_measurements', 'tenant', 'Utfall för Ediel-regler i läget logg per bolag och meddelande; company_id NOT NULL, RLS per bolag, ingen payload, skrivs endast av service_role.', NULL, 'migration:20261213510000')
ON CONFLICT (table_name) DO NOTHING;

-- Gallring med golv och tak (ediel_retention_bounds). Golv: minst två
-- mätperioder om 28 dagar plus granskning. Tak: drygt ett år.
INSERT INTO public.ediel_retention_bounds (retention_class, floor_days, ceiling_days, basis) VALUES
  ('ediel_rule_log_measurements', 90, 400,
   'Mätning av regler i läget logg utan payload och personuppgifter. Golv: underlag för omslag till aktiv. Tak: drygt ett år.');

CREATE OR REPLACE FUNCTION public.gridex_purge_ediel_operational_logs_v1(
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
  ELSIF p_retention_class = 'ediel_rule_log_measurements' THEN
    DELETE FROM public.ediel_rule_log_measurements WHERE measured_at < p_now - make_interval(days => v_days);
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
