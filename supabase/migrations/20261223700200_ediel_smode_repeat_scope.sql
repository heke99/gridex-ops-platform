-- 21-dagarsregeln för Z13S enligt källan (regel Z13-UPPREPNING-FRIST; R44.3 rad 298 / R21).
-- Källor: Elmarknadshandboken 26B s. 202 §11.3.4–11.3.6 ("PRODAT Z13 som tidigare inte godkänts av
-- elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berättigad part"; "Ny Z13
-- när inga tillkommande anläggningar finns → Z14N A13"; tillkommande anläggningar får begäras
-- direkt) och beslut Svk18 (BESLUTSTABELL_v54: tre veckor från att Z13 inkommit till nätet, samma
-- veckodag tre veckor senare är sista dag i perioden; Z13 2026-12-01 → ny Z13 2026-12-22 inom
-- perioden, 2026-12-23 tillåten; gäller aktivt eller passivt ej godkänd Z13, även efter Z14N A13;
-- Gridex sändtid är uppskattad startpunkt när nätets mottagningstid saknas).
--
-- Tidigare räknade S-läget varje energidelnings-Z13 för motpart och kund, också godkända, och
-- släppte dag D+21. Nu:
--   * en tidigare begäran räknas bara om den inte är godkänd: nekad (aktivt eller passivt) spärrar
--     till och med D+21 och ny begäran tillåts från D+22 (Svk18); godkänd spärrar inte;
--   * obesvarad begäran inom sin egen period: källan säger inte om en ny begäran får sändas (D03:
--     passivt nej fastställs inte före periodens slut). Posten hålls för en person
--     ('repeat_answer_pending'). Kommer svaret avgörs den på nytt (godkänd → fri, nekad → till D+22),
--     och när perioden gått ut är den fri. Personen kan dra tillbaka posten eller släppa den; ett
--     släpp gäller bara obesvarade, aldrig nekade begäranden;
--   * nyckeln är bolag, miljö, motpart (F208), kund och anläggning: en tidigare begäran räknas bara
--     när den gäller någon av ärendets anläggningar (ärendets punkt och ärendepunkter). Källan
--     nämner bara tillkommande anläggningar som skäl till ny begäran; profil (Z13V/Z13VH/Z13S),
--     undertyp (S17/S19), ändamål, avtal (F261) och frekvens skiljer inte. Alla utgående Z13 räknas
--     (S-poster, V-flödets tillstånd och övriga Z13 till motparten för kunden); en Z13 vars utfall
--     inte går att avgöra hålls för en person;
--   * startpunkten är Gridex sändtid (S-post: sänd eller reserverad), som svensk kalenderdag.
-- Låset per motpart och kund (gridex_ediel_smode_repeat_lock_v1) och låsordningen är oförändrade.
-- 20261222100000–20261222100500 är tillämpade och skrivs aldrig om; filen är idempotent.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.ediel_energy_sharing_s_requests
  ADD COLUMN IF NOT EXISTS repeat_decision text,
  ADD COLUMN IF NOT EXISTS repeat_decision_ref text,
  ADD COLUMN IF NOT EXISTS repeat_decided_by uuid,
  ADD COLUMN IF NOT EXISTS repeat_decided_at timestamptz;
ALTER TABLE public.ediel_energy_sharing_s_requests
  DROP CONSTRAINT IF EXISTS ediel_energy_sharing_s_requests_hold_reason_check,
  DROP CONSTRAINT IF EXISTS ediel_energy_sharing_s_requests_hold,
  DROP CONSTRAINT IF EXISTS ediel_energy_sharing_s_requests_retro,
  DROP CONSTRAINT IF EXISTS ediel_energy_sharing_s_requests_repeat_decision;
