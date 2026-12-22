-- R44.3: gemensam lagring för interna regelprövningar (rad 26, 120, 40–52, 47, 231, 247, 280
-- och 286). Prövningsfunktionerna i lib/ediel avgör utfallet; de här tabellerna sparar vad
-- som prövades, på vilket underlag, enligt vilken regelutgåva och vem som ansvarar.
--
-- Varför en ny tabell: customer_operation_tasks och customer_cases saknar unik nyckel per
-- regel och källobjekt, regelutgåva, underlagets hash och en oföränderlig händelselogg.
-- ediel_manual_review_items kräver ett Ediel-meddelande.
--
-- En rad per bolag, regel och prövat objekt. Upprepad prövning med samma underlag och
-- utfall ändrar ingenting. Ett oklart eller försenat utfall får status 'action_required'
-- eller 'late' och ligger kvar tills en person har avgjort det. Prövningen kan aldrig
-- skicka något eller ändra det prövade: outcome får inte innehålla canSend eller
-- grantAccess som true, och locked_facts (t.ex. begärt startdatum) kan inte ändras.
--
-- Raden innehåller bara id:n, datum och referenser. Inga namn, personnummer eller
-- kundfritext. Kunden nås via mätpunkten eller källobjektet.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_rule_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  rule_id text NOT NULL CHECK (rule_id ~ '^[A-Z][A-Za-z.]{0,7}[0-9]{1,3}$'),
  subject_type text NOT NULL CHECK (subject_type ~ '^[a-z][a-z_]{2,40}$'),
  subject_key text NOT NULL CHECK (length(subject_key) BETWEEN 1 AND 200 AND subject_key = btrim(subject_key)),
  metering_point_id uuid,
  status text NOT NULL CHECK (status IN ('watch', 'action_required', 'observed', 'late', 'resolved')),
  due_on date,
  due_at timestamptz,
  input_refs jsonb NOT NULL CHECK (jsonb_typeof(input_refs) = 'object'),
  outcome jsonb NOT NULL CHECK (jsonb_typeof(outcome) = 'object'),
  documentation jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(documentation) = 'object'),
  locked_facts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(locked_facts) = 'object'),
  rule_edition text NOT NULL CHECK (length(rule_edition) BETWEEN 3 AND 120),
  review_hash text NOT NULL CHECK (review_hash ~ '^[0-9a-f]{64}$'),
  responsible_user_id uuid,
  first_reviewed_at timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text CHECK (length(resolution) <= 1000),
  resolution_reference text CHECK (length(resolution_reference) <= 300),
  CONSTRAINT ediel_rule_reviews_company_id_key UNIQUE (company_id, id),
  CONSTRAINT ediel_rule_reviews_subject_key UNIQUE (company_id, rule_id, subject_type, subject_key),
  CONSTRAINT ediel_rule_reviews_point_fkey FOREIGN KEY (company_id, metering_point_id)
    REFERENCES public.metering_points (company_id, id) ON DELETE CASCADE,
  CONSTRAINT ediel_rule_reviews_no_effect CHECK (coalesce(outcome -> 'canSend', 'false'::jsonb) = 'false'::jsonb
    AND coalesce(outcome -> 'grantAccess', 'false'::jsonb) = 'false'::jsonb),
  CONSTRAINT ediel_rule_reviews_resolved CHECK ((status = 'resolved') = (resolved_at IS NOT NULL AND resolved_by IS NOT NULL
    AND resolution IS NOT NULL))
);
CREATE INDEX ediel_rule_reviews_open_idx ON public.ediel_rule_reviews (company_id, status, due_at)
  WHERE status IN ('watch', 'action_required', 'late');
CREATE INDEX ediel_rule_reviews_point_idx ON public.ediel_rule_reviews (company_id, metering_point_id)
  WHERE metering_point_id IS NOT NULL;
CREATE INDEX ediel_rule_reviews_subject_idx ON public.ediel_rule_reviews (subject_type, subject_key);

