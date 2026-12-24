-- r4456: KQ7, NY.44, R5.15. Den första prövningen och dess svar ligger kvar.
-- Handläggaren kan begära att den ordinarie prövningen körs på nytt.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- KQ7 gäller svaret, också när det finns underlag för ett positivt svar
-- men avslutet fortfarande hålls. Tidpunkten flyttas aldrig vid omprövning.
CREATE FUNCTION gridex_received_sources.held_ending_deadline_v1(received timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF received IS NOT NULL AND isfinite(received)
    AND gridex_ediel_rules.param('ACK-FRIST-30MIN', 'enhet', received) #>> '{}' = 'minuter' THEN
    RETURN received + make_interval(mins => (gridex_ediel_rules.param('ACK-FRIST-30MIN', 'langd', received) #>> '{}')::integer);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.held_ending_deadline_v1(timestamptz) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE target regprocedure; old_part text; new_part text; body text;
BEGIN
  FOR target, old_part, new_part IN VALUES
    ('gridex_received_sources.permission_held_answer_v1()'::regprocedure,
     $old$'subjectType', 'permission_ending', 'outcome'$old$,
     $new$'subjectType', 'permission_ending', 'dueAt', v_due, 'outcome'$new$),
    ('gridex_received_sources.z15c_handler_review_v1()'::regprocedure,
     $old$'caseReference', v_own -> 'li'),
      'outcome', jsonb_build_object('result', 'z15c_' || v_reason)$old$,
     $new$'caseReference', v_own -> 'li') || CASE WHEN v_entry ->> 'status' = 'held'
          THEN jsonb_build_object('heldReason', v_entry ->> 'reason') ELSE '{}'::jsonb END,
      'dueAt', CASE WHEN v_entry ->> 'status' = 'held' THEN gridex_received_sources.held_ending_deadline_v1(v_message.message_received_at) END,
      'outcome', jsonb_build_object('result', 'z15c_' || v_reason)$new$),
    -- Ett redan utfärdat svarsunderlag för ett hållet objekt fortsätter
    -- att vara det enda svarsunderlaget även om tillståndet senare ändras.
    ('gridex_received_sources.committed_permission_effects_v1(uuid,uuid,integer[])'::regprocedure,
     $old$FOR scope IN SELECT value FROM jsonb_array_elements(e.object_scopes) LOOP$old$,
     $new$FOR scope IN SELECT value FROM jsonb_array_elements(e.object_scopes) LOOP
   CONTINUE WHEN m.message_code='Z15' AND e.kind=0 AND EXISTS(
     SELECT FROM gridex_received_sources.permission_held_answer_receipts h WHERE h.source_message_id=m.id
       AND h.company_id=c AND h.environment=m.environment AND h.payload_hash=e.payload_hash
       AND h.permission_id=e.permission_id AND h.canonical_assessment_id=e.canonical_assessment_id
       AND h.first_line_index=(scope#>>'{registers,0,segmentIndex}')::integer AND h.object_scope=scope);$new$)
  LOOP
    body := pg_get_functiondef(target);
    IF array_length(string_to_array(body, old_part), 1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'ediel_held_ending_prerequisite_changed: %', target USING ERRCODE='55000';
    END IF;
    EXECUTE replace(body, old_part, new_part);
  END LOOP;
END $migration$;

-- Z15. Upprepad vanlig mottagning ska fortfarande ge det första resultatet.
-- Här är endast det tidigare hållna objektet aktuellt. Ingen får ange
-- tillstånd, kund, datum eller anläggning från formuläret.
CREATE FUNCTION gridex_received_sources.review_permission_ending_v1(
  m public.ediel_messages, actor uuid, line_no integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  receipt gridex_received_sources.permission_partition_receipts;
  wire jsonb; own jsonb; app jsonb; legal jsonb; entry jsonb; scope jsonb;
  ids uuid[]; sources uuid[]; result jsonb; effect uuid; deviation jsonb;
BEGIN
  SELECT * INTO receipt FROM gridex_received_sources.permission_partition_receipts r
    WHERE r.company_id=m.company_id AND r.source_message_id=m.id AND r.environment=m.environment
      AND r.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT x INTO entry FROM jsonb_array_elements(receipt.manifest) x
    WHERE x->>'status'='held' AND x#>>'{object,registers,0,segmentIndex}'=line_no::text;
  IF NOT FOUND THEN RETURN NULL; END IF;
  scope := entry->'object';
  wire := gridex_received_sources.permission_partition_wire_v1(m.raw_payload);
  SELECT x INTO own FROM jsonb_array_elements(wire->'objects') x WHERE x->>'firstLineIndex'=line_no::text;
  IF own IS NULL OR wire->>'code' IS DISTINCT FROM 'Z15' OR own->>'projectionHeld'='true'
    OR own->>'point' IS DISTINCT FROM scope->>'objectId' OR own->>'identityAgency' IS DISTINCT FROM scope->>'identityAgency'
    OR scope->>'messageReference' IS DISTINCT FROM wire->>'messageReference' OR scope->>'messageIndex' IS DISTINCT FROM '0'
    OR (SELECT jsonb_agg((r->>'segmentIndex')::integer ORDER BY (r->>'segmentIndex')::integer)
        FROM jsonb_array_elements(scope->'registers') r) IS DISTINCT FROM own->'lineIndexes'
  THEN RETURN NULL; END IF;
  legal := gridex_ediel_inbound_context.require_v1(m.company_id,m.id);
  IF legal->>'actorRole' IS DISTINCT FROM 'energy_service_company' OR legal->>'legalEdielId' IS DISTINCT FROM wire->>'receiver'
    OR legal->>'environment' IS DISTINCT FROM m.environment OR legal->>'family' IS DISTINCT FROM m.message_family
    OR legal->>'code' IS DISTINCT FROM m.message_code THEN RETURN NULL; END IF;
  app := gridex_received_sources.require_prodat_application_objects_v1(m.company_id,m.id);
  IF app->>'assessmentId' IS DISTINCT FROM receipt.canonical_assessment_id::text OR app->>'headerDecision' IS DISTINCT FROM 'accepted'
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(app->'objects') x
      WHERE x-'applicationDecision'-'reasonCodes'=scope AND x->>'applicationDecision'='accepted')
    OR gridex_received_sources.prodat_application_object_accepted_v1(m.company_id,m.id,receipt.canonical_assessment_id,scope) IS NOT TRUE
  THEN RETURN NULL; END IF;

  -- Samma urval av vår Z13 och samma låsordning som vid mottagningen.
  SELECT array_agg(p.id) INTO ids FROM public.metering_permissions p JOIN public.ediel_messages z
    ON z.id=coalesce(p.source_z13_message_id,p.outbound_z13_message_id) AND z.company_id=p.company_id AND z.environment=m.environment
    WHERE p.company_id=m.company_id AND p.rff_li_reference=nullif(own->>'li','');
  IF cardinality(ids) IS DISTINCT FROM 1 OR (entry->>'permissionId' IS NOT NULL AND entry->>'permissionId'<>ids[1]::text)
    OR EXISTS (SELECT FROM gridex_received_sources.permission_effect_transitions_v1 t
      WHERE t.company_id=m.company_id AND t.source_message_id=m.id AND t.permission_id=ids[1])
  THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT source ORDER BY source) INTO sources FROM (
    SELECT coalesce(p.source_z13_message_id,p.outbound_z13_message_id) source FROM public.metering_permissions p
      WHERE p.company_id=m.company_id AND p.id=ids[1]
    UNION SELECT p.outbound_z18_message_id FROM public.metering_permissions p WHERE p.company_id=m.company_id AND p.id=ids[1]
    UNION SELECT t.source_message_id FROM gridex_received_sources.permission_effect_transitions_v1 t
      WHERE t.company_id=m.company_id AND t.permission_id=ids[1]
  ) s WHERE source IS NOT NULL;
  IF cardinality(sources)>16384 THEN RETURN NULL; END IF;
  PERFORM FROM public.ediel_messages s WHERE s.company_id=m.company_id AND s.id=ANY(sources) ORDER BY s.id FOR UPDATE;
  PERFORM FROM public.metering_permissions p WHERE p.company_id=m.company_id AND p.id=ids[1] FOR UPDATE;
  PERFORM FROM public.metering_permission_sites s WHERE s.company_id=m.company_id AND s.metering_permission_id=ids[1] ORDER BY s.id FOR UPDATE;
  IF EXISTS (SELECT FROM public.metering_permissions p WHERE p.company_id=m.company_id AND p.id=ids[1]
      AND (NOT coalesce(p.source_z13_message_id,p.outbound_z13_message_id)=ANY(sources)
        OR NOT p.outbound_z18_message_id=ANY(sources)))
    OR EXISTS (SELECT FROM gridex_received_sources.permission_effect_transitions_v1 t
      WHERE t.company_id=m.company_id AND t.permission_id=ids[1] AND NOT t.source_message_id=ANY(sources))
  THEN RETURN NULL; END IF;
  wire := (wire-'objects') || jsonb_build_object('objects',jsonb_build_array(own));
  result := gridex_received_sources.apply_permission_group_v1(m.company_id,m.id,actor,ids[1],wire,
    receipt.canonical_assessment_id,jsonb_build_array(scope),true);
  IF result->>'qualified' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
  result := gridex_received_sources.apply_permission_group_v1(m.company_id,m.id,actor,ids[1],wire,
    receipt.canonical_assessment_id,jsonb_build_array(scope));
  IF result->>'applied' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
  SELECT e.id INTO STRICT effect FROM gridex_received_sources.permission_effect_receipts e
    WHERE e.company_id=m.company_id AND e.source_message_id=m.id AND e.permission_id=ids[1]
      AND e.payload_hash=receipt.payload_hash AND e.canonical_assessment_id=receipt.canonical_assessment_id
      AND e.object_scopes=jsonb_build_array(scope);
  -- Även en senare verkställighet ska visa samma avvikelser som vid direkt
  -- verkställighet. Den öppna prövningen visar utfallet för handläggaren.
  IF own->>'reason' IN ('S17','S18') THEN
    deviation := gridex_received_sources.z15_ending_deviation_v1(m,ids[1],own,false);
  END IF;
  RETURN jsonb_build_object('effectId',effect,'deviation',deviation->>'result');
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.review_permission_ending_v1(public.ediel_messages,uuid,integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_ediel_review_held_ending_v1(
  p_company_id uuid, p_actor_user_id uuid, p_review_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  review public.ediel_rule_reviews; m public.ediel_messages;
  effect uuid; line_no integer; applied jsonb; code text;
  held constant jsonb := '{"result":"held"}';
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' OR p_actor_user_id IS NULL
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE='42501';
  END IF;
  IF nullif(btrim(p_note),'') IS NULL OR length(p_note)>1000 THEN
    RAISE EXCEPTION 'ediel_rule_review_note_required' USING ERRCODE='22023';
  END IF;
  SELECT s.message_code INTO code FROM public.ediel_rule_reviews r JOIN public.ediel_messages s
    ON s.id=(r.input_refs->>'edielMessageId')::uuid AND s.company_id=r.company_id AND s.environment=r.environment
    WHERE r.id=p_review_id AND r.company_id=p_company_id AND s.direction='inbound' AND s.message_family='PRODAT'
      AND s.message_code IN ('Z05','Z15');
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE='P0002'; END IF;
  IF code='Z15' THEN PERFORM gridex_service_permission.lock_request_writer_v1();
  ELSE PERFORM gridex_supply_rescission.lock_original_v1(); END IF;
  SELECT s.* INTO m FROM public.ediel_rule_reviews r JOIN public.ediel_messages s
    ON s.id=(r.input_refs->>'edielMessageId')::uuid AND s.company_id=r.company_id AND s.environment=r.environment
    WHERE r.id=p_review_id AND r.company_id=p_company_id AND s.direction='inbound' AND s.message_family='PRODAT'
      AND s.message_code=code FOR UPDATE OF s;
  PERFORM FROM public.user_profiles u WHERE u.id=p_actor_user_id FOR SHARE;
  PERFORM FROM auth.users u WHERE u.id=p_actor_user_id FOR SHARE;
  PERFORM FROM public.company_memberships cm WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id FOR SHARE;
  SELECT * INTO review FROM public.ediel_rule_reviews r WHERE r.company_id=p_company_id AND r.id=p_review_id FOR UPDATE;
  IF review.id IS NULL OR m.id IS NULL OR review.environment IS DISTINCT FROM m.environment
    OR review.input_refs->>'edielMessageId' IS DISTINCT FROM m.id::text
    OR NOT coalesce((review.rule_id='KQ7' AND review.subject_type='held_reply'
      AND review.input_refs->>'messageCode'=code AND review.outcome->>'result'='held_reply_unanswered')
      OR (code='Z15' AND review.rule_id='NY.44' AND ((review.subject_type='permission_ending'
        AND review.outcome->>'result'='held_z15_answered') OR review.subject_type='permission_ending_withdrawal')),false)
    OR coalesce(review.input_refs->>'segmentIndex','') !~ '^[0-9]{1,9}$'
    OR review.subject_key IS DISTINCT FROM m.id::text||':'||(review.input_refs->>'segmentIndex') THEN
    RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE='P0002';
  END IF;
  IF review.status NOT IN ('action_required','late') THEN RAISE EXCEPTION 'ediel_rule_review_resolved' USING ERRCODE='55000'; END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE
    OR NOT EXISTS (SELECT FROM public.company_memberships cm JOIN public.user_profiles u ON u.id=cm.user_id
      WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id AND cm.status='active' AND cm.is_active
        AND cm.accepted_at IS NOT NULL AND u.user_status='active') THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE='42501';
  END IF;
  line_no := (review.input_refs->>'segmentIndex')::integer;
  IF review.documentation ? 'endingEffectId' THEN
    IF code='Z05' THEN
      SELECT e.id INTO effect FROM gridex_received_sources.supply_object_effect_receipts e
        WHERE e.company_id=m.company_id AND e.environment=m.environment AND e.source_message_id=m.id
          AND e.first_line_index=line_no AND e.id::text=review.documentation->>'endingEffectId'
          AND e.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');
    ELSE
      SELECT e.id INTO effect FROM gridex_received_sources.permission_effect_receipts e
        WHERE e.company_id=m.company_id AND e.source_message_id=m.id AND e.id::text=review.documentation->>'endingEffectId'
          AND e.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
          AND e.object_scopes#>>'{0,registers,0,segmentIndex}'=line_no::text;
    END IF;
    IF effect IS NULL THEN RETURN held; END IF;
    RETURN jsonb_build_object('result','unchanged','messageCode',code,'effectId',effect);
  END IF;
  -- Varken ett tidigare avslag eller ett oklart svar får följas av positiv verkan.
  IF nullif(m.raw_payload,'') IS NULL OR EXISTS (SELECT FROM public.ediel_messages a
    WHERE a.company_id=m.company_id AND a.environment=m.environment AND a.related_message_id=m.id
      AND a.direction='outbound' AND a.message_family='APERAK' AND a.ack_outcome IS DISTINCT FROM 'positive')
  THEN RETURN held; END IF;
  IF code='Z15' THEN
    applied := gridex_received_sources.review_permission_ending_v1(m,p_actor_user_id,line_no);
    effect := (applied->>'effectId')::uuid;
    IF effect IS NULL THEN RETURN held; END IF;
  ELSE
    -- Den ordinarie leveransvägen äger alla datum, avtal och sakprövningar.
    -- Om en annan anläggning också skulle ändras, backa hela försöket.
    BEGIN
      applied := public.ediel_apply_supply_source_v1(p_company_id,m.id,p_actor_user_id);
      IF applied->>'applied' IS DISTINCT FROM 'true' OR applied->>'idempotent'='true'
        OR jsonb_array_length(applied->'effectReceiptIds') IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'ediel_rule_review_ending_held' USING ERRCODE='55000';
      END IF;
      SELECT e.id INTO effect FROM gridex_received_sources.supply_object_effect_receipts e
        WHERE e.company_id=m.company_id AND e.environment=m.environment AND e.source_message_id=m.id
          AND e.first_line_index=line_no AND e.id=(applied#>>'{effectReceiptIds,0}')::uuid
          AND e.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');
      IF NOT FOUND THEN RAISE EXCEPTION 'ediel_rule_review_ending_held' USING ERRCODE='55000'; END IF;
    EXCEPTION WHEN SQLSTATE '55000' THEN
      IF SQLERRM <> 'ediel_rule_review_ending_held' THEN RAISE; END IF;
      RETURN held;
    END;
  END IF;
  -- Verkställighet och beslut om fortsatt bevakning är skilda saker.
  -- Svarsfristen ligger kvar tills handläggaren har kontrollerat svaret.
  PERFORM public.gridex_ediel_rule_review_act_v1(p_company_id,p_actor_user_id,review.id,'document',
    jsonb_build_object('note',btrim(p_note),'documentation',coalesce(review.documentation,'{}'::jsonb) ||
      jsonb_strip_nulls(jsonb_build_object('endingEffectId',effect,'endingReviewedAt',clock_timestamp(),
        'endingReviewedBy',p_actor_user_id,'endingDeviation',CASE WHEN code='Z15' THEN applied->>'deviation' END))));
  RETURN jsonb_build_object('result','applied','messageCode',code,'effectId',effect);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_review_held_ending_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_review_held_ending_v1(uuid,uuid,uuid,text) TO service_role;
COMMIT;
