-- R44.3 rad 149 (D43.5): överlämning av eget Z18S-avslut till befintlig Ediel-utkorg.
-- Samma ordning som Z13S (20261222100200) i lib/ediel/energySharing/sMode.ts
-- (handOffSModeEndToOutbox):
--   a) gridex_ediel_smode_z18s_outbox_claim_v1 – datumgräns och bolagets aktiveringsbevis
--      (gridex_ediel_smode_require_v1), relationens egna Z18S-avslut (end_source = 'Z18S',
--      ej bekräftat) och ett förberett utgående PRODAT Z18-meddelande i samma bolag och miljö
--      som inte är bundet till något annat avslut. Returnerar beviset.
--   b) den befintliga förmågespärren (resolveCanonicalEdielPolicy) med beviset.
--   c) befintlig createOutboxItem med lock_key = avslutets end_queue_key.
--   d) gridex_ediel_smode_z18s_outbox_confirm_v1 – utkorgsraden måste tillhöra samma bolag,
--      miljö, meddelande och könyckel.
-- Bevakningen (gridex_ediel_smode_overdue_end_monitors_v1) och rättens upphörande vid F327
-- ändras inte; överlämningen ger ingen sändningsrätt utöver utkorgsraden.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.ediel_energy_sharing_s_relations
  ADD COLUMN end_outbox_message_id uuid REFERENCES public.ediel_messages(id) ON DELETE RESTRICT,
  ADD COLUMN end_outbox_item_id uuid REFERENCES public.ediel_outbox(id) ON DELETE RESTRICT,
  ADD COLUMN end_handed_off_at timestamptz,
  ADD CONSTRAINT ediel_energy_sharing_s_relations_end_outbox CHECK ((end_outbox_item_id IS NULL) = (end_handed_off_at IS NULL)
    AND (end_outbox_item_id IS NULL OR end_outbox_message_id IS NOT NULL)
    AND (end_outbox_message_id IS NULL OR end_source = 'Z18S')),
  ADD CONSTRAINT ediel_energy_sharing_s_relations_end_message_key UNIQUE (company_id, end_outbox_message_id),
  ADD CONSTRAINT ediel_energy_sharing_s_relations_end_item_key UNIQUE (company_id, end_outbox_item_id);

CREATE FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_relation_id uuid, p_message_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.id = p_relation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_relation_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_rel.end_outbox_message_id IS NOT NULL AND v_rel.end_outbox_message_id IS DISTINCT FROM p_message_id THEN
    RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_rel.end_outbox_item_id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'existing', 'relation', to_jsonb(v_rel), 'activation', to_jsonb(v_activation));
  END IF;
  IF v_rel.end_source IS DISTINCT FROM 'Z18S' OR v_rel.end_confirmed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_smode_end_not_pending' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z18'
      AND m.status IN ('draft', 'prepared', 'queued')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_message_invalid' USING ERRCODE = '42501'; END IF;
  IF v_rel.end_outbox_message_id IS NULL THEN
    IF EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests b WHERE b.company_id = p_company_id AND b.outbox_message_id = p_message_id) THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END IF;
    BEGIN
      UPDATE public.ediel_energy_sharing_s_relations x SET end_outbox_message_id = p_message_id
        WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ediel_smode_outbox_message_conflict' USING ERRCODE = '23505';
    END;
    INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason, actor_user_id, decided_at)
    VALUES (p_company_id, p_environment, v_rel.request_id, v_rel.id, 'Z18S', 'claimed', 'outbox_message', p_actor_user_id, v_now);
  END IF;
  RETURN jsonb_build_object('result', 'claimed', 'relation', to_jsonb(v_rel), 'activation', to_jsonb(v_activation));
END;
$$;

CREATE FUNCTION public.gridex_ediel_smode_z18s_outbox_confirm_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_relation_id uuid, p_outbox_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.id = p_relation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_relation_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_rel.end_outbox_item_id IS NOT NULL THEN
    IF v_rel.end_outbox_item_id = p_outbox_id THEN RETURN jsonb_build_object('result', 'existing', 'relation', to_jsonb(v_rel)); END IF;
    RAISE EXCEPTION 'ediel_smode_outbox_item_conflict' USING ERRCODE = '23505';
  END IF;
  IF v_rel.end_outbox_message_id IS NULL THEN RAISE EXCEPTION 'ediel_smode_end_not_claimed' USING ERRCODE = '55000'; END IF;
  PERFORM 1 FROM public.ediel_outbox o
    WHERE o.id = p_outbox_id AND o.company_id = p_company_id AND o.environment = p_environment
      AND o.ediel_message_id = v_rel.end_outbox_message_id AND o.lock_key = v_rel.end_queue_key
      AND o.message_family = 'PRODAT' AND o.message_code = 'Z18' AND o.status IN ('prepared', 'queued', 'sending', 'sent')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_outbox_item_invalid' USING ERRCODE = '42501'; END IF;
  UPDATE public.ediel_energy_sharing_s_relations x SET end_outbox_item_id = p_outbox_id, end_handed_off_at = v_now
    WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_rel.request_id, v_rel.id, 'Z18S', 'sent', 'outbox_item', p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'sent', 'relation', to_jsonb(v_rel));
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_z18s_outbox_confirm_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_z18s_outbox_claim_v1(uuid, uuid, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_z18s_outbox_confirm_v1(uuid, uuid, text, uuid, uuid) TO service_role;