CREATE TABLE public.ediel_rule_review_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  review_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created', 'reviewed', 'documented', 'assigned', 'resolved', 'reopened')),
  actor_user_id uuid,
  status text NOT NULL,
  input_refs jsonb NOT NULL,
  outcome jsonb NOT NULL,
  documentation jsonb NOT NULL,
  rule_edition text NOT NULL,
  responsible_user_id uuid,
  note text CHECK (length(note) <= 1000),
  reference text CHECK (length(reference) <= 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ediel_rule_review_events_review_fkey FOREIGN KEY (company_id, review_id)
    REFERENCES public.ediel_rule_reviews (company_id, id) ON DELETE CASCADE
);
CREATE INDEX ediel_rule_review_events_review_idx ON public.ediel_rule_review_events (company_id, review_id, created_at);

ALTER TABLE public.ediel_rule_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_rule_reviews FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_rule_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_rule_reviews TO authenticated, service_role;
CREATE POLICY ediel_rule_reviews_company_read ON public.ediel_rule_reviews
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_rule_reviews_company_guard ON public.ediel_rule_reviews
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

ALTER TABLE public.ediel_rule_review_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_rule_review_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_rule_review_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_rule_review_events TO authenticated, service_role;
CREATE POLICY ediel_rule_review_events_company_read ON public.ediel_rule_review_events
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_rule_review_events_company_guard ON public.ediel_rule_review_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ediel_rule_reviews', 'tenant', 'Interna regelprövningar (R44.3) per bolag, regel och prövat objekt; company_id NOT NULL, RLS per bolag, skrivs bara av gridex_ediel_rule_review_*.', NULL, 'migration:20261223200100'),
  ('ediel_rule_review_events', 'tenant', 'Oföränderlig händelselogg för regelprövningar per bolag; company_id NOT NULL, RLS per bolag, skrivs bara av gridex_ediel_rule_review_*.', NULL, 'migration:20261223200100')
ON CONFLICT (table_name) DO NOTHING;