ALTER TABLE public.ediel_energy_sharing_s_requests
  ADD CONSTRAINT ediel_energy_sharing_s_requests_hold_reason_check
    CHECK (hold_reason IN ('repeat_21_days', 'repeat_answer_pending', 'retroactive_sak_s07')),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_hold CHECK ((status = 'held') = (hold_reason IS NOT NULL)
    AND (hold_until IS NOT NULL) = (hold_reason IN ('repeat_21_days', 'repeat_answer_pending'))),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_retro CHECK ((retro_decision IS NULL) = (retro_decision_ref IS NULL)
    AND (retro_decision IS NULL) = (retro_decided_by IS NULL) AND (retro_decision IS NULL) = (retro_decided_at IS NULL)
    AND (status <> 'withdrawn' OR retro_decision = 'rejected' OR repeat_decision = 'withdraw')
    AND (retro_decision IS DISTINCT FROM 'rejected' OR status = 'withdrawn')),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_repeat_decision CHECK (
    (repeat_decision IS NULL OR repeat_decision IN ('release', 'withdraw'))
    AND (repeat_decision_ref IS NULL OR (repeat_decision_ref ~ '^[^[:cntrl:]]{1,200}$' AND repeat_decision_ref = btrim(repeat_decision_ref)))
    AND (repeat_decision IS NULL) = (repeat_decision_ref IS NULL)
    AND (repeat_decision IS NULL) = (repeat_decided_by IS NULL) AND (repeat_decision IS NULL) = (repeat_decided_at IS NULL)
    AND (repeat_decision IS DISTINCT FROM 'withdraw' OR status = 'withdrawn'));

-- Ärendets anläggningar (normaliserade): ärendets punkt och ärendepunkterna.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_case_points_v1(p_company_id uuid, p_case_id uuid) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(array_agg(DISTINCT s.p ORDER BY s.p) FILTER (WHERE s.p IS NOT NULL), '{}'::text[]) FROM (
    SELECT public.gridex_normalize_metering_point_id(c.metering_point_id) AS p FROM public.energy_sharing_cases c
      WHERE c.company_id = p_company_id AND c.id = p_case_id
    UNION ALL
    SELECT public.gridex_normalize_metering_point_id(x.metering_point_id) FROM public.energy_sharing_case_points x
      WHERE x.company_id = p_company_id AND x.case_id = p_case_id
  ) s
$$;

