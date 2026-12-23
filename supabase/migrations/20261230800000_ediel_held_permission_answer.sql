-- KQ7, NY.44, R5.15, T.05: ett besked om tillstånd (Z14, Z15) som hålls för en handläggare ska ändå
-- besvaras i tid. När vi vet vilket tillstånd beskedet gäller och bara läget, datumet eller
-- kombinationen avviker sparas ett eget kvitto per anläggning. Kvittot bär bara svaret. Det öppnar,
-- stänger och ändrar inget och ger ingen åtkomst. Besked som redan är mottagna rörs inte.
SET lock_timeout = '5s';

CREATE TABLE gridex_received_sources.permission_held_answer_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_message_id uuid NOT NULL REFERENCES public.ediel_messages(id),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  environment text NOT NULL,
  payload_hash text NOT NULL,
  canonical_assessment_id uuid NOT NULL REFERENCES gridex_received_sources.validation_assessments(id),
  first_line_index integer NOT NULL,
  object_scope jsonb NOT NULL CHECK (jsonb_typeof(object_scope) = 'object'),
  permission_id uuid REFERENCES public.metering_permissions(id),
  held_reason text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Svaret får läsas först när mottagningen är sparad. Raden skrivs i ett delsteg, så xmin räcker inte.
  recorded_xact xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (source_message_id, first_line_index)
);
ALTER TABLE gridex_received_sources.permission_held_answer_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.permission_held_answer_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.permission_held_answer_receipts FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER permission_held_answer_immutable BEFORE UPDATE OR DELETE ON gridex_received_sources.permission_held_answer_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE TRIGGER permission_held_answer_no_truncate BEFORE TRUNCATE ON gridex_received_sources.permission_held_answer_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();

