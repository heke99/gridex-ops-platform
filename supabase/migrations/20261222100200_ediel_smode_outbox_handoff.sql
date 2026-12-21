-- R44.3 rad 128, 145 och 298 (J10, D43.1, R21) samt 146–148: S-läge del 3.
-- 1. Överlämning från S-köposten till befintlig Ediel-utkorg (public.ediel_outbox).
--    Ordningen i lib/ediel/energySharing/sMode.ts (handOffSModeRequestToOutbox):
--      a) gridex_ediel_smode_outbox_claim_v1 – datumgräns 2027-04-01 00:00
--         Europe/Stockholm och bolagets aktiveringsbevis (gridex_ediel_smode_require_v1),
--         köposten 'ready' och ett förberett utgående PRODAT Z13-meddelande i samma
--         bolag och miljö som inte är bundet till någon annan köpost. Detta är
--         sändningsreservationen: under låset per motpart och kund prövas F302 och
--         21-dagarsregeln på nytt (en annan reserverad eller skickad, ej godkänd begäran
--         räknas); en spärrad post blir 'held' och reserveras inte. Returnerar beviset.
--      b) den befintliga förmågespärren (resolveCanonicalEdielPolicy med
--         capabilityActivation ur beviset); avslag stoppar före utkorgen.
--      c) befintlig createOutboxItem med lock_key = köpostens queue_key (unik i
--         ediel_outbox_lock_key_uidx), vilket gör överlämningen idempotent per köpost.
--      d) gridex_ediel_smode_outbox_confirm_v1 – utkorgsraden måste tillhöra samma bolag,
--         miljö, meddelande och könyckel; först då blir köposten 'sent'.
--    Den tidigare gridex_ediel_smode_mark_sent_v1 finns inte längre (20261222100000),
--    så ingen väg till 'sent' går förbi förmågespärren.
-- 2. Ett S-svar (Z14S, Z14N, Z15S) som granskaren skickar till utredning sparas som
--    händelse (gridex_ediel_smode_record_review_hold_v1), idempotent per källreferens.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.ediel_energy_sharing_s_requests
  ADD COLUMN outbox_message_id uuid REFERENCES public.ediel_messages(id) ON DELETE RESTRICT,
  ADD COLUMN outbox_item_id uuid REFERENCES public.ediel_outbox(id) ON DELETE RESTRICT,
  ADD COLUMN handed_off_at timestamptz,
  ADD COLUMN reserved_at timestamptz,
  ADD CONSTRAINT ediel_energy_sharing_s_requests_reserved CHECK ((outbox_message_id IS NULL) = (reserved_at IS NULL)),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_outbox CHECK ((outbox_item_id IS NULL) = (handed_off_at IS NULL)
    AND (outbox_item_id IS NULL OR outbox_message_id IS NOT NULL)
    AND (status <> 'held' OR outbox_message_id IS NULL)
    AND (sent_at IS NULL OR outbox_item_id IS NOT NULL)),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_outbox_message_key UNIQUE (company_id, outbox_message_id),
  ADD CONSTRAINT ediel_energy_sharing_s_requests_outbox_item_key UNIQUE (company_id, outbox_item_id);

-- 21-dagarsprövningen med reservationen: en reserverad post räknas från reservationsdagen,
-- och ett meddelande som är bundet till en köpost räknas genom köposten (ett godkänt S-svar
-- släpper det alltså). Övrigt som i 20261222100000.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_repeat_until_v1(
  p_company_id uuid, p_environment text, p_counterpart text, p_customer_id uuid, p_exclude uuid
) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT max(x.day) + 21 FROM (
    SELECT (coalesce(r.sent_at, r.reserved_at) AT TIME ZONE 'Europe/Stockholm')::date AS day
      FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.counterpart = p_counterpart
        AND r.customer_id = p_customer_id AND r.id IS DISTINCT FROM p_exclude
        AND (r.status IN ('sent', 'denied') OR (r.status = 'ready' AND r.reserved_at IS NOT NULL))
    UNION ALL
    SELECT (m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date FROM public.ediel_messages m
      WHERE m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
        AND m.message_family = 'PRODAT' AND m.message_code = 'Z13' AND m.customer_id = p_customer_id
        AND m.receiver_ediel_id = p_counterpart AND m.message_sent_at IS NOT NULL
        AND m.parsed_payload->>'requestedCapability' = 'energy_sharing'
        AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b
          WHERE b.company_id = m.company_id AND b.outbox_message_id = m.id)
  ) x
$$;

