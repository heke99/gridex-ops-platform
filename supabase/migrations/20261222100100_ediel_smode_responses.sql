-- R44.3 rad 146 (D43.2), 147 (D43.3), 148 (D43.4) och 149 (D43.5): S-läge för energidelning,
-- del 2 av 2: svar och avslut på en skickad Z13S. Samma två spärrar som i 20261222100000
-- (gridex_ediel_smode_require_v1: 2027-04-01 00:00 Europe/Stockholm och bolagets
-- aktiveringsbevis) gäller före varje skrivning.
--
-- Z14S (D43.2): godtas bara mot en skickad Z13S i samma bolag och miljö med samma F226,
--   omvända parter (F207 = nätföretaget, F208 = bolagets DGI-id), F223=S19, F217=Z04,
--   F302/F222/F506/F513/F321/F323 som i begäran, F322=A74, F326 giltig minut,
--   F508=15:806, F209 en punkt i det bekräftade ärendet, F260 och ny F325. Inkommande
--   F261/F324/F327 redovisas som ignorerade. Avvikelse ger utredning utan relation.
--   Z13VH/S18 finns aldrig i registret och kan därför aldrig vara grund.
-- Z14N (D43.3): F223=Z96 och F322=A13 (aktivt nej) eller A76 efter minst 21 dagar från
--   sändning (svensk tid) ger beständigt avslag. S19 i stället för Z96, annan orsak eller
--   A76 före 21 dagar ger utredning. Ett avslag ändras aldrig av senare Z14S eller kvittens.
-- Z15S (D43.4): F223=S19, rätt relation (F325, F209, F260 och parter), F324 B77–B80 eller
--   E37, F322=A75 och F327 >= relationens start ger avslut vid F327 för just den relationen.
--   A74 eller okänd orsak ger utredning. Andra relationer och bolag påverkas inte.
-- Z18S (D43.5): utgående eget avslut. Endast F207/F208/F209/F223/F226/F260/F324/F325/F327;
--   varje annat fält (även tomt F222/F506, F217, F508) stoppas utan bevakning. E37 stoppas.
--   Giltigt avslut ger köpost (egen könyckel) och bevakning; rätten upphör vid F327 och
--   uteblivet Z15S-svar efter F327 listas av gridex_ediel_smode_overdue_end_monitors_v1.
-- Rätten läses bara genom gridex_ediel_smode_relation_current_v1 (databasklockan, gällande
-- aktiveringsbevis, godkänd relation, start <= nu < slut).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_energy_sharing_s_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  request_id uuid NOT NULL,
  permission_ref text NOT NULL CHECK (permission_ref ~ '^[^[:cntrl:]]{1,35}$'),
  metering_point_id text NOT NULL CHECK (metering_point_id ~ '^[0-9]{18}$'),
  grid_area text NOT NULL CHECK (char_length(grid_area) = 3 AND grid_area !~ '[[:space:][:cntrl:]]'),
  relation_start text NOT NULL CHECK (relation_start ~ '^[0-9]{12}$'),
  start_at timestamptz NOT NULL,
  decision_time text NOT NULL CHECK (decision_time ~ '^[0-9]{12}$'),
  approved_at timestamptz NOT NULL,
  end_source text CHECK (end_source IN ('Z15S', 'Z18S')),
  end_reason text CHECK (end_reason IN ('B77', 'B78', 'B79', 'B80', 'E37')),
  end_time text CHECK (end_time ~ '^[0-9]{12}$'),
  end_at timestamptz,
  end_reference text,
  end_queue_key text CHECK (end_queue_key ~ '^smode-z18s-[0-9a-f]{64}$'),
  end_requested_at timestamptz,
  end_confirmed_at timestamptz,
  CONSTRAINT ediel_energy_sharing_s_relations_end CHECK ((end_source IS NULL) = (end_at IS NULL)
    AND (end_at IS NULL) = (end_time IS NULL) AND (end_time IS NULL) = (end_reason IS NULL)
    AND (end_at IS NULL OR end_at >= start_at)
    AND (end_source IS DISTINCT FROM 'Z18S' OR (end_queue_key IS NOT NULL AND end_requested_at IS NOT NULL AND end_reason <> 'E37'))),
  CONSTRAINT ediel_energy_sharing_s_relations_company_id_key UNIQUE (company_id, id),
  CONSTRAINT ediel_energy_sharing_s_relations_permission_key UNIQUE (company_id, environment, permission_ref),
  CONSTRAINT ediel_energy_sharing_s_relations_end_queue_key UNIQUE (company_id, end_queue_key),
  CONSTRAINT ediel_energy_sharing_s_relations_request_fkey FOREIGN KEY (company_id, request_id)
    REFERENCES public.ediel_energy_sharing_s_requests (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX ediel_energy_sharing_s_relations_request_idx ON public.ediel_energy_sharing_s_relations (company_id, request_id);
CREATE INDEX ediel_energy_sharing_s_relations_monitor_idx ON public.ediel_energy_sharing_s_relations (company_id, environment, end_at)
  WHERE end_source = 'Z18S' AND end_confirmed_at IS NULL;

ALTER TABLE public.ediel_energy_sharing_s_events
  ADD CONSTRAINT ediel_energy_sharing_s_events_relation_fkey FOREIGN KEY (company_id, relation_id)
    REFERENCES public.ediel_energy_sharing_s_relations (company_id, id) ON DELETE RESTRICT;
CREATE INDEX ediel_energy_sharing_s_events_relation_idx ON public.ediel_energy_sharing_s_events (company_id, relation_id);

ALTER TABLE public.ediel_energy_sharing_s_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_energy_sharing_s_relations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_energy_sharing_s_relations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_energy_sharing_s_relations TO authenticated, service_role;
CREATE POLICY ediel_energy_sharing_s_relations_company_read ON public.ediel_energy_sharing_s_relations
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_energy_sharing_s_relations_permission_fence ON public.ediel_energy_sharing_s_relations
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY ediel_energy_sharing_s_relations_company_guard ON public.ediel_energy_sharing_s_relations
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_energy_sharing_s_relations', 'tenant', 'Godkända S-relationer (Z14S) och avslut (Z15S/Z18S) per bolag; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261222100100')
ON CONFLICT (table_name) DO NOTHING;

-- Gemensam fältform: objekt med strängar utan styrtecken, högst 35 tecken.
CREATE FUNCTION public.gridex_ediel_smode_fields_shape_v1(p_fields jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT p_fields IS NOT NULL AND jsonb_typeof(p_fields) = 'object' AND NOT EXISTS (
    SELECT FROM jsonb_each(p_fields) e WHERE jsonb_typeof(e.value) <> 'string'
      OR e.value #>> '{}' !~ '^[^[:cntrl:]]{0,35}$' OR e.value #>> '{}' <> btrim(e.value #>> '{}'))
$$;

-- Inkommande Z14S, Z14N och Z15S. Utredning skrivs som händelse och ändrar inget annat.
CREATE FUNCTION public.gridex_ediel_smode_record_response_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_profile text, p_source_reference text, p_fields jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  f jsonb := p_fields;
  v_req public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_allowed text[];
  v_ignored_keys text[];
  v_ignored text[];
  v_reason text;
  v_outcome text;
  v_event public.ediel_energy_sharing_s_events%ROWTYPE;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_profile IS NULL OR p_profile NOT IN ('Z14S', 'Z14N', 'Z15S')
     OR p_source_reference IS NULL OR p_source_reference !~ '^[^[:cntrl:]]{1,200}$'
     OR NOT public.gridex_ediel_smode_fields_shape_v1(f) THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_event FROM public.ediel_energy_sharing_s_events e
    WHERE e.company_id = p_company_id AND e.environment = p_environment AND e.profile = p_profile
      AND e.source_reference = p_source_reference;
  IF FOUND THEN
    IF v_event.fields IS DISTINCT FROM f THEN RAISE EXCEPTION 'ediel_smode_source_conflict' USING ERRCODE = '23505'; END IF;
    RETURN jsonb_build_object('result', 'duplicate', 'event', to_jsonb(v_event));
  END IF;

  IF p_profile = 'Z14S' THEN
    v_allowed := ARRAY['207','208','209','217','222','223','226','260','302','321','322','323','325','326','506','508','513'];
    v_ignored_keys := ARRAY['261','324','327'];
  ELSIF p_profile = 'Z14N' THEN
    v_allowed := ARRAY['207','208','223','226','322'];
    v_ignored_keys := ARRAY['209','217','222','260','261','302','321','323','324','325','326','327','506','508','513'];
  ELSE
    v_allowed := ARRAY['207','208','209','223','226','260','322','324','325','326','327'];
    v_ignored_keys := ARRAY['217','261','302','321','323','508','513'];
  END IF;
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_ignored FROM jsonb_object_keys(f) k WHERE k = ANY (v_ignored_keys);

  IF EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE NOT (k = ANY (v_allowed || v_ignored_keys))) THEN
    v_reason := 'field_unknown';
  ELSIF p_profile IN ('Z14S', 'Z14N') THEN
    SELECT * INTO v_req FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = f->>'226' FOR UPDATE;
    IF NOT FOUND THEN v_reason := 'no_matching_request';
    ELSIF v_req.status = 'denied' THEN v_reason := 'denial_final';
    ELSIF v_req.status NOT IN ('sent', 'approved') OR (p_profile = 'Z14N' AND v_req.status <> 'sent') THEN v_reason := 'request_not_open';
    ELSIF f->>'207' IS DISTINCT FROM v_req.counterpart OR f->>'208' IS DISTINCT FROM v_req.principal
       OR v_req.principal IS DISTINCT FROM v_activation.dgi_ediel_id THEN v_reason := 'parties';
    ELSIF p_profile = 'Z14N' THEN
      IF f->>'223' IS DISTINCT FROM 'Z96' THEN v_reason := 'denial_requires_z96';
      ELSIF f->>'322' = 'A13' THEN v_outcome := 'denied';
      ELSIF f->>'322' = 'A76' AND (v_req.sent_at AT TIME ZONE 'Europe/Stockholm')::date + 21 <= v_day THEN v_outcome := 'denied';
      ELSIF f->>'322' = 'A76' THEN v_reason := 'a76_before_21_days';
      ELSE v_reason := 'denial_reason';
      END IF;
    ELSIF f->>'223' IS DISTINCT FROM 'S19' THEN v_reason := 'profile';
    ELSIF f->>'217' IS DISTINCT FROM v_req.measurement_method OR f->>'302' IS DISTINCT FROM v_req.requested_start
       OR f->>'222' IS DISTINCT FROM v_req.frequency OR f->>'506' IS DISTINCT FROM v_req.product
       OR f->>'513' IS DISTINCT FROM v_req.direction OR f->>'321' IS DISTINCT FROM v_req.fixed_end
       OR f->>'323' IS DISTINCT FROM v_req.customer_purpose THEN v_reason := 'request';
    ELSIF f->>'322' IS DISTINCT FROM 'A74' OR public.gridex_ediel_smode_minute_v1(f->>'326') IS NULL
       OR f->>'508' IS DISTINCT FROM '15:806' THEN v_reason := 'approval';
    ELSIF coalesce(f->>'209', '') !~ '^[0-9]{18}$' OR NOT EXISTS (
        SELECT FROM public.energy_sharing_cases c WHERE c.company_id = p_company_id AND c.id = v_req.case_id
          AND c.status = 'bekraftad' AND (c.metering_point_id = f->>'209' OR EXISTS (
            SELECT FROM public.energy_sharing_case_points p WHERE p.company_id = c.company_id AND p.case_id = c.id
              AND p.metering_point_id = f->>'209' AND p.valid_from <= v_day AND (p.valid_to IS NULL OR p.valid_to >= v_day))))
       OR coalesce(char_length(f->>'260'), 0) <> 3 OR f->>'260' ~ '[[:space:]]'
       OR coalesce(f->>'325', '') = '' THEN v_reason := 'relation';
    ELSIF EXISTS (SELECT FROM public.ediel_energy_sharing_s_relations x
        WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.permission_ref = f->>'325') THEN
      v_reason := 'permission_exists';
    ELSE
      v_outcome := 'approved';
    END IF;
  ELSE -- Z15S
    SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x
      WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.permission_ref = f->>'325' FOR UPDATE;
    IF NOT FOUND THEN v_reason := 'no_matching_relation';
    ELSE
      SELECT * INTO v_req FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.id = v_rel.request_id;
      IF v_rel.end_confirmed_at IS NOT NULL THEN v_reason := 'already_ended';
      ELSIF f->>'223' IS DISTINCT FROM 'S19' THEN v_reason := 'profile';
      ELSIF f->>'207' IS DISTINCT FROM v_req.counterpart OR f->>'208' IS DISTINCT FROM v_activation.dgi_ediel_id THEN v_reason := 'parties';
      ELSIF f->>'209' IS DISTINCT FROM v_rel.metering_point_id OR f->>'260' IS DISTINCT FROM v_rel.grid_area THEN v_reason := 'relation';
      ELSIF coalesce(f->>'324', '') NOT IN ('B77', 'B78', 'B79', 'B80', 'E37') OR f->>'322' IS DISTINCT FROM 'A75'
         OR public.gridex_ediel_smode_minute_v1(f->>'327') IS NULL OR f->>'327' < v_rel.relation_start
         OR (f ? '326' AND public.gridex_ediel_smode_minute_v1(f->>'326') IS NULL) THEN v_reason := 'termination';
      ELSE v_outcome := 'ended';
      END IF;
    END IF;
  END IF;

  IF v_outcome = 'approved' THEN
    INSERT INTO public.ediel_energy_sharing_s_relations (company_id, environment, request_id, permission_ref, metering_point_id,
      grid_area, relation_start, start_at, decision_time, approved_at)
    VALUES (p_company_id, p_environment, v_req.id, f->>'325', f->>'209', f->>'260', v_req.requested_start,
      public.gridex_ediel_smode_minute_v1(v_req.requested_start), f->>'326', v_now)
    RETURNING * INTO v_rel;
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'approved', decided_at = coalesce(r.decided_at, v_now)
      WHERE r.company_id = p_company_id AND r.id = v_req.id;
  ELSIF v_outcome = 'denied' THEN
    UPDATE public.ediel_energy_sharing_s_requests r SET status = 'denied', decided_at = v_now
      WHERE r.company_id = p_company_id AND r.id = v_req.id;
  ELSIF v_outcome = 'ended' THEN
    UPDATE public.ediel_energy_sharing_s_relations x SET end_source = 'Z15S',
      end_reason = f->>'324', end_time = f->>'327', end_at = public.gridex_ediel_smode_minute_v1(f->>'327'), end_confirmed_at = v_now
      WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
  ELSE
    v_outcome := 'investigate';
  END IF;

  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason,
    source_reference, ignored_fields, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_req.id, v_rel.id, p_profile, v_outcome, v_reason, p_source_reference, v_ignored, f,
    p_actor_user_id, v_now)
  RETURNING * INTO v_event;
  RETURN jsonb_build_object('result', v_outcome, 'reason', v_reason, 'ignored', to_jsonb(v_ignored),
    'relationId', v_rel.id, 'requestId', v_req.id, 'grantAccess', false);
END;
$$;

-- Utgående eget avslut (Z18S). Fel stoppas med undantag; inget skrivs och ingen bevakning startar.
CREATE FUNCTION public.gridex_ediel_smode_prepare_z18s_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_fields jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  f jsonb := p_fields;
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_req public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_key text;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF NOT public.gridex_ediel_smode_fields_shape_v1(f) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  -- Ett angivet fält, även tomt, utanför Z18S-profilen stoppas.
  IF EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('207', '208', '209', '223', '226', '260', '324', '325', '327')) THEN
    RAISE EXCEPTION 'ediel_smode_field_not_allowed' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' IS DISTINCT FROM 'S19' OR coalesce(f->>'226', '') = '' THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF coalesce(f->>'324', '') NOT IN ('B77', 'B78', 'B79', 'B80') THEN
    RAISE EXCEPTION 'ediel_smode_end_reason_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.permission_ref = f->>'325' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_relation_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_req FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.id = v_rel.request_id;
  IF f->>'207' IS DISTINCT FROM v_activation.dgi_ediel_id OR f->>'207' IS DISTINCT FROM v_req.principal
     OR f->>'208' IS DISTINCT FROM v_req.counterpart OR f->>'209' IS DISTINCT FROM v_rel.metering_point_id
     OR f->>'260' IS DISTINCT FROM v_rel.grid_area THEN
    RAISE EXCEPTION 'ediel_smode_relation_mismatch' USING ERRCODE = '22023';
  END IF;
  IF public.gridex_ediel_smode_minute_v1(f->>'327') IS NULL OR f->>'327' < v_rel.relation_start THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  v_key := 'smode-z18s-' || encode(sha256(convert_to(p_company_id::text || '|' || p_environment || '|' || (f->>'226'), 'UTF8')), 'hex');
  IF v_rel.end_source IS NOT NULL THEN
    IF v_rel.end_queue_key = v_key AND v_rel.end_time = f->>'327' AND v_rel.end_reason = f->>'324' THEN
      RETURN jsonb_build_object('result', 'existing', 'relation', to_jsonb(v_rel));
    END IF;
    RAISE EXCEPTION 'ediel_smode_relation_already_ending' USING ERRCODE = '55000';
  END IF;
  BEGIN
    UPDATE public.ediel_energy_sharing_s_relations x SET end_source = 'Z18S', end_reason = f->>'324', end_time = f->>'327',
      end_at = public.gridex_ediel_smode_minute_v1(f->>'327'), end_reference = f->>'226', end_queue_key = v_key, end_requested_at = v_now
      WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ediel_smode_reference_conflict' USING ERRCODE = '23505';
  END;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_req.id, v_rel.id, 'Z18S', 'monitoring', 'D43.5', f, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'monitoring', 'monitorEnd', true, 'canSend', false, 'relation', to_jsonb(v_rel));
