-- R44.5.6 6.5 / 10.3. Den öppna kön visar utgåvan. Ändrad returtyp kräver
-- att funktionen skapas på nytt. Samma urval, ordning, gräns och behörighet.
DROP FUNCTION IF EXISTS public.gridex_ediel_rule_review_open_v1(text[], text[], integer, uuid);
CREATE FUNCTION public.gridex_ediel_rule_review_open_v1(p_rule_ids text[], p_subject_types text[], p_limit integer, p_company_id uuid DEFAULT NULL)
    RETURNS TABLE(id uuid, company_id uuid, environment text, rule_id text, subject_type text, subject_key text, metering_point_id uuid,
      status text, input_refs jsonb, outcome jsonb, documentation jsonb, locked_facts jsonb, responsible_user_id uuid, rule_edition text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT r.id, r.company_id, r.environment, r.rule_id, r.subject_type, r.subject_key, r.metering_point_id, r.status, r.input_refs,
         r.outcome, r.documentation, r.locked_facts, r.responsible_user_id, r.rule_edition
    FROM public.ediel_rule_reviews r
   WHERE r.rule_id = ANY (p_rule_ids) AND r.subject_type = ANY (p_subject_types) AND r.status IN ('watch', 'action_required', 'late')
     AND (p_company_id IS NULL OR r.company_id = p_company_id)
   ORDER BY r.last_reviewed_at, r.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_open_v1(text[], text[], integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_open_v1(text[], text[], integer, uuid) TO service_role;

-- Jobb som börjar med ett objekt kan behöva flera regler, även tidigare avgjorda.
-- Nyckeln i svaret är regel-id, aldrig bara objektet eller bolaget.
CREATE OR REPLACE FUNCTION public.gridex_ediel_rule_review_editions_v1(p_company_id uuid, p_subject_type text, p_subject_key text)
    RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_object_agg(r.rule_id, r.rule_edition), '{}'::jsonb)
    FROM public.ediel_rule_reviews r
   WHERE r.company_id = p_company_id AND r.subject_type = p_subject_type AND r.subject_key = p_subject_key
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_editions_v1(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_editions_v1(uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_ediel_rule_review_record_v1(p_company_id uuid, p_actor_user_id uuid, p_review jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_new public.ediel_rule_reviews%ROWTYPE;
  v_event text;
  v_key text;
  v_responsible uuid;
  v_comparable_refs jsonb;
  v_digest_key text;
  -- Det som reglerna eller klockan avgör i ett utfall. Allt annat i utfallet är fakta, t.ex. vilket
  -- svar som har kommit (confirmationMessageId) eller mätpunktens avräkningsmetod. En ny nyckel
  -- räknas därför som fakta tills den står här: ett ändrat faktum får aldrig tappas bort tyst.
  v_verdict constant text[] := ARRAY['result', 'final', 'status', 'rule', 'question', 'route', 'externalCode', 'watch', 'standaloneChecks',
    'date', 'at', 'before', 'target', 'nominalDate', 'advisoryDate', 'deadline', 'limitAt', 'months', 'nominalYears', 'calendar',
    'assessment', 'missing', 'missingSteps', 'awaitsRegistration', 'alarm', 'decision', 'rulesSelected', 'regulationHeld'];
BEGIN
  IF p_company_id IS NULL OR p_review IS NULL OR jsonb_typeof(p_review) <> 'object'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_review) k WHERE k NOT IN ('environment', 'ruleId', 'subjectType', 'subjectKey',
       'meteringPointId', 'status', 'dueOn', 'dueAt', 'inputRefs', 'outcome', 'lockedFacts', 'ruleEdition', 'evaluatedEdition', 'responsibleUserId'))
     OR coalesce(p_review ->> 'status', '') NOT IN ('watch', 'action_required', 'observed', 'late')
     OR coalesce(length(p_review ->> 'ruleEdition'), 0) NOT BETWEEN 3 AND 120 THEN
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
  v_responsible := (p_review ->> 'responsibleUserId')::uuid;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'ediel_rule_review', p_company_id, v_new.rule_id,
    v_new.subject_type, v_new.subject_key), 0));
  SELECT * INTO v_row FROM public.ediel_rule_reviews r
    WHERE r.company_id = p_company_id AND r.rule_id = v_new.rule_id AND r.subject_type = v_new.subject_type
      AND r.subject_key = v_new.subject_key FOR UPDATE;
  -- Den aktiva utgåvan gäller bara en ny rad. En befintlig rad jämförs och sparas med sin egen, så
  -- ett byte av aktiv utgåva är aldrig i sig en ändring. Utgåvan står kvar i hashen: sparade rader
  -- har den där, och en annan beräkning hade fått varje rad att se ändrad ut.
  v_new.rule_edition := coalesce(v_row.rule_edition, p_review ->> 'ruleEdition');
  -- Avvisa en inaktuell beräkning om en annan process hann skapa raden med en annan
  -- utgåva. Äldre anrop och rena registreringar anger bara den aktiva utgåvan.
  IF p_review ? 'evaluatedEdition' AND p_review ->> 'evaluatedEdition' IS DISTINCT FROM v_new.rule_edition THEN
    RAISE EXCEPTION 'ediel_rule_review_edition_changed' USING ERRCODE = '40001';
  END IF;
  v_new.review_hash := encode(sha256(convert_to(jsonb_build_array(v_new.status, v_new.due_on, v_new.due_at, v_new.input_refs,
    v_new.outcome, v_new.locked_facts, v_new.rule_edition)::text, 'UTF8')), 'hex');
  IF v_row.id IS NULL THEN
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
    -- Bara de kända kontrollsummorna för EIFS 2025:1 är utgåveuppgifter. Jämför
    -- övriga fält som förut, inklusive paragraf, handläggarens kontroll och nya nycklar.
    -- Kopian används bara i jämförelsen. Ändra aldrig sparat underlag eller dess hash här.
    v_comparable_refs := v_new.input_refs;
    IF v_row.status = 'resolved' AND v_row.rule_edition <> p_review ->> 'ruleEdition' THEN
      IF v_row.rule_id ~ '^M(0[1-9]|1[0-3])$'
         AND v_row.input_refs #>> '{regulation,designation}' = 'EIFS 2025:1'
         AND jsonb_typeof(v_row.input_refs #> '{regulation,sha256}') = 'string'
         AND jsonb_typeof(v_new.input_refs #> '{regulation,sha256}') = 'string'
         AND v_row.input_refs #>> '{regulation,sha256}' ~ '^[0-9a-f]{64}$'
         AND v_new.input_refs #>> '{regulation,sha256}' ~ '^[0-9a-f]{64}$' THEN
        v_comparable_refs := jsonb_set(v_comparable_refs, '{regulation,sha256}', v_row.input_refs #> '{regulation,sha256}');
      ELSIF v_row.rule_id = 'J12' AND v_row.subject_type = 'regulation_source'
         AND v_row.input_refs ->> 'designation' = 'EIFS 2025:1' THEN
        FOREACH v_digest_key IN ARRAY ARRAY['sourceSha256', 'registerSha256'] LOOP
          IF jsonb_typeof(v_row.input_refs -> v_digest_key) = 'string'
             AND jsonb_typeof(v_new.input_refs -> v_digest_key) = 'string'
             AND v_row.input_refs ->> v_digest_key ~ '^[0-9a-f]{64}$'
             AND v_new.input_refs ->> v_digest_key ~ '^[0-9a-f]{64}$' THEN
            v_comparable_refs := jsonb_set(v_comparable_refs, ARRAY[v_digest_key], v_row.input_refs -> v_digest_key);
          END IF;
        END LOOP;
      END IF;
    END IF;
    -- Ett ärende som avgjordes enligt en annan utgåva än den aktiva prövas inte om på samma fakta:
    -- en annan bedömning kan då bero på den nya utgåvans regler. Bara nya fakta kan ändra det.
    IF v_row.review_hash = v_new.review_hash
       OR (v_row.status = 'resolved' AND v_row.rule_edition <> p_review ->> 'ruleEdition'
         AND v_row.input_refs = v_comparable_refs AND v_row.locked_facts = v_new.locked_facts
         AND v_row.outcome - v_verdict = v_new.outcome - v_verdict) THEN
      -- Bara prövningstiden, så att nästa körning börjar med de rader som väntat längst.
      UPDATE public.ediel_rule_reviews r SET last_reviewed_at = now() WHERE r.company_id = p_company_id AND r.id = v_row.id;
      RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status);
    END IF;
    -- En avgjord prövning öppnas igen bara om nytt underlag kräver åtgärd.
    v_event := CASE WHEN v_row.status = 'resolved' AND v_new.status IN ('action_required', 'late') THEN 'reopened' ELSE 'reviewed' END;
    IF v_row.status = 'resolved' AND v_event = 'reviewed' THEN v_new.status := 'resolved'; END IF;
    UPDATE public.ediel_rule_reviews r
       SET status = v_new.status, due_on = v_new.due_on, due_at = v_new.due_at, input_refs = v_new.input_refs,
           outcome = v_new.outcome, locked_facts = v_new.locked_facts,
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

REVOKE ALL ON FUNCTION public.gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb) TO service_role;
