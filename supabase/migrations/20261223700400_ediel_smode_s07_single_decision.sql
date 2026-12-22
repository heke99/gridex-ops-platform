-- Sak.S07: ett beslut styr både regelprövningen och S-posten (granskning av delivery2, punkt 5).
-- Tidigare fanns två beslut: att avgöra regelprövningen (gridex_ediel_rule_review_act_v1, Sak.S07
-- sharing_start, 20261223200100) släppte inte den hållna Z13S-posten, och S-beslutet
-- (gridex_ediel_smode_decide_retroactive_v1) läste inte en öppen prövning. Nu:
--   * S-beslutet låser och avgör, i samma transaktion och med samma besked (referens), varje öppen
--     Sak.S07-prövning för samma fråga: postens egen (ärende:post) och ärendets anmälningsfråga med
--     samma begärda start. En redan avgjord prövning för posten måste ha samma referens;
--   * en Sak.S07-prövning för en fråga där en Z13S hålls för Sak.S07 kan inte avgöras på annat sätt
--     än genom S-beslutet (avgör posten, så avgörs prövningen); annars ändras ingenting;
--   * S-beslutet kräver dessutom prövningens behörighet (metering.write) när det avgör en prövning.
-- Källan kräver ett uttryckligt besked för den berörda starten (Sak.S07; ET09/ET10 §4.1); ingen
-- gräns för retroaktivitet uppfinns. 21-dagarsprövningen är den i 20261223700200.
-- 20261222100000–20261222100500 är tillämpade och skrivs aldrig om; filen är idempotent.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hålls en Z13S för Sak.S07 i samma fråga som prövningen? Returnerar postens id.
CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_s07_held_request_v1(p_review public.ediel_rule_reviews) RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT r.id FROM public.ediel_energy_sharing_s_requests r
   WHERE p_review.rule_id = 'Sak.S07' AND p_review.subject_type = 'sharing_start'
     AND r.company_id = p_review.company_id AND r.status = 'held' AND r.hold_reason = 'retroactive_sak_s07'
     AND r.case_id::text = pg_catalog.split_part(p_review.subject_key, ':', 1)
     AND (p_review.subject_key = r.case_id::text || ':' || r.id::text
       OR (p_review.subject_key = r.case_id::text AND p_review.locked_facts ->> 'requestedStart' = r.requested_start))
   ORDER BY r.prepared_at, r.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_s07_review_guard_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_request uuid;
BEGIN
  IF NEW.status = 'resolved' AND OLD.status IS DISTINCT FROM 'resolved' THEN
    v_request := public.gridex_ediel_smode_s07_held_request_v1(NEW);
    IF v_request IS NOT NULL
       AND coalesce(pg_catalog.current_setting('gridex.smode_s07_decision', true), '') IS DISTINCT FROM v_request::text THEN
      RAISE EXCEPTION 'ediel_smode_s07_decided_by_request_decision' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ediel_rule_reviews_smode_s07_guard ON public.ediel_rule_reviews;
CREATE TRIGGER ediel_rule_reviews_smode_s07_guard BEFORE UPDATE OF status ON public.ediel_rule_reviews
  FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_smode_s07_review_guard_v1();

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
  v_review public.ediel_rule_reviews%ROWTYPE;
  v_hold text;
  v_until date;
  v_note text;
  v_resolved integer := 0;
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

  -- Postens egen prövning, om den redan avgjorts, måste bygga på samma besked.
  SELECT * INTO v_review FROM public.ediel_rule_reviews v
    WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
      AND v.subject_key = v_row.case_id::text || ':' || v_row.id::text FOR UPDATE;
  IF FOUND AND v_review.status = 'resolved' AND v_review.resolution_reference IS DISTINCT FROM p_decision_ref THEN
    RAISE EXCEPTION 'ediel_smode_s07_reference_mismatch' USING ERRCODE = '55000';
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

  -- Samma beslut avgör de öppna Sak.S07-prövningarna för samma fråga.
  v_note := 'Avgjort genom S-lägets beslut om bakåtdaterad start (' || p_decision || ') för Z13S ' || v_row.reference || '.';
  IF EXISTS (SELECT FROM public.ediel_rule_reviews v
      WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
        AND v.status IN ('watch', 'action_required', 'late', 'observed')
        AND (v.subject_key = v_row.case_id::text || ':' || v_row.id::text
          OR (v.subject_key = v_row.case_id::text AND v.locked_facts ->> 'requestedStart' = v_row.requested_start)))
     AND NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'ediel_smode_s07_review_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.set_config('gridex.smode_s07_decision', v_row.id::text, true);
  FOR v_review IN
    UPDATE public.ediel_rule_reviews v SET status = 'resolved', resolved_at = now(), resolved_by = p_actor_user_id,
        resolution = v_note, resolution_reference = p_decision_ref, responsible_user_id = coalesce(v.responsible_user_id, p_actor_user_id)
      WHERE v.company_id = p_company_id AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start'
        AND v.status IN ('watch', 'action_required', 'late', 'observed')
        AND (v.subject_key = v_row.case_id::text || ':' || v_row.id::text
          OR (v.subject_key = v_row.case_id::text AND v.locked_facts ->> 'requestedStart' = v_row.requested_start))
      RETURNING v.*
  LOOP
    INSERT INTO public.ediel_rule_review_events (company_id, review_id, event_type, actor_user_id, status, input_refs, outcome,
      documentation, rule_edition, responsible_user_id, note, reference)
    VALUES (p_company_id, v_review.id, 'resolved', p_actor_user_id, v_review.status, v_review.input_refs, v_review.outcome,
      v_review.documentation, v_review.rule_edition, v_review.responsible_user_id, v_note, p_decision_ref);
    v_resolved := v_resolved + 1;
  END LOOP;
  PERFORM pg_catalog.set_config('gridex.smode_s07_decision', '', true);

  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, source_reference, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S',
    CASE WHEN v_row.status = 'ready' THEN 'released' WHEN v_row.status = 'held' THEN 'held' ELSE 'recorded' END,
    'retroactive_decision:' || p_decision, NULL, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', p_decision, 'request', to_jsonb(v_row), 'reviewsResolved', v_resolved);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_s07_held_request_v1(public.ediel_rule_reviews) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_s07_review_guard_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_decide_retroactive_v1(uuid, uuid, text, uuid, text, text) TO service_role;