END;
$$;

-- Gäller S-rätten nu? Databasklocka, aktiveringsbevis och relationens intervall.
CREATE FUNCTION public.gridex_ediel_smode_relation_current_v1(p_company_id uuid, p_environment text, p_permission_ref text)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1()) AND EXISTS (
    SELECT FROM public.ediel_energy_sharing_s_relations x
      JOIN public.ediel_energy_sharing_s_requests r ON r.company_id = x.company_id AND r.id = x.request_id
      JOIN public.ediel_energy_sharing_s_activations a ON a.company_id = x.company_id AND a.environment = x.environment
        AND a.revoked_at IS NULL AND a.edition = 'P27' AND a.effective_from <= (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date
        AND public.gridex_ediel_smode_version_tested_v1(a.tested_association_code, public.gridex_ediel_smode_now_v1())
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.permission_ref = p_permission_ref
      AND r.status = 'approved' AND x.start_at <= public.gridex_ediel_smode_now_v1()
      AND (x.end_at IS NULL OR public.gridex_ediel_smode_now_v1() < x.end_at))
$$;

-- Bevakning: egna Z18S-avslut vars slut passerats utan Z15S-svar (uteblivet svar).
CREATE FUNCTION public.gridex_ediel_smode_overdue_end_monitors_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('relationId', x.id, 'permissionRef', x.permission_ref,
      'endTime', x.end_time, 'endQueueKey', x.end_queue_key) ORDER BY x.end_at, x.id)
    FROM public.ediel_energy_sharing_s_relations x
    WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.end_source = 'Z18S'
      AND x.end_confirmed_at IS NULL AND x.end_at <= public.gridex_ediel_smode_now_v1()), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_fields_shape_v1(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_record_response_v1(uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_prepare_z18s_v1(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_relation_current_v1(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_overdue_end_monitors_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_record_response_v1(uuid, uuid, text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_prepare_z18s_v1(uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_relation_current_v1(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_overdue_end_monitors_v1(uuid, uuid, text) TO service_role;
