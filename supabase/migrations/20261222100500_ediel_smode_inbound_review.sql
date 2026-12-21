-- R44.3 rad 146–149 (D43.2–D43.5): inkommande Z14S, Z14N, Z15S och Z18S från den befintliga
-- inkommande PRODAT-behandlingen (lib/ediel/flows/inboundProcessing.ts).
-- Granskningen (lib/ediel/energySharing/profileReview.ts) kräver oberoende serverunderlag
-- (part och fullmakt, kommunikation, tillståndsgrund) som det inkommande flödet inte har.
-- Därför tillämpas ingenting automatiskt:
--   * gridex_ediel_smode_inbound_hold_v1 sparar varje S-transaktion (per meddelande och rad)
--     som ett ärende för en person, idempotent; samma källa med andra fält är en konflikt.
--     Z14N (F223 = Z96) är ett S-svar bara när F226 är referensen i en egen Z13S-post i samma
--     bolag och miljö; annars 'not_smode' och den ordinarie Z14-behandlingen gäller.
--     Före 2027-04-01 00:00 Europe/Stockholm och utan bolagets aktiveringsbevis skrivs inget
--     ('not_active'); den befintliga behandlingen gäller oförändrad (S19 finns inte där).
--   * gridex_ediel_smode_inbound_decide_v1: personens beslut, med referens till det underlag
--     personen har prövat, är beviset. 'apply' kör den befintliga
--     gridex_ediel_smode_record_response_v1 (datumgräns, bevis, behörighet och jämförelsen mot
--     den egna skickade Z13S:en gäller där) för Z14S/Z14N/Z15S; 'dismiss' avslutar ärendet
--     utan verkan. Meddelandet i ediel_messages finns kvar i båda fallen.
--   * Z14N med F209 (A209) hålls för person ('a209_owner_question'): ägaren tillfrågas, så
--     varken 'apply' eller 'dismiss' tas emot. Mottagen Z18S har ingen källdefinierad verkan i
--     S-läget (D43.5 avser eget avslut); den kan bara avslutas av en person ('dismiss').
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_energy_sharing_s_inbound (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  ediel_message_id uuid NOT NULL REFERENCES public.ediel_messages(id) ON DELETE RESTRICT,
  line_no integer NOT NULL CHECK (line_no BETWEEN 0 AND 9999),
  profile text NOT NULL CHECK (profile IN ('Z14S', 'Z14N', 'Z15S', 'Z18S')),
  source_reference text NOT NULL CHECK (source_reference ~ '^[^[:cntrl:]]{1,200}$'),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
  hold_reason text NOT NULL CHECK (hold_reason IN ('awaiting_person', 'a209_owner_question', 'inbound_z18s_without_source_effect')),
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'applied', 'dismissed')),
  decision_ref text CHECK (decision_ref ~ '^[^[:cntrl:]]{1,200}$' AND decision_ref = btrim(decision_ref)),
  decided_by uuid,
  decided_at timestamptz,
  result jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ediel_energy_sharing_s_inbound_decision CHECK ((status = 'held') = (decided_at IS NULL)
    AND (decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NULL) = (decision_ref IS NULL)
    AND (status = 'applied') = (result IS NOT NULL)),
  CONSTRAINT ediel_energy_sharing_s_inbound_source_key UNIQUE (company_id, ediel_message_id, line_no),
  CONSTRAINT ediel_energy_sharing_s_inbound_company_id_key UNIQUE (company_id, id)
);
CREATE INDEX ediel_energy_sharing_s_inbound_held_idx ON public.ediel_energy_sharing_s_inbound (company_id, environment, created_at)
  WHERE status = 'held';
CREATE INDEX ediel_energy_sharing_s_inbound_message_idx ON public.ediel_energy_sharing_s_inbound (ediel_message_id);

