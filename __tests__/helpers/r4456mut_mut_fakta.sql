-- R44.5.6 bredvid R44.3: en sparad regelprövning behåller utgåvan den skapades med.
--
-- gridex_ediel_rule_review_record_v1 (20261223200100) skrev över rule_edition med den aktiva
-- utgåvan och räknade den som en ändring. När den aktiva utgåvan byts hade nästa körning därför
-- bytt utgåva på alla öppna prövningar och öppnat avgjorda ärenden igen. Nu:
--   * bara en ny rad får utgåvan som anroparen skickar. En befintlig rad behåller sin, öppen eller
--     avgjord, också när underlaget ändras. Händelseloggen får radens egen utgåva;
--   * ett ärende som avgjordes enligt en annan utgåva lämnas orört när bara reglernas bedömning
--     skiljer. Ändrade fakta sparas som förut, även fakta som bara finns i utfallet;
--   * en prövning utan giltig utgåva avvisas även när raden redan finns.
-- I dag har alla rader samma utgåva som den aktiva, så inget ändras förrän den byts. Övrigt i
-- funktionen är oförändrat. Inga rader skrivs om. Migreringen kan köras om.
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
  -- Det som reglerna eller klockan avgör i ett utfall. Allt annat i utfallet är fakta, t.ex. vilket
  -- svar som har kommit (confirmationMessageId) eller mätpunktens avräkningsmetod. En ny nyckel
  -- räknas därför som fakta tills den står här: ett ändrat faktum får aldrig tappas bort tyst.
  v_verdict constant text[] := ARRAY['result', 'final', 'status', 'rule', 'question', 'route', 'externalCode', 'watch', 'standaloneChecks',
    'date', 'at', 'before', 'target', 'nominalDate', 'advisoryDate', 'deadline', 'limitAt', 'months', 'nominalYears', 'calendar',
    'assessment', 'missing', 'missingSteps', 'awaitsRegistration', 'alarm', 'decision', 'rulesSelected', 'regulationHeld', 'kind', 'confirmationMessageId'];
BEGIN
  IF p_company_id IS NULL OR p_review IS NULL OR jsonb_typeof(p_review) <> 'object'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_review) k WHERE k NOT IN ('environment', 'ruleId', 'subjectType', 'subjectKey',
       'meteringPointId', 'status', 'dueOn', 'dueAt', 'inputRefs', 'outcome', 'lockedFacts', 'ruleEdition', 'responsibleUserId'))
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
    -- Ett ärende som avgjordes enligt en annan utgåva än den aktiva prövas inte om på samma fakta:
    -- en annan bedömning kan då bero på den nya utgåvans regler. Bara nya fakta kan ändra det.
    IF v_row.review_hash = v_new.review_hash
       OR (v_row.status = 'resolved' AND v_row.rule_edition <> p_review ->> 'ruleEdition'
         AND v_row.input_refs = v_new.input_refs AND v_row.locked_facts = v_new.locked_facts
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