-- Tidigare utgående Z13 till motparten för kunden och någon av anläggningarna vars period inte har
-- gått ut (D + 22 > p_day). kind: approved, denied, pending (obesvarad) eller unknown (utfallet går
-- inte att avgöra). p_exclude är posten som prövas.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_repeat_blockers_v1(
  p_company_id uuid, p_environment text, p_counterpart text, p_customer_id uuid, p_points text[], p_exclude uuid, p_day date
) RETURNS TABLE (source text, source_id uuid, anchor_day date, kind text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT b.source, b.source_id, b.anchor_day, b.kind FROM (
    SELECT 's_request'::text AS source, r.id AS source_id,
      (coalesce(r.sent_at, r.reserved_at) AT TIME ZONE 'Europe/Stockholm')::date AS anchor_day,
      CASE r.status WHEN 'approved' THEN 'approved' WHEN 'denied' THEN 'denied' ELSE 'pending' END AS kind
      FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.counterpart = p_counterpart
        AND r.customer_id = p_customer_id AND r.id IS DISTINCT FROM p_exclude
        AND (r.status IN ('sent', 'approved', 'denied') OR (r.status = 'ready' AND r.reserved_at IS NOT NULL))
        AND public.gridex_ediel_smode_case_points_v1(r.company_id, r.case_id) && p_points
    UNION ALL
    SELECT 'metering_permission', p.id, (m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date,
      CASE WHEN p.status IN ('approved', 'active', 'ended') THEN 'approved'
           WHEN p.status IN ('rejected_active', 'rejected_passive_timeout') THEN 'denied'
           WHEN p.status IN ('z13_sent', 'waiting_for_customer_approval') THEN 'pending'
           ELSE 'unknown' END
      FROM public.metering_permissions p
      JOIN public.ediel_messages m ON m.id = p.outbound_z13_message_id AND m.company_id = p.company_id
      WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND m.environment = p_environment
        AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z13'
        AND m.receiver_ediel_id = p_counterpart AND m.message_sent_at IS NOT NULL
        AND (p.metering_point_id IS NULL OR EXISTS (SELECT FROM public.metering_points mp
          WHERE mp.id = p.metering_point_id AND mp.normalized_metering_point_id = ANY (p_points)))
        AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests x
          WHERE x.company_id = m.company_id AND x.outbox_message_id = m.id)
    UNION ALL
    SELECT 'message', m.id, (m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date, 'unknown'
      FROM public.ediel_messages m
      WHERE m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
        AND m.message_family = 'PRODAT' AND m.message_code = 'Z13' AND m.customer_id = p_customer_id
        AND m.receiver_ediel_id = p_counterpart AND m.message_sent_at IS NOT NULL
        AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests x
          WHERE x.company_id = m.company_id AND x.outbox_message_id = m.id)
        AND NOT EXISTS (SELECT FROM public.metering_permissions q
          WHERE q.company_id = m.company_id AND q.outbound_z13_message_id = m.id)
  ) b
  WHERE b.anchor_day + 22 > p_day
$$;

-- Spärren för en post vid dagen: (NULL, NULL) när den är fri, annars skäl och första tillåtna dag.
-- Ett registrerat personsläpp ('release') bortser från obesvarade, aldrig från nekade.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_repeat_hold_v1(p_row public.ediel_energy_sharing_s_requests, p_day date)
    RETURNS TABLE (hold_reason text, hold_until date)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN x.until IS NULL THEN NULL WHEN x.pending THEN 'repeat_answer_pending' ELSE 'repeat_21_days' END, x.until
  FROM (
    SELECT max(b.anchor_day + 22) AS until, coalesce(bool_or(b.kind IN ('pending', 'unknown')), false) AS pending
      FROM public.gridex_ediel_smode_repeat_blockers_v1(p_row.company_id, p_row.environment, p_row.counterpart, p_row.customer_id,
        public.gridex_ediel_smode_case_points_v1(p_row.company_id, p_row.case_id), p_row.id, p_day) b
      WHERE b.kind = 'denied' OR (b.kind IN ('pending', 'unknown') AND p_row.repeat_decision IS DISTINCT FROM 'release')
  ) x
$$;

-- Den äldre signaturen (20261222100200) beräknar nu samma spärr för en befintlig post.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_repeat_until_v1(
  p_company_id uuid, p_environment text, p_counterpart text, p_customer_id uuid, p_exclude uuid
) RETURNS date
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_reason text;
  v_until date;
BEGIN
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_exclude
      AND r.counterpart = p_counterpart AND r.customer_id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_repeat_scope_required' USING ERRCODE = '22023'; END IF;
  SELECT h.hold_reason, h.hold_until INTO v_reason, v_until
    FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date) h;
  RETURN v_until;
END;
$$;