ALTER TABLE public.ediel_energy_sharing_s_inbound ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_energy_sharing_s_inbound FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_energy_sharing_s_inbound FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_energy_sharing_s_inbound TO authenticated, service_role;
CREATE POLICY ediel_energy_sharing_s_inbound_company_read ON public.ediel_energy_sharing_s_inbound
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_energy_sharing_s_inbound_permission_fence ON public.ediel_energy_sharing_s_inbound
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY ediel_energy_sharing_s_inbound_company_guard ON public.ediel_energy_sharing_s_inbound
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_energy_sharing_s_inbound', 'tenant', 'Mottagna S-svar (Z14S/Z14N/Z15S/Z18S) som väntar på en persons beslut, per bolag; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261222100500')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.gridex_ediel_smode_inbound_hold_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_message_id uuid, p_line_no integer, p_profile text, p_fields jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  f jsonb := p_fields;
  v_row public.ediel_energy_sharing_s_inbound%ROWTYPE;
  v_reason text;
  v_reference text := 'inbound:' || p_message_id::text || ':' || p_line_no::text;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_message_id IS NULL OR p_line_no IS NULL
     OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR p_profile IS NULL OR p_profile NOT IN ('Z14S', 'Z14N', 'Z15S', 'Z18S')
     OR NOT coalesce(public.gridex_ediel_smode_fields_shape_v1(f), false) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id
      AND m.environment = p_environment AND m.direction = 'inbound' AND m.message_family = 'PRODAT'
      AND m.message_code = left(p_profile, 3)) THEN
    RAISE EXCEPTION 'ediel_smode_inbound_message_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_profile = 'Z14N' THEN
    IF f->>'223' IS DISTINCT FROM 'Z96' OR NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r
        WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = f->>'226') THEN
      RETURN jsonb_build_object('result', 'not_smode');
    END IF;
  ELSIF f->>'223' IS DISTINCT FROM 'S19' THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_inbound i
    WHERE i.company_id = p_company_id AND i.ediel_message_id = p_message_id AND i.line_no = p_line_no;
  IF FOUND THEN
    IF v_row.fields IS DISTINCT FROM f OR v_row.profile IS DISTINCT FROM p_profile THEN
      RAISE EXCEPTION 'ediel_smode_source_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('result', 'existing', 'inbound', to_jsonb(v_row));
  END IF;

  IF NOT public.gridex_ediel_smode_effective_v1(v_now) OR NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_activations a
      WHERE a.company_id = p_company_id AND a.environment = p_environment AND a.revoked_at IS NULL
        AND a.edition = 'P27' AND a.effective_from <= (v_now AT TIME ZONE 'Europe/Stockholm')::date
        AND public.gridex_ediel_smode_version_tested_v1(a.tested_association_code, v_now)) THEN
    RETURN jsonb_build_object('result', 'not_active');
  END IF;
  v_reason := CASE
    WHEN p_profile = 'Z14N' AND f ? '209' THEN 'a209_owner_question'
    WHEN p_profile = 'Z18S' THEN 'inbound_z18s_without_source_effect'
    ELSE 'awaiting_person' END;

  INSERT INTO public.ediel_energy_sharing_s_inbound (company_id, environment, ediel_message_id, line_no, profile,
    source_reference, fields, hold_reason, created_by, created_at)
  VALUES (p_company_id, p_environment, p_message_id, p_line_no, p_profile, v_reference, f, v_reason, p_actor_user_id, v_now)
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('result', 'held', 'inbound', to_jsonb(v_row));
END;
$$;

CREATE FUNCTION public.gridex_ediel_smode_inbound_decide_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_inbound_id uuid, p_decision text, p_decision_ref text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_row public.ediel_energy_sharing_s_inbound%ROWTYPE;
  v_result jsonb;
  v_done text := CASE p_decision WHEN 'apply' THEN 'applied' WHEN 'dismiss' THEN 'dismissed' END;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_inbound_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('apply', 'dismiss')
     OR p_decision_ref IS NULL OR p_decision_ref !~ '^[^[:cntrl:]]{1,200}$' OR p_decision_ref <> btrim(p_decision_ref) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_inbound i
    WHERE i.company_id = p_company_id AND i.environment = p_environment AND i.id = p_inbound_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_inbound_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status <> 'held' THEN
    IF v_row.status = v_done AND v_row.decision_ref = p_decision_ref THEN
      RETURN jsonb_build_object('result', 'existing', 'inbound', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_inbound_already_decided' USING ERRCODE = '55000';
  END IF;
  IF v_row.hold_reason = 'a209_owner_question' THEN
    RAISE EXCEPTION 'ediel_smode_inbound_owner_question_open' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'apply' THEN
    IF v_row.profile = 'Z18S' THEN
      RAISE EXCEPTION 'ediel_smode_inbound_no_source_effect' USING ERRCODE = '55000';
    END IF;
    v_result := public.gridex_ediel_smode_record_response_v1(p_company_id, p_actor_user_id, p_environment,
      v_row.profile, v_row.source_reference, v_row.fields);
    UPDATE public.ediel_energy_sharing_s_inbound i SET status = 'applied', result = v_result,
      decision_ref = p_decision_ref, decided_by = p_actor_user_id, decided_at = v_now
      WHERE i.company_id = p_company_id AND i.id = v_row.id RETURNING * INTO v_row;
  ELSE
    UPDATE public.ediel_energy_sharing_s_inbound i SET status = 'dismissed',
      decision_ref = p_decision_ref, decided_by = p_actor_user_id, decided_at = v_now
      WHERE i.company_id = p_company_id AND i.id = v_row.id RETURNING * INTO v_row;
  END IF;
  RETURN jsonb_build_object('result', v_row.status, 'inbound', to_jsonb(v_row), 'response', v_result);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_inbound_hold_v1(uuid, uuid, text, uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_inbound_decide_v1(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_inbound_hold_v1(uuid, uuid, text, uuid, integer, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_inbound_decide_v1(uuid, uuid, text, uuid, text, text) TO service_role;
