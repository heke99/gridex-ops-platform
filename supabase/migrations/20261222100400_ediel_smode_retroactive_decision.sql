-- R44.3 rad 150 (D43.6, Sak.S07): handläggarens beslut om bakåtdaterad S19.
-- Källa (lib/ediel/operations/r443CaseGuide.ts, Sak.S07; ET09/ET10 §4.1, P27 s.18, 36, 123,
-- 139–140, H s.202): "Vid tidigare begärd start ska handläggaren utreda den särskilt. Ändra inte
-- indata eller undertyp." Källan anger ingen maximal retroaktivitet och inget generellt förbud;
-- beskedet för den berörda starten ska vara uttryckligt. Därför:
--   * gridex_ediel_smode_decide_retroactive_v1 tar bara en post som hålls för 'retroactive_sak_s07',
--     kräver en referens till det uttryckliga beskedet och ändrar varken fält eller undertyp;
--   * 'approved' släpper posten till 'ready' först efter ny 21-dagarsprövning under låset per
--     motpart och kund (annars 'held' repeat_21_days); 'rejected' avslutar posten ('withdrawn'),
--     den skickas aldrig;
--   * sändningsreservationen (gridex_ediel_smode_outbox_claim_v1) håller inte längre en
--     godkänd bakåtdaterad post för F302; datumgräns, bevis, förmågespärr och 21 dagar gäller som förut.
-- Ingen gräns för hur långt bakåt uppfinns.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.ediel_energy_sharing_s_requests
  DROP CONSTRAINT ediel_energy_sharing_s_requests_status_check,
  ADD CONSTRAINT ediel_energy_sharing_s_requests_status_check CHECK (status IN ('held', 'ready', 'sent', 'approved', 'denied', 'withdrawn')),
  ADD COLUMN retro_decision text CHECK (retro_decision IN ('approved', 'rejected')),
  ADD COLUMN retro_decision_ref text CHECK (retro_decision_ref ~ '^[^[:cntrl:]]{1,200}$' AND retro_decision_ref = btrim(retro_decision_ref)),
  ADD COLUMN retro_decided_by uuid,
  ADD COLUMN retro_decided_at timestamptz,
  ADD CONSTRAINT ediel_energy_sharing_s_requests_retro CHECK ((retro_decision IS NULL) = (retro_decision_ref IS NULL)
    AND (retro_decision IS NULL) = (retro_decided_by IS NULL) AND (retro_decision IS NULL) = (retro_decided_at IS NULL)
    AND (status <> 'withdrawn' OR retro_decision = 'rejected')
    AND (retro_decision IS DISTINCT FROM 'rejected' OR status = 'withdrawn'));

CREATE FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_decision text, p_decision_ref text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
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
  -- Samma låsordning som reservationen: låset per motpart och kund före radlåset.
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
    v_until := public.gridex_ediel_smode_repeat_until_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id, v_row.id);
    UPDATE public.ediel_energy_sharing_s_requests r
      SET status = CASE WHEN v_until > v_day THEN 'held' ELSE 'ready' END,
          hold_reason = CASE WHEN v_until > v_day THEN 'repeat_21_days' END,
          hold_until = CASE WHEN v_until > v_day THEN v_until END,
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
    -- Sändningsreservationen prövar F302 och 21-dagarsregeln på nytt. En bakåtdaterad start
    -- (Sak.S07) passerar bara med handläggarens registrerade godkännande för just denna post.
    IF substr(v_row.requested_start, 1, 8) < to_char(v_day, 'YYYYMMDD') AND v_row.retro_decision IS DISTINCT FROM 'approved' THEN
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

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) TO service_role;
