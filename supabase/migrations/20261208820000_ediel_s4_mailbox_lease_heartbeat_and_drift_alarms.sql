-- Rättningsplan 2026-12-07, steg 4 spår C (drift som tål deploy).
-- 1) Brevlådans lease får ett hjärtslag. Leasen är kortare än cronens
--    maxDuration och förnyas i lock_heartbeat_at, så att en avbruten körning
--    släpper brevlådan inom en lease. locked_at ändras inte av hjärtslaget,
--    eftersom befintliga RPC:er binder anspråket till exakt locked_at.
-- 2) Driftlarm: en öppen larmpost per (bolag, miljö, slag, nyckel). Bolagets
--    larm läses med bolagets RLS; plattformslarm (company_id null, delad
--    brevlåda och cron) läses bara av plattformsadmin. Bara service_role skriver,
--    via funktioner med SECURITY INVOKER och låst search_path.

ALTER TABLE public.ediel_mailboxes
  ADD COLUMN IF NOT EXISTS lock_heartbeat_at timestamptz;

COMMENT ON COLUMN public.ediel_mailboxes.lock_heartbeat_at IS
  'Senaste hjärtslag för pågående pollningslease (locked_by/locked_at). Leasen är levande medan greatest(locked_at, lock_heartbeat_at) är yngre än leasetiden.';

CREATE TABLE public.ediel_drift_alarms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  alarm_kind text NOT NULL CHECK (alarm_kind IN (
    'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio'
  )),
  alarm_key text NOT NULL CHECK (length(alarm_key) BETWEEN 1 AND 200),
  severity text NOT NULL CHECK (severity IN ('warning', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 500),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  first_raised_at timestamptz NOT NULL DEFAULT now(),
  last_raised_at timestamptz NOT NULL DEFAULT now(),
  raise_count integer NOT NULL DEFAULT 1 CHECK (raise_count >= 1),
  resolved_at timestamptz,
  CONSTRAINT ediel_drift_alarms_resolution CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);

CREATE UNIQUE INDEX ediel_drift_alarms_one_open
  ON public.ediel_drift_alarms (
    coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), environment, alarm_kind, alarm_key
  ) WHERE status = 'open';
CREATE INDEX ediel_drift_alarms_company_open
  ON public.ediel_drift_alarms (company_id, status, last_raised_at DESC);

ALTER TABLE public.ediel_drift_alarms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_drift_alarms FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_drift_alarms FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ediel_drift_alarms TO authenticated;
GRANT ALL ON public.ediel_drift_alarms TO service_role;

CREATE POLICY ediel_drift_alarms_company_read ON public.ediel_drift_alarms
  FOR SELECT TO authenticated
  USING (
    (company_id IS NOT NULL AND (SELECT public.gridex_can_read_company(company_id)))
    OR (SELECT public.gridex_user_is_platform_admin())
  );
CREATE POLICY ediel_drift_alarms_service_role_all ON public.ediel_drift_alarms
  FOR ALL TO service_role USING (true) WITH CHECK (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT.
-- Plattformslarm (company_id null) når bara plattformsadmin.
CREATE POLICY ediel_drift_alarms_company_guard ON public.ediel_drift_alarms
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    (company_id IS NOT NULL AND (SELECT public.gridex_can_read_company(company_id)))
    OR (SELECT public.gridex_user_is_platform_admin())
  )
  WITH CHECK (
    (company_id IS NOT NULL AND (SELECT public.gridex_can_read_company(company_id)))
    OR (SELECT public.gridex_user_is_platform_admin())
  );
-- Klassning (F-6): bolagets larm har company_id; plattformslarm saknar bolag.
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_drift_alarms', 'mixed', 'Driftlarm för Ediel: bolagets larm (company_id satt, RLS per bolag) och plattformslarm för cron, delad brevlåda och ännu ej bolagsbunden inkommande kö.',
  'NULL = plattformslarm (cron_missed, poll_failed, queue_growing) utan ägande bolag; läses bara av plattformsadmin. Funktionen som höjer larm avvisar NULL för övriga larmslag.', 'migration:20261208820000')
ON CONFLICT (table_name) DO NOTHING;

-- Höjer eller förnyar ett öppet larm. Returnerar 'created' eller 'existing'.
CREATE FUNCTION public.gridex_raise_ediel_drift_alarm_v1(
  p_company_id uuid, p_environment text, p_alarm_kind text, p_alarm_key text,
  p_severity text, p_summary text, p_details jsonb, p_raised_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_environment IS NULL OR p_alarm_kind IS NULL OR p_alarm_key IS NULL OR p_raised_at IS NULL THEN
    RAISE EXCEPTION 'ediel_drift_alarm_input_required' USING ERRCODE = '22023';
  END IF;
  -- Larm om bolagets meddelanden får aldrig bli plattformslarm: bara cron, delad
  -- brevlåda och den ännu ej bolagsbundna inkommande kön saknar bolag.
  IF p_company_id IS NULL AND p_alarm_kind NOT IN ('cron_missed', 'poll_failed', 'queue_growing') THEN
    RAISE EXCEPTION 'ediel_drift_alarm_company_required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ediel_drift_alarms a
     SET last_raised_at = greatest(a.last_raised_at, p_raised_at),
         raise_count = a.raise_count + 1,
         severity = p_severity,
         summary = p_summary,
         details = coalesce(p_details, '{}'::jsonb)
   WHERE a.status = 'open'
     AND a.company_id IS NOT DISTINCT FROM p_company_id
     AND a.environment = p_environment AND a.alarm_kind = p_alarm_kind AND a.alarm_key = p_alarm_key
  RETURNING a.id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN 'existing'; END IF;
  INSERT INTO public.ediel_drift_alarms
    (company_id, environment, alarm_kind, alarm_key, severity, summary, details, first_raised_at, last_raised_at)
  VALUES (p_company_id, p_environment, p_alarm_kind, p_alarm_key, p_severity, p_summary,
          coalesce(p_details, '{}'::jsonb), p_raised_at, p_raised_at)
  ON CONFLICT DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'created' ELSE 'existing' END;
END;
$$;

-- Stänger öppna larm av ett slag som inte längre gäller. p_active_keys är
-- '<company_id eller platform>|<alarm_key>' för larm som fortfarande gäller.
CREATE FUNCTION public.gridex_resolve_ediel_drift_alarms_v1(
  p_environment text, p_alarm_kind text, p_active_keys text[], p_resolved_at timestamptz
) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.ediel_drift_alarms a
     SET status = 'resolved', resolved_at = p_resolved_at
   WHERE a.status = 'open' AND a.environment = p_environment AND a.alarm_kind = p_alarm_kind
     AND NOT ((coalesce(a.company_id::text, 'platform') || '|' || a.alarm_key) = ANY (coalesce(p_active_keys, ARRAY[]::text[])));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_raise_ediel_drift_alarm_v1(uuid, text, text, text, text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_resolve_ediel_drift_alarms_v1(text, text, text[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_raise_ediel_drift_alarm_v1(uuid, text, text, text, text, text, jsonb, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_resolve_ediel_drift_alarms_v1(text, text, text[], timestamptz) TO service_role;