CREATE FUNCTION public.gridex_ediel_smode_outbox_claim_v1(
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
  PERFORM 1 FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z13'
      AND m.status IN ('draft', 'prepared', 'queued')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_message_invalid' USING ERRCODE = '42501'; END IF;
  IF v_row.outbox_message_id IS NULL THEN
    IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b
        WHERE b.company_id = p_company_id AND b.outbox_message_id = p_message_id AND b.id <> v_row.id) THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END IF;
    -- Sändningsreservationen prövar F302 och 21-dagarsregeln på nytt.
    IF substr(v_row.requested_start, 1, 8) < to_char(v_day, 'YYYYMMDD') THEN
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = 'retroactive_sak_s07', hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    ELSE
      v_until := public.gridex_ediel_smode_repeat_until_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id, v_row.id);
      IF v_until > v_day THEN
        UPDATE public.ediel_energy_sharing_s_requests r SET status = 'held', hold_reason = 'repeat_21_days', hold_until = v_until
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

CREATE FUNCTION public.gridex_ediel_smode_outbox_confirm_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_outbox_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.outbox_item_id IS NOT NULL THEN
    IF v_row.outbox_item_id = p_outbox_id THEN RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row)); END IF;
    RAISE EXCEPTION 'ediel_smode_outbox_item_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_row.status <> 'ready' OR v_row.outbox_message_id IS NULL THEN
    RAISE EXCEPTION 'ediel_smode_request_not_claimed' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.ediel_outbox o
    WHERE o.id = p_outbox_id AND o.company_id = p_company_id AND o.environment = p_environment
      AND o.ediel_message_id = v_row.outbox_message_id AND o.lock_key = v_row.queue_key
      AND o.message_family = 'PRODAT' AND o.message_code = 'Z13' AND o.status IN ('prepared', 'queued', 'sending', 'sent')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_item_invalid' USING ERRCODE = '42501'; END IF;
  UPDATE public.ediel_energy_sharing_s_requests r SET status = 'sent', sent_at = v_now, outbox_item_id = p_outbox_id, handed_off_at = v_now
    WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'sent', 'outbox_item', p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'sent', 'request', to_jsonb(v_row));
END;
$$;

-- Granskarens utredning av ett inkommande S-svar sparas; ingen annan rad ändras.
CREATE FUNCTION public.gridex_ediel_smode_record_review_hold_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_profile text, p_source_reference text,
  p_fields jsonb, p_review_reason text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_event public.ediel_energy_sharing_s_events%ROWTYPE;
  v_request uuid;
  v_relation uuid;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_profile IS NULL OR p_profile NOT IN ('Z14S', 'Z14N', 'Z15S')
     OR p_source_reference IS NULL OR p_source_reference !~ '^[^[:cntrl:]]{1,200}$'
     OR p_review_reason IS NULL OR p_review_reason !~ '^[A-Za-z0-9._-]{1,40}$'
     OR p_fields IS NULL OR jsonb_typeof(p_fields) <> 'object' THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_event FROM public.ediel_energy_sharing_s_events e
    WHERE e.company_id = p_company_id AND e.environment = p_environment AND e.profile = p_profile
      AND e.source_reference = p_source_reference;
  IF FOUND THEN
    IF v_event.fields IS DISTINCT FROM p_fields THEN RAISE EXCEPTION 'ediel_smode_source_conflict' USING ERRCODE = '23505'; END IF;
    RETURN jsonb_build_object('result', 'duplicate', 'event', to_jsonb(v_event));
  END IF;
  -- Koppling endast inom samma bolag och miljö; annars sparas händelsen okopplad.
  IF p_profile = 'Z15S' THEN
    SELECT x.id, x.request_id INTO v_relation, v_request FROM public.ediel_energy_sharing_s_relations x
      WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.permission_ref = p_fields->>'325';
  ELSE
    SELECT r.id INTO v_request FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = p_fields->>'226';
  END IF;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason,
    source_reference, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_request, v_relation, p_profile, 'investigate', 'review:' || p_review_reason,
    p_source_reference, p_fields, p_actor_user_id, v_now)
  RETURNING * INTO v_event;
  RETURN jsonb_build_object('result', 'investigate', 'event', to_jsonb(v_event), 'grantAccess', false);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_outbox_confirm_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_record_review_hold_v1(uuid, uuid, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_outbox_claim_v1(uuid, uuid, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_outbox_confirm_v1(uuid, uuid, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_record_review_hold_v1(uuid, uuid, text, text, text, jsonb, text) TO service_role;