-- Sparar resultatet av en prövning. Bara service_role; anroparen har läst underlaget ur
-- databasen och kört prövningsfunktionen. p_actor_user_id är NULL för schemalagda jobb.
CREATE FUNCTION public.gridex_ediel_rule_review_record_v1(p_company_id uuid, p_actor_user_id uuid, p_review jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_new public.ediel_rule_reviews%ROWTYPE;
  v_event text;
  v_key text;
  v_responsible uuid;
BEGIN
  IF p_company_id IS NULL OR p_review IS NULL OR jsonb_typeof(p_review) <> 'object'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_review) k WHERE k NOT IN ('environment', 'ruleId', 'subjectType', 'subjectKey',
       'meteringPointId', 'status', 'dueOn', 'dueAt', 'inputRefs', 'outcome', 'lockedFacts', 'ruleEdition', 'responsibleUserId'))
     OR coalesce(p_review ->> 'status', '') NOT IN ('watch', 'action_required', 'observed', 'late') THEN
    RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023';
  END IF;
  v_new.environment := p_review ->> 'environment';
  v_new.rule_id := p_review ->> 'ruleId';
  v_new.subject_type := p_review ->> 'subjectType';
  v_new.subject_key := p_review ->> 'subjectKey';
  v_new.metering_point_id := (p_review ->> 'meteringPointId')::uuid;
  v_new.status := p_review ->> 'status';
  v_new.due_on := (p_review ->> 'dueOn')::date;
  v_new.due_at := (p_review ->> 'dueAt')::timestamptz;
  v_new.input_refs := p_review -> 'inputRefs';
  v_new.outcome := p_review -> 'outcome';
  v_new.locked_facts := coalesce(p_review -> 'lockedFacts', '{}'::jsonb);
  v_new.rule_edition := p_review ->> 'ruleEdition';
  v_responsible := (p_review ->> 'responsibleUserId')::uuid;
  v_new.review_hash := encode(sha256(convert_to(jsonb_build_array(v_new.status, v_new.due_on, v_new.due_at, v_new.input_refs,
    v_new.outcome, v_new.locked_facts, v_new.rule_edition)::text, 'UTF8')), 'hex');

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'ediel_rule_review', p_company_id, v_new.rule_id,
    v_new.subject_type, v_new.subject_key), 0));
  SELECT * INTO v_row FROM public.ediel_rule_reviews r
    WHERE r.company_id = p_company_id AND r.rule_id = v_new.rule_id AND r.subject_type = v_new.subject_type
      AND r.subject_key = v_new.subject_key FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.ediel_rule_reviews (company_id, environment, rule_id, subject_type, subject_key, metering_point_id, status,
      due_on, due_at, input_refs, outcome, locked_facts, rule_edition, review_hash, responsible_user_id)
    VALUES (p_company_id, v_new.environment, v_new.rule_id, v_new.subject_type, v_new.subject_key, v_new.metering_point_id, v_new.status,
      v_new.due_on, v_new.due_at, v_new.input_refs, v_new.outcome, v_new.locked_facts, v_new.rule_edition, v_new.review_hash, v_responsible)
    RETURNING * INTO v_row;
    v_event := 'created';
  ELSE
    -- Ett låst uppgiftsvärde, t.ex. begärt startdatum eller mottagningstid, ändras aldrig.
    FOR v_key IN SELECT jsonb_object_keys(v_row.locked_facts) LOOP
      IF v_row.locked_facts -> v_key IS DISTINCT FROM v_new.locked_facts -> v_key THEN
        RAISE EXCEPTION 'ediel_rule_review_locked_fact_changed' USING ERRCODE = '23514', DETAIL = v_key;
      END IF;
    END LOOP;
    IF v_row.environment IS DISTINCT FROM v_new.environment OR v_row.metering_point_id IS DISTINCT FROM v_new.metering_point_id THEN
      RAISE EXCEPTION 'ediel_rule_review_scope_changed' USING ERRCODE = '23514';
    END IF;
    IF v_row.review_hash = v_new.review_hash THEN
      -- Bara prövningstiden, så att nästa körning börjar med de rader som väntat längst.
      UPDATE public.ediel_rule_reviews r SET last_reviewed_at = now() WHERE r.company_id = p_company_id AND r.id = v_row.id;
      RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status);
    END IF;
    -- En avgjord prövning öppnas igen bara om nytt underlag kräver åtgärd.
    v_event := CASE WHEN v_row.status = 'resolved' AND v_new.status IN ('action_required', 'late') THEN 'reopened' ELSE 'reviewed' END;
    IF v_row.status = 'resolved' AND v_event = 'reviewed' THEN v_new.status := 'resolved'; END IF;
    UPDATE public.ediel_rule_reviews r
       SET status = v_new.status, due_on = v_new.due_on, due_at = v_new.due_at, input_refs = v_new.input_refs,
           outcome = v_new.outcome, locked_facts = v_new.locked_facts, rule_edition = v_new.rule_edition,
           review_hash = v_new.review_hash, last_reviewed_at = now(),
           responsible_user_id = coalesce(r.responsible_user_id, v_responsible),
           resolved_at = CASE WHEN v_new.status = 'resolved' THEN r.resolved_at END,
           resolved_by = CASE WHEN v_new.status = 'resolved' THEN r.resolved_by END,
           resolution = CASE WHEN v_new.status = 'resolved' THEN r.resolution END,
           resolution_reference = CASE WHEN v_new.status = 'resolved' THEN r.resolution_reference END
     WHERE r.company_id = p_company_id AND r.id = v_row.id
     RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.ediel_rule_review_events (company_id, review_id, event_type, actor_user_id, status, input_refs, outcome,
    documentation, rule_edition, responsible_user_id)
  VALUES (p_company_id, v_row.id, v_event, p_actor_user_id, v_row.status, v_row.input_refs, v_row.outcome, v_row.documentation,
    v_row.rule_edition, v_row.responsible_user_id);
  RETURN jsonb_build_object('result', CASE WHEN v_event = 'created' THEN 'created' ELSE 'changed' END, 'id', v_row.id, 'status', v_row.status);
END;
$$;