-- Får det hållna beskedet ett positivt svar? Alla andra skäl lämnas till handläggaren utan svar,
-- eftersom rätt svar då kan vara en avvisning.
CREATE FUNCTION gridex_received_sources.permission_held_answerable_v1(
  p_message public.ediel_messages, p_permission_id uuid, p_reason text, p_own jsonb
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
BEGIN
  IF p_own ->> 'projectionHeld' = 'true' OR nullif(p_own ->> 'li', '') IS NULL OR nullif(p_own ->> 'point', '') IS NULL
    OR nullif(p_own ->> 'permissionId', '') IS NULL THEN RETURN false; END IF;

  -- T.05: startdatumet avviker från vår begäran. Tillståndet och kunden är redan prövade.
  IF p_message.message_code = 'Z14' THEN
    RETURN p_permission_id IS NOT NULL AND p_reason = 'permission_report_start_review_required' AND p_own ->> 'status' = 'A74'
      AND nullif(p_own ->> 'customerIdentity', '') IS NOT NULL
      AND gridex_received_sources.permission_time_v1(p_own ->> 'reportStart') IS NOT NULL
      AND (p_own ->> 'reportEnd' IS NULL OR coalesce(gridex_received_sources.permission_time_v1(p_own ->> 'reportEnd')
        >= gridex_received_sources.permission_time_v1(p_own ->> 'reportStart'), false));
  END IF;

  IF p_message.message_code IS DISTINCT FROM 'Z15' OR gridex_received_sources.permission_time_v1(p_own ->> 'permissionEnd') IS NULL
    OR (p_own ->> 'status' IN ('A74', 'A75')) IS NOT TRUE THEN RETURN false; END IF;

  -- Ett återtagande (Z15C) som är helt okänt: varken ärendereferensen, tillståndet eller anläggningen
  -- finns i något tillstånd hos bolaget. Är någon av dem känd kan uppgifterna vara fel, och då inget svar.
  IF p_reason = 'permission_independent_source_unavailable' THEN
    RETURN p_own ->> 'reason' = 'Z24'
      AND NOT EXISTS (SELECT FROM public.metering_permissions p WHERE p.company_id = p_message.company_id
        AND (p.rff_li_reference = p_own ->> 'li' OR p.permission_id = p_own ->> 'permissionId' OR p.permission_reference = p_own ->> 'permissionId'))
      AND NOT EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_message.company_id
        AND (s.facility_id = p_own ->> 'point' OR s.metadata ->> 'permissionId' = p_own ->> 'permissionId'));
  END IF;

  -- NY.44, R5.15: tillståndet, anläggningen och koderna är kända, men de passar inte ihop med läget.
  RETURN p_permission_id IS NOT NULL
    AND p_reason IN ('permission_current_approved_source_required', 'z15c_status_unqualified', 'z15_mode_or_reason_unqualified',
      'mixed_z15_modes', 'z15c_original_ending_not_bound', 'z15c_current_own_site_snapshot_unavailable')
    AND (p_own ->> 'reason' = 'Z24' OR p_own ->> 'reason' IN ('S17', 'S18') AND p_own ->> 'endReason' IN ('B77', 'B78', 'B79', 'B80', 'E37')) IS TRUE
    AND EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_message.company_id AND s.metering_permission_id = p_permission_id
      AND s.facility_id = p_own ->> 'point' AND s.metadata ->> 'permissionId' = p_own ->> 'permissionId');
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.permission_held_answerable_v1(public.ediel_messages, uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Sparar svarskvittot och larmar. Ett fel här får aldrig stoppa mottagningen: då uteblir svaret och
-- handläggaren får larmet. Z15C larmar redan i z15c_handler_review_v1, och ett avvikande startdatum i
-- Z14 har redan en egen uppgift.
CREATE FUNCTION gridex_received_sources.permission_held_answer_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_message public.ediel_messages%ROWTYPE;
  v_entry jsonb;
  v_own jsonb;
  v_answered boolean;
  v_point uuid;
BEGIN
  SELECT * INTO STRICT v_message FROM public.ediel_messages WHERE id = NEW.source_message_id AND company_id = NEW.company_id;
  FOR v_entry, v_own IN
    SELECT x, o FROM jsonb_array_elements(NEW.manifest) x
      JOIN jsonb_array_elements(gridex_received_sources.permission_partition_wire_v1(v_message.raw_payload) -> 'objects') o
        ON o ->> 'firstLineIndex' = x #>> '{object,registers,0,segmentIndex}'
      WHERE x ->> 'status' = 'held' AND x ->> 'reason' IS DISTINCT FROM 'own_application_not_accepted'
  LOOP
    BEGIN
      v_answered := gridex_received_sources.permission_held_answerable_v1(v_message, (v_entry ->> 'permissionId')::uuid, v_entry ->> 'reason', v_own);
      IF v_answered THEN
        INSERT INTO gridex_received_sources.permission_held_answer_receipts (source_message_id, company_id, environment, payload_hash,
          canonical_assessment_id, first_line_index, object_scope, permission_id, held_reason, actor_user_id)
        VALUES (NEW.source_message_id, NEW.company_id, NEW.environment, NEW.payload_hash, NEW.canonical_assessment_id,
          (v_own ->> 'firstLineIndex')::integer, v_entry -> 'object', (v_entry ->> 'permissionId')::uuid, v_entry ->> 'reason', NEW.actor_user_id);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_answered := false;
      RAISE WARNING 'permission_held_answer_not_recorded: % (%)', v_message.id, SQLSTATE;
    END;
    CONTINUE WHEN v_own ->> 'reason' = 'Z24' OR v_message.message_code = 'Z14' AND v_entry ->> 'reason' = 'permission_report_start_review_required';
    BEGIN
      SELECT (array_agg(mp.id))[1] INTO v_point FROM public.metering_points mp
        WHERE mp.company_id = NEW.company_id AND mp.metering_point_id = v_own ->> 'point' HAVING count(*) = 1;
      PERFORM public.gridex_ediel_rule_review_record_v1(NEW.company_id, NEW.actor_user_id, jsonb_build_object(
        'environment', NEW.environment, 'ruleId', 'NY.44',
        'subjectType', CASE v_message.message_code WHEN 'Z14' THEN 'permission_decision' ELSE 'permission_ending' END,
        'subjectKey', v_message.id::text || ':' || (v_own ->> 'firstLineIndex'), 'meteringPointId', v_point,
        'status', 'action_required', 'ruleEdition', 'R44.5.6',
        'inputRefs', jsonb_build_object('edielMessageId', v_message.id, 'permissionId', v_entry -> 'permissionId', 'segmentIndex', v_own -> 'firstLineIndex',
          'caseReference', v_own -> 'li', 'heldReason', v_entry -> 'reason'),
        'outcome', jsonb_build_object('result', CASE WHEN v_message.message_code = 'Z14' THEN 'held_z14_unanswered'
          WHEN v_answered THEN 'held_z15_answered' ELSE 'held_z15_unanswered' END)));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'permission_held_review_not_recorded: % (%)', v_message.id, SQLSTATE;
    END;
  END LOOP;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.permission_held_answer_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER permission_held_answer_tg AFTER INSERT ON gridex_received_sources.permission_partition_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_held_answer_v1();

-- Svarsunderlaget läser båda kvittona med exakt samma kontroller. Verkställda anläggningar ger samma
-- svar som förut. Resten av funktionerna är oförändrade, och okända ändringar stoppar migreringen.
DO $patch$
DECLARE
  v_signature regprocedure := 'gridex_received_sources.committed_permission_effects_v1(uuid,uuid,integer[])'::regprocedure;
  v_body text := pg_get_functiondef(v_signature);
  v_old text; v_new text; v_step integer := 0;
BEGIN
  FOR v_old, v_new IN VALUES
    ('e gridex_received_sources.permission_effect_receipts%rowtype;', 'e record;'),
    ('SELECT x.* FROM gridex_received_sources.permission_effect_receipts x WHERE x.source_message_id=m.id AND x.company_id=c AND(tx IS NULL OR x.xmin::text<>tx) ORDER BY x.permission_id LOOP',
     $new$SELECT * FROM (SELECT x.id,x.payload_hash,x.canonical_assessment_id,x.object_scopes,x.applied_at,x.permission_id,0 kind,0 line,jsonb_build_object('previousState',x.previous_state,'previousSites',x.previous_sites,'resultingState',x.resulting_state,'resultingSites',x.resulting_sites,'sourceOriginalId',x.qualified_original_message_id,'objectScopes',x.object_scopes) facts
   FROM gridex_received_sources.permission_effect_receipts x WHERE x.source_message_id=m.id AND x.company_id=c AND(tx IS NULL OR x.xmin::text<>tx)
  UNION ALL SELECT h.id,h.payload_hash,h.canonical_assessment_id,jsonb_build_array(h.object_scope),h.recorded_at,h.permission_id,1,h.first_line_index,jsonb_build_object('heldAnswer',to_jsonb(h))
   FROM gridex_received_sources.permission_held_answer_receipts h WHERE h.source_message_id=m.id AND h.company_id=c AND h.environment=m.environment AND h.recorded_xact IS DISTINCT FROM pg_current_xact_id_if_assigned()) own ORDER BY kind,permission_id,line LOOP$new$),
    ($old$jsonb_build_object('previousState',e.previous_state,'previousSites',e.previous_sites,'resultingState',e.resulting_state,'resultingSites',e.resulting_sites,'sourceOriginalId',e.qualified_original_message_id,'objectScopes',e.object_scopes)::text$old$, 'e.facts::text')
  LOOP
    v_step := v_step + 1;
    IF (length(v_body) - length(replace(v_body, v_old, ''))) IS DISTINCT FROM length(v_old) THEN RAISE EXCEPTION 'permission_held_answer_basis_changed:%', v_step; END IF;
    v_body := replace(v_body, v_old, v_new);
  END LOOP;
  EXECUTE v_body;

  -- Spärren vid sändning: ett hållet besked har inget eget skifte av tillståndet att visa upp.
  v_body := pg_get_functiondef('gridex_ediel_ack_replay.prodat_permission_scope_projection_v2(uuid,text,uuid,text)'::regprocedure);
  v_old := $old$      AND r.permission_id=t.permission_id AND r.payload_hash=h);
$old$;
  v_new := v_old || $new$  IF transitions IS NULL AND jsonb_array_length(committed)>0 AND NOT EXISTS(SELECT FROM jsonb_array_elements(committed)e
    WHERE NOT EXISTS(SELECT FROM gridex_received_sources.permission_held_answer_receipts a
     WHERE a.id::text=e->>'receiptId' AND a.company_id=c AND a.environment=env AND a.source_message_id=sourceid AND a.payload_hash=h)) THEN
   transitions:='[]'::jsonb;
  END IF;
$new$;
  IF (length(v_body) - length(replace(v_body, v_old, ''))) IS DISTINCT FROM length(v_old) THEN RAISE EXCEPTION 'permission_held_answer_scope_changed'; END IF;
  EXECUTE replace(v_body, v_old, v_new);
END
$patch$;