-- Z13S från ett bekräftat delningsuppdrag till beständig köpost (som 20261222100000, med
-- 21-dagarsprövningen ovan).
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_case_id uuid, p_fields jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_probe public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_customer uuid;
  v_status text := 'ready';
  v_hold text;
  v_until date;
  f jsonb := p_fields;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF f IS NULL OR jsonb_typeof(f) <> 'object' OR p_case_id IS NULL
     OR EXISTS (SELECT FROM jsonb_each(f) e WHERE jsonb_typeof(e.value) <> 'string'
       OR e.value #>> '{}' !~ '^[^[:cntrl:]]{1,35}$' OR e.value #>> '{}' <> btrim(e.value #>> '{}')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' = 'S18' THEN
    RAISE EXCEPTION 'ediel_smode_history_is_not_s' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('207', '208', '217', '222', '223', '226', '261', '302', '321', '323', '506', '513')) THEN
    RAISE EXCEPTION 'ediel_smode_field_not_allowed' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' IS DISTINCT FROM 'S19' OR f->>'217' IS DISTINCT FROM 'Z04'
     OR coalesce(f->>'222', '') NOT IN ('D', 'W', 'M', 'Q', 'Y') OR f->>'506' IS DISTINCT FROM '8716867000030'
     OR coalesce(f->>'513', '') NOT IN ('E17', 'E18', 'E19') OR f->>'226' IS NULL OR f->>'208' IS NULL OR f->>'261' IS NULL
     OR (f ? '323' AND f->>'323' NOT IN ('B71', 'B72', 'B73', 'B74', 'B75', 'B76'))
     OR public.gridex_ediel_smode_minute_v1(f->>'302') IS NULL
     OR (f ? '321' AND (public.gridex_ediel_smode_minute_v1(f->>'321') IS NULL OR f->>'321' <= f->>'302')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'207' IS DISTINCT FROM v_activation.dgi_ediel_id OR f->>'208' = f->>'207' THEN
    RAISE EXCEPTION 'ediel_smode_parties_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT c.customer_id INTO v_customer FROM public.energy_sharing_cases c
    WHERE c.company_id = p_company_id AND c.id = p_case_id AND c.status = 'bekraftad' AND c.customer_id IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_smode_case_not_confirmed' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, f->>'208', v_customer);

  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = f->>'226' FOR UPDATE;
  IF FOUND THEN
    IF v_row.fields = f AND v_row.case_id = p_case_id THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_reference_conflict' USING ERRCODE = '23505';
  END IF;

  -- Retroaktiv start kräver separat prövning (Sak.S07) och släpps aldrig automatiskt.
  IF substr(f->>'302', 1, 8) < to_char(v_day, 'YYYYMMDD') THEN
    v_status := 'held'; v_hold := 'retroactive_sak_s07';
  ELSE
    v_probe.company_id := p_company_id; v_probe.environment := p_environment; v_probe.case_id := p_case_id;
    v_probe.counterpart := f->>'208'; v_probe.customer_id := v_customer;
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_probe, v_day) h;
    IF v_hold IS NOT NULL THEN v_status := 'held'; END IF;
  END IF;

  INSERT INTO public.ediel_energy_sharing_s_requests (company_id, environment, case_id, activation_id, reference, principal,
    counterpart, customer_id, agreement, requested_start, fixed_end, frequency, product, direction, measurement_method,
    customer_purpose, fields, queue_key, status, hold_reason, hold_until, prepared_at, prepared_by)
  VALUES (p_company_id, p_environment, p_case_id, v_activation.id, f->>'226', f->>'207', f->>'208', v_customer, f->>'261',
    f->>'302', f->>'321', f->>'222', f->>'506', f->>'513', f->>'217', f->>'323', f,
    'smode-z13s-' || encode(sha256(convert_to(p_company_id::text || '|' || p_environment || '|' || (f->>'226'), 'UTF8')), 'hex'),
    v_status, v_hold, v_until, v_now, p_actor_user_id)
  RETURNING * INTO v_row;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S', v_status, v_hold, f, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'created', 'request', to_jsonb(v_row));
END;
$$;

