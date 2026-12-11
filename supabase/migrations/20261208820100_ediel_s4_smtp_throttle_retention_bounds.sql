-- Rättningsplan 2026-12-07, steg 4 spår C (fortsättning).
-- 1) SMTP-strypning per bolag × motpart × miljö: en token-bucket i databasen så
--    att alla serverlösa arbetare delar samma budget. Gränserna är konfiguration,
--    inte kod (ägarbeslut 2026-12-10): plattformens standard är 60 i följd och
--    30 per minut; bolaget kan ha en egen standard per miljö och en åsidosättning
--    per motpart, upp till skyddstaket 600/600. Ändring sker bara genom
--    adminåtgärden nedan och loggas med före- och efterläge.
--    En strypt sändning tappas aldrig och blir aldrig failed: den väntar en kort
--    stund (5–120 s) och tas sedan upp igen av den ordinarie kön.
--    Kvittenser (CONTRL, APERAK, UTILTS_ERR) tar aldrig token, så
--    30-minutersfristen hålls; det avgörs i applikationen före anropet och
--    bevakas av testet.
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

-- Bolagets gränser. counterparty NULL är bolagets standard för miljön; annars
-- en åsidosättning för just den motparten (samma nyckel som hinken).
CREATE TABLE public.ediel_smtp_throttle_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  counterparty text CHECK (counterparty IS NULL OR (length(counterparty) BETWEEN 1 AND 320 AND counterparty = lower(btrim(counterparty)))),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 600),
  refill_per_minute numeric NOT NULL CHECK (refill_per_minute >= 1 AND refill_per_minute <= 600),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX ediel_smtp_throttle_limits_scope_uidx
  ON public.ediel_smtp_throttle_limits (company_id, environment, coalesce(counterparty, ''));
ALTER TABLE public.ediel_smtp_throttle_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_smtp_throttle_limits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_smtp_throttle_limits FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_smtp_throttle_limits TO authenticated, service_role;
CREATE POLICY ediel_smtp_throttle_limits_company_read ON public.ediel_smtp_throttle_limits
  FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY ediel_smtp_throttle_limits_service_read ON public.ediel_smtp_throttle_limits
  FOR SELECT TO service_role USING (true);
-- Restriktivt bolagsskydd för alla kommandon (F-6). Klienter har bara SELECT;
-- skrivning sker endast i adminfunktionen nedan.
CREATE POLICY ediel_smtp_throttle_limits_company_guard ON public.ediel_smtp_throttle_limits
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id)))
  WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));