-- En behörig persons åtgärd: utse ansvarig, dokumentera underlag eller avgöra.
-- Dokumentationen är personens uppgifter; prövningsfunktionen körs på nytt efteråt.
CREATE FUNCTION public.gridex_ediel_rule_review_act_v1(p_company_id uuid, p_actor_user_id uuid, p_review_id uuid, p_action text, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_event text;
  v_note text := nullif(btrim(p_input ->> 'note'), '');
  v_reference text := nullif(btrim(p_input ->> 'reference'), '');
  v_responsible uuid;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_review_id IS NULL OR p_input IS NULL OR jsonb_typeof(p_input) <> 'object'
     OR p_action IS NULL OR p_action NOT IN ('assign', 'document', 'resolve') THEN
    RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_rule_reviews r WHERE r.company_id = p_company_id AND r.id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_action = 'assign' THEN
    v_responsible := (p_input ->> 'responsibleUserId')::uuid;
    IF v_responsible IS NULL OR NOT coalesce(public.gridex_actor_has_company_permission(v_responsible, p_company_id, 'metering.write'), false) THEN
      RAISE EXCEPTION 'ediel_rule_review_responsible_invalid' USING ERRCODE = '22023';
    END IF;
    IF v_row.responsible_user_id = v_responsible THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    UPDATE public.ediel_rule_reviews r SET responsible_user_id = v_responsible
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'assigned';
  ELSIF p_action = 'document' THEN
    IF v_row.status = 'resolved' THEN RAISE EXCEPTION 'ediel_rule_review_resolved' USING ERRCODE = '55000'; END IF;
    -- Ett stoppat ärende, t.ex. med återkallat mandat, kan avslutas men inte drivas vidare.
    IF v_row.outcome ->> 'result' = 'stopped' THEN RAISE EXCEPTION 'ediel_rule_review_stopped' USING ERRCODE = '55000'; END IF;
    IF jsonb_typeof(p_input -> 'documentation') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023'; END IF;
    IF v_row.documentation = p_input -> 'documentation' THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    UPDATE public.ediel_rule_reviews r SET documentation = p_input -> 'documentation',
        responsible_user_id = coalesce(r.responsible_user_id, p_actor_user_id)
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'documented';
  ELSE
    IF v_row.status = 'resolved' THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    IF v_note IS NULL OR length(v_note) > 1000 OR length(v_reference) > 300 THEN RAISE EXCEPTION 'ediel_rule_review_note_required' USING ERRCODE = '22023'; END IF;
    -- Sak.S07 och B.Q20: källan kräver ett uttryckligt besked, så avgörandet måste hänvisa till det.
    IF v_reference IS NULL AND v_row.rule_id IN ('Sak.S07', 'B.Q20') THEN RAISE EXCEPTION 'ediel_rule_review_reference_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.ediel_rule_reviews r SET status = 'resolved', resolved_at = now(), resolved_by = p_actor_user_id,
        resolution = v_note, resolution_reference = v_reference, responsible_user_id = coalesce(r.responsible_user_id, p_actor_user_id)
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'resolved';
  END IF;
  INSERT INTO public.ediel_rule_review_events (company_id, review_id, event_type, actor_user_id, status, input_refs, outcome,
    documentation, rule_edition, responsible_user_id, note, reference)
  VALUES (p_company_id, v_row.id, v_event, p_actor_user_id, v_row.status, v_row.input_refs, v_row.outcome, v_row.documentation,
    v_row.rule_edition, v_row.responsible_user_id, v_note, v_reference);
  RETURN jsonb_build_object('result', v_event, 'id', v_row.id, 'status', v_row.status);
END;
$$;

-- Öppna prövningar för schemalagd omprövning, äldst prövad först. Bara service_role.
CREATE FUNCTION public.gridex_ediel_rule_review_open_v1(p_rule_ids text[], p_subject_types text[], p_limit integer, p_company_id uuid DEFAULT NULL)
    RETURNS TABLE(id uuid, company_id uuid, environment text, rule_id text, subject_type text, subject_key text, metering_point_id uuid,
      status text, input_refs jsonb, outcome jsonb, documentation jsonb, locked_facts jsonb, responsible_user_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT r.id, r.company_id, r.environment, r.rule_id, r.subject_type, r.subject_key, r.metering_point_id, r.status, r.input_refs,
         r.outcome, r.documentation, r.locked_facts, r.responsible_user_id
    FROM public.ediel_rule_reviews r
   WHERE r.rule_id = ANY (p_rule_ids) AND r.subject_type = ANY (p_subject_types) AND r.status IN ('watch', 'action_required', 'late')
     AND (p_company_id IS NULL OR r.company_id = p_company_id)
   ORDER BY r.last_reviewed_at, r.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_open_v1(text[], text[], integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_open_v1(text[], text[], integer, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_act_v1(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_act_v1(uuid, uuid, uuid, text, jsonb) TO service_role;