-- Släpper spärrade poster vars läge har avgjorts, en i taget per motpart och kund och efter ny
-- prövning. 'repeat_21_days' prövas från sin dag; 'repeat_answer_pending' vid varje körning (svaret
-- kan ha kommit). En redan fri, ännu ej reserverad post för samma anläggning gör att posten väntar.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_release_holds_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_candidate record;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_hold text;
  v_until date;
  v_count integer := 0;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  FOR v_candidate IN SELECT r.id, r.counterpart, r.customer_id FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.status = 'held'
        AND (r.hold_reason = 'repeat_answer_pending' OR (r.hold_reason = 'repeat_21_days' AND r.hold_until <= v_day))
      ORDER BY r.prepared_at, r.id LOOP
    PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_candidate.counterpart, v_candidate.customer_id);
    SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.id = v_candidate.id AND r.status = 'held'
        AND (r.hold_reason = 'repeat_answer_pending' OR (r.hold_reason = 'repeat_21_days' AND r.hold_until <= v_day)) FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests o
      WHERE o.company_id = p_company_id AND o.environment = p_environment AND o.counterpart = v_row.counterpart
        AND o.customer_id = v_row.customer_id AND o.id <> v_row.id AND o.status = 'ready'
        AND public.gridex_ediel_smode_case_points_v1(o.company_id, o.case_id)
          && public.gridex_ediel_smode_case_points_v1(v_row.company_id, v_row.case_id));
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    IF v_hold IS NOT NULL THEN
      CONTINUE WHEN v_hold = v_row.hold_reason AND v_until = v_row.hold_until;
      UPDATE public.ediel_energy_sharing_s_requests r SET hold_reason = v_hold, hold_until = v_until
        WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'held', v_hold, p_actor_user_id, v_now);
    ELSE
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'ready', hold_reason = NULL, hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'released', v_row.hold_reason, p_actor_user_id, v_now);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- Personens beslut för en post som hålls för obesvarad tidigare begäran: 'withdraw' avslutar posten
-- (skickas aldrig), 'release' bortser från obesvarade begäranden; en nekad begäran spärrar ändå.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_decide_repeat_hold_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_decision text, p_decision_ref text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_hold text;
  v_until date;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_decision IS NULL OR p_decision NOT IN ('release', 'withdraw')
     OR p_decision_ref IS NULL OR p_decision_ref !~ '^[^[:cntrl:]]{1,200}$' OR p_decision_ref <> btrim(p_decision_ref) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.repeat_decision IS NOT NULL THEN
    IF v_row.repeat_decision = p_decision AND v_row.repeat_decision_ref = p_decision_ref THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_repeat_already_decided' USING ERRCODE = '55000';
  END IF;
  IF v_row.status <> 'held' OR v_row.hold_reason IS DISTINCT FROM 'repeat_answer_pending' THEN
    RAISE EXCEPTION 'ediel_smode_repeat_not_held_for_person' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'withdraw' THEN
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'withdrawn', hold_reason = NULL, hold_until = NULL,
      repeat_decision = 'withdraw', repeat_decision_ref = p_decision_ref, repeat_decided_by = p_actor_user_id, repeat_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  ELSE
    v_row.repeat_decision := 'release';
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    UPDATE public.ediel_energy_sharing_s_requests r
      SET status = CASE WHEN v_hold IS NULL THEN 'ready' ELSE 'held' END, hold_reason = v_hold, hold_until = v_until,
          repeat_decision = 'release', repeat_decision_ref = p_decision_ref, repeat_decided_by = p_actor_user_id, repeat_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S',
    CASE v_row.status WHEN 'ready' THEN 'released' WHEN 'held' THEN 'held' ELSE 'recorded' END,
    'repeat_person:' || p_decision, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', p_decision, 'request', to_jsonb(v_row));
END;
$$;