-- Väntan för en strypt outbox-post. Spärren nedan håller posten kvar i kön
-- tills not_before har passerat; därefter tas den upp som vanligt.
CREATE TABLE public.ediel_smtp_throttle_waits (
  outbox_id uuid PRIMARY KEY REFERENCES public.ediel_outbox(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  counterparty text NOT NULL CHECK (length(counterparty) BETWEEN 1 AND 320),
  not_before timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ediel_smtp_throttle_waits_company_idx ON public.ediel_smtp_throttle_waits (company_id, not_before);
ALTER TABLE public.ediel_smtp_throttle_waits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_smtp_throttle_waits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_smtp_throttle_waits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ediel_smtp_throttle_waits TO service_role;
CREATE POLICY ediel_smtp_throttle_waits_service_role_all ON public.ediel_smtp_throttle_waits
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Gällande gräns: motpartens åsidosättning, annars bolagets standard, annars
-- plattformens standard (60 i följd, 30 per minut).
CREATE FUNCTION public.gridex_ediel_smtp_throttle_limit_v1(p_company_id uuid, p_counterparty text, p_environment text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('capacity', l.capacity, 'refillPerMinute', l.refill_per_minute,
        'source', CASE WHEN l.counterparty IS NULL THEN 'company_default' ELSE 'counterparty_override' END)
       FROM public.ediel_smtp_throttle_limits l
      WHERE l.company_id = p_company_id AND l.environment = p_environment
        AND (l.counterparty IS NULL OR l.counterparty = lower(btrim(p_counterparty)))
      ORDER BY (l.counterparty IS NULL) LIMIT 1),
    jsonb_build_object('capacity', 60, 'refillPerMinute', 30, 'source', 'platform_default'))
$$;

-- Tar en token om det finns. Atomisk per hink (radlås). company_id är
-- obligatoriskt. Finns ingen token och p_outbox_id är satt registreras en kort
-- väntan för just den outbox-posten i samma bolag; svaret anger väntetiden.
CREATE FUNCTION public.gridex_take_ediel_smtp_token_v1(
  p_company_id uuid, p_counterparty text, p_environment text, p_outbox_id uuid, p_now timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_key text := lower(btrim(p_counterparty));
  v_limit jsonb;
  v_capacity integer;
  v_refill numeric;
  v_tokens numeric;
  v_refilled timestamptz;
  v_wait integer;
BEGIN
  IF p_company_id IS NULL OR nullif(v_key, '') IS NULL OR p_environment IS NULL
     OR p_environment NOT IN ('test', 'production') OR p_now IS NULL THEN
    RAISE EXCEPTION 'ediel_smtp_throttle_input_required' USING ERRCODE = '22023';
  END IF;
  v_limit := public.gridex_ediel_smtp_throttle_limit_v1(p_company_id, v_key, p_environment);
  v_capacity := (v_limit->>'capacity')::integer;
  v_refill := (v_limit->>'refillPerMinute')::numeric;
  INSERT INTO public.ediel_smtp_throttle_buckets (company_id, counterparty, environment, tokens, refilled_at)
  VALUES (p_company_id, v_key, p_environment, v_capacity, p_now)
  ON CONFLICT DO NOTHING;
  SELECT tokens, refilled_at INTO v_tokens, v_refilled
    FROM public.ediel_smtp_throttle_buckets
   WHERE company_id = p_company_id AND counterparty = v_key AND environment = p_environment
   FOR UPDATE;
  v_tokens := least(v_capacity::numeric,
    v_tokens + greatest(0, extract(epoch FROM (p_now - v_refilled)) / 60.0) * v_refill);
  IF v_tokens < 1 THEN
    UPDATE public.ediel_smtp_throttle_buckets SET tokens = v_tokens, refilled_at = greatest(v_refilled, p_now)
     WHERE company_id = p_company_id AND counterparty = v_key AND environment = p_environment;
    -- Tid till nästa token, minst 5 och högst 120 sekunder.
    v_wait := least(120, greatest(5, ceil((1 - v_tokens) / v_refill * 60.0)::integer));
    IF p_outbox_id IS NOT NULL THEN
      INSERT INTO public.ediel_smtp_throttle_waits (outbox_id, company_id, environment, counterparty, not_before)
      SELECT o.id, p_company_id, p_environment, v_key, p_now + make_interval(secs => v_wait)
        FROM public.ediel_outbox o WHERE o.id = p_outbox_id AND o.company_id = p_company_id
      ON CONFLICT (outbox_id) DO UPDATE SET not_before = EXCLUDED.not_before, counterparty = EXCLUDED.counterparty,
        environment = EXCLUDED.environment, recorded_at = clock_timestamp()
        WHERE public.ediel_smtp_throttle_waits.company_id = EXCLUDED.company_id;
    END IF;
    RETURN v_limit || jsonb_build_object('allowed', false, 'retryAfterSeconds', v_wait);
  END IF;
  UPDATE public.ediel_smtp_throttle_buckets SET tokens = v_tokens - 1, refilled_at = greatest(v_refilled, p_now)
   WHERE company_id = p_company_id AND counterparty = v_key AND environment = p_environment;
  IF p_outbox_id IS NOT NULL THEN
    DELETE FROM public.ediel_smtp_throttle_waits WHERE outbox_id = p_outbox_id AND company_id = p_company_id;
  END IF;
  RETURN v_limit || jsonb_build_object('allowed', true, 'retryAfterSeconds', 0);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smtp_throttle_limit_v1(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smtp_throttle_limit_v1(uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_take_ediel_smtp_token_v1(uuid, text, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_take_ediel_smtp_token_v1(uuid, text, text, uuid, timestamptz) TO service_role;

-- Spärr i kön: en strypt post tas inte upp (status sending) förrän väntan har
-- passerat. Raduppdateringen uteblir helt, så varken lås eller räknare ändras,
-- och posten ligger kvar som queued. Samma mönster som
-- gridex_ediel_transport.transient_refusal_outbox_fence_v1.
CREATE FUNCTION public.gridex_ediel_smtp_throttle_outbox_fence_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'sending' AND OLD.status IS DISTINCT FROM 'sending' AND EXISTS (
       SELECT FROM public.ediel_smtp_throttle_waits w
        WHERE w.outbox_id = OLD.id AND clock_timestamp() < w.not_before) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smtp_throttle_outbox_fence_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_smtp_throttle_outbox_fence BEFORE UPDATE OF status ON public.ediel_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_smtp_throttle_outbox_fence_v1();

-- Adminåtgärd: sätt eller ta bort bolagets standard (p_counterparty NULL) eller
-- en åsidosättning för en motpart. NULL i båda gränsvärdena tar bort raden så
-- att nästa nivå gäller. Före- och efterläge loggas i ediel_gate_admin_audit.
CREATE FUNCTION public.ediel_admin_set_smtp_throttle_limit_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_counterparty text,
  p_capacity integer, p_refill_per_minute numeric, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_key text := nullif(lower(btrim(coalesce(p_counterparty, ''))), ''); before_rows jsonb; after_rows jsonb;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR length(btrim(coalesce(p_reason, ''))) < 3 OR length(coalesce(v_key, 'x')) > 320
     OR (v_key IS NOT NULL AND v_key !~ '^(ediel|email):.+$')
     OR ((p_capacity IS NULL) <> (p_refill_per_minute IS NULL)) THEN
    RAISE EXCEPTION 'ediel_smtp_throttle_limit_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_capacity IS NOT NULL AND (p_capacity NOT BETWEEN 1 AND 600 OR p_refill_per_minute < 1 OR p_refill_per_minute > 600) THEN
    RAISE EXCEPTION 'ediel_smtp_throttle_limit_outside_bounds' USING ERRCODE = '22023',
      DETAIL = 'Tillåtet: 1–600 i följd och 1–600 per minut.';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'ediel_gate_admin_company_missing' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.id = p_actor_user_id AND u.user_status = 'active') THEN
    RAISE EXCEPTION 'ediel_smtp_throttle_limit_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ediel_smtp_throttle_limit|' || p_company_id::text || '|' || p_environment || '|' || coalesce(v_key, ''), 0));
  SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]') INTO before_rows FROM public.ediel_smtp_throttle_limits l
   WHERE l.company_id = p_company_id AND l.environment = p_environment AND l.counterparty IS NOT DISTINCT FROM v_key;
  DELETE FROM public.ediel_smtp_throttle_limits l
   WHERE l.company_id = p_company_id AND l.environment = p_environment AND l.counterparty IS NOT DISTINCT FROM v_key;
  IF p_capacity IS NOT NULL THEN
    INSERT INTO public.ediel_smtp_throttle_limits (company_id, environment, counterparty, capacity, refill_per_minute, updated_by)
    VALUES (p_company_id, p_environment, v_key, p_capacity, p_refill_per_minute, p_actor_user_id);
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]') INTO after_rows FROM public.ediel_smtp_throttle_limits l
   WHERE l.company_id = p_company_id AND l.environment = p_environment AND l.counterparty IS NOT DISTINCT FROM v_key;
  INSERT INTO public.ediel_gate_admin_audit (company_id, actor_user_id, action, reason, before_state, after_state)
  VALUES (p_company_id, p_actor_user_id, 'smtp_throttle_limit.set', btrim(p_reason), before_rows, after_rows);
  RETURN jsonb_build_object('companyId', p_company_id, 'environment', p_environment, 'counterparty', v_key,
    'effective', public.gridex_ediel_smtp_throttle_limit_v1(p_company_id, coalesce(v_key, 'ediel:-'), p_environment));
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_admin_set_smtp_throttle_limit_v1(uuid, uuid, text, text, integer, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_admin_set_smtp_throttle_limit_v1(uuid, uuid, text, text, integer, numeric, text) TO service_role;

ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check;
ALTER TABLE public.ediel_drift_alarms ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK (alarm_kind IN (
  'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio', 'smtp_from_fallback',
  -- Krypterad sändning stoppad efter CRL-tidsgränsen (A-CRL-HAMTNING, TR-09).
  'crl_send_stopped'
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
ALTER TABLE public.ediel_retention_bounds FORCE ROW LEVEL SECURITY;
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
-- Klassning (F-6). Hinkarna är per bolag och nås bara av service_role;
-- gallringsgränserna är en plattformskatalog utan bolag.
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ediel_smtp_throttle_limits', 'tenant', 'Bolagets gränser för SMTP-strypning per miljö och motpart; company_id NOT NULL, RLS per bolag, skrivs endast av adminfunktionen.', NULL, 'migration:20261208820100'),
  ('ediel_smtp_throttle_waits', 'tenant', 'Kort väntan för en strypt Ediel-outbox-post; company_id NOT NULL, endast service_role, stängd med behörigheter.', NULL, 'migration:20261208820100'),
  ('ediel_smtp_throttle_buckets', 'tenant', 'SMTP-strypningens token-hink per bolag, motpart och miljö; company_id NOT NULL, endast service_role, stängd med behörigheter.', NULL, 'migration:20261208820100'),
  ('ediel_retention_bounds', 'system', 'Plattformskatalog med golv och tak för gallring av Ediels driftloggar; ingen company_id, endast service_role SELECT, stängd med behörigheter.', NULL, 'migration:20261208820100')
ON CONFLICT (table_name) DO NOTHING;

REVOKE ALL ON FUNCTION public.gridex_purge_ediel_operational_logs_v1(text, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_ediel_operational_logs_v1(text, integer, timestamptz) TO service_role;