-- Sak.S07-beslutet (20261222100400) med 21-dagarsprövningen ovan.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_decision text, p_decision_ref text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_hold text;
  v_until date;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected')
     OR p_decision_ref IS NULL OR p_decision_ref !~ '^[^[:cntrl:]]{1,200}$' OR p_decision_ref <> btrim(p_decision_ref) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.retro_decision IS NOT NULL THEN
    IF v_row.retro_decision = p_decision AND v_row.retro_decision_ref = p_decision_ref THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_retroactive_already_decided' USING ERRCODE = '55000';
  END IF;
  IF v_row.status <> 'held' OR v_row.hold_reason IS DISTINCT FROM 'retroactive_sak_s07' THEN
    RAISE EXCEPTION 'ediel_smode_retroactive_not_held' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'rejected' THEN
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'withdrawn', hold_reason = NULL, hold_until = NULL,
      retro_decision = 'rejected', retro_decision_ref = p_decision_ref, retro_decided_by = p_actor_user_id, retro_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  ELSE
    SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
    UPDATE public.ediel_energy_sharing_s_requests r
      SET status = CASE WHEN v_hold IS NULL THEN 'ready' ELSE 'held' END, hold_reason = v_hold, hold_until = v_until,
          retro_decision = 'approved', retro_decision_ref = p_decision_ref, retro_decided_by = p_actor_user_id, retro_decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, source_reference, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S',
    CASE WHEN v_row.status = 'ready' THEN 'released' WHEN v_row.status = 'held' THEN 'held' ELSE 'recorded' END,
    'retroactive_decision:' || p_decision, NULL, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', p_decision, 'request', to_jsonb(v_row));
END;
$$;

-- Sändningsreservationen (20261223700000) med 21-dagarsprövningen ovan; övrigt oförändrat.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_outbox_claim_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_message_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_message public.ediel_messages%ROWTYPE;
  v_hold text;
  v_until date;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Låset före radlåset (samma ordning som i 20261222100000); motpart och kund ändras aldrig.
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF v_row.outbox_message_id IS NOT NULL AND v_row.outbox_message_id IS DISTINCT FROM p_message_id THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_row.status IN ('sent', 'approved', 'denied') THEN
    RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
  END IF;
  IF v_row.status <> 'ready' THEN RAISE EXCEPTION 'ediel_smode_request_not_ready' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_message FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z13'
      AND m.status IN ('draft', 'prepared', 'queued')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_message_invalid' USING ERRCODE = '42501'; END IF;
  IF NOT public.gridex_ediel_smode_z13s_message_matches_v1(v_message, v_row) THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_row.outbox_message_id IS NULL THEN
    IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b
        WHERE b.company_id = p_company_id AND b.outbox_message_id = p_message_id AND b.id <> v_row.id) THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END IF;
    -- Sändningsreservationen prövar F302 och 21-dagarsregeln på nytt. En bakåtdaterad start
    -- (Sak.S07) passerar bara med handläggarens registrerade godkännande för just denna post.
    IF substr(v_row.requested_start, 1, 8) < to_char(v_day, 'YYYYMMDD') AND v_row.retro_decision IS DISTINCT FROM 'approved' THEN
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = 'retroactive_sak_s07', hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    ELSE
      SELECT h.hold_reason, h.hold_until INTO v_hold, v_until FROM public.gridex_ediel_smode_repeat_hold_v1(v_row, v_day) h;
      IF v_hold IS NOT NULL THEN
        UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = v_hold, hold_until = v_until
          WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
      END IF;
    END IF;
    IF v_row.status = 'held' THEN
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'held', v_row.hold_reason, p_actor_user_id, v_now);
      RETURN jsonb_build_object('result', 'held', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
    END IF;
    BEGIN
      UPDATE public.ediel_energy_sharing_s_requests r SET outbox_message_id = p_message_id, reserved_at = v_now
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END;
    INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
    VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'claimed', 'outbox_message', p_actor_user_id, v_now);
  END IF;
  RETURN jsonb_build_object('result', 'claimed', 'request', to_jsonb(v_row), 'activation', to_jsonb(v_activation));
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_case_points_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_repeat_blockers_v1(uuid, text, text, uuid, text[], uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_repeat_hold_v1(public.ediel_energy_sharing_s_requests, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_repeat_until_v1(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_release_holds_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_decide_repeat_hold_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(uuid, uuid, text, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_release_holds_v1(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_decide_repeat_hold_v1(uuid, uuid, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) TO service_role;
