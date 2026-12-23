-- NY.44: avviker nätföretagets avslut (Z15V eller Z15VH) från det väntade tas det emot och
-- stänger som vanligt, men en handläggare får kontrollera det. Avslut som redan är mottagna rörs inte.
-- Ett återtagande (Z15C) hör till z15c_handler_review_v1.

-- Varför ett genomfört avslut för en anläggning avviker. NULL när det är som väntat. En upptagen
-- Z18V väntar funktionen högst två sekunder på. p_busy: den väntan är redan förbrukad för meddelandet.
CREATE OR REPLACE FUNCTION gridex_received_sources.z15_ending_deviation_v1(
  p_message public.ediel_messages, p_permission_id uuid, p_own jsonb, p_busy boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_permission public.metering_permissions%ROWTYPE;
  v_sent public.ediel_messages%ROWTYPE;
  v_wire jsonb;
  v_lines jsonb;
  v_requested date[];
  v_withdrawn_at timestamptz;
  v_refused boolean;
  v_vague boolean;
  v_proven boolean;
  v_unclear boolean := false;
  v_rejected boolean := false;
  v_later boolean := false;
  v_earlier boolean := false;
BEGIN
  IF p_own ->> 'status' IS DISTINCT FROM 'A75'
    OR (p_own ->> 'reason' = 'S17' AND p_own ->> 'endReason' IN ('B78', 'B79', 'B80', 'E37')
      OR p_own ->> 'reason' = 'S18' AND p_own ->> 'endReason' = 'B77') IS NOT TRUE THEN
    RETURN '{"result": "z15_unexpected_combination"}'::jsonb;
  END IF;
  SELECT * INTO STRICT v_permission FROM public.metering_permissions WHERE company_id = p_message.company_id AND id = p_permission_id;

  -- Z15VH ska ha slutdatumet från vår Z13VH.
  IF p_own ->> 'reason' = 'S18' THEN
    SELECT array_agg(DISTINCT gridex_received_sources.permission_date_v1(o ->> 'reportEnd')) INTO v_requested
      FROM public.ediel_messages m
      CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.permission_partition_wire_v1(m.raw_payload) -> 'objects') o
      WHERE m.company_id = p_message.company_id AND m.message_code = 'Z13'
        AND m.id = coalesce(v_permission.source_z13_message_id, v_permission.outbound_z13_message_id)
        AND o ->> 'li' = p_own ->> 'li' AND (o ->> 'point' IS NULL OR o ->> 'point' = p_own ->> 'point');
    IF cardinality(v_requested) IS DISTINCT FROM 1 OR v_requested[1] IS NULL THEN RETURN '{"result": "z15_not_checked"}'::jsonb; END IF;
    RETURN CASE WHEN v_requested[1] IS DISTINCT FROM gridex_received_sources.permission_date_v1(p_own ->> 'permissionEnd') THEN
      jsonb_build_object('result', 'z15_vh_end_date_differs', 'requestedEndDate', v_requested[1],
        'endDate', gridex_received_sources.permission_date_v1(p_own ->> 'permissionEnd')) END;
  END IF;
  IF p_own ->> 'endReason' <> 'B80' THEN RETURN NULL; END IF;

  -- B80 väntas bara efter en egen Z18V, skickad innan avslutet kom in och inte avvisad. Har
  -- nätföretaget återtagit ett avslut som kan bygga på en uppsägning eller en återkallelse ska den vara
  -- skickad efter det senaste återtagandet. Ett återtaget avslut av annat skäl ändrar inte vår uppsägning.
  SELECT max(coalesce(m.message_received_at, tr.applied_at)) INTO v_withdrawn_at
    FROM gridex_received_sources.permission_effect_transitions_v1 tr
    JOIN public.ediel_messages m ON m.company_id = tr.company_id AND m.id = tr.source_message_id
    WHERE tr.company_id = p_message.company_id AND tr.permission_id = p_permission_id AND tr.qualified_expected_message_code = 'Z15'
      AND EXISTS (SELECT FROM jsonb_array_elements(tr.resulting_state #> '{metadata,z15,objects}') x
        WHERE x ->> 'reason' = 'Z24' AND x ->> 'endReason' IN ('B79', 'B80') AND x ->> 'point' = p_own ->> 'point');
  -- Tillståndet pekar bara på den Z18V som senast kopplades. En rättad kan sakna koppling, så kundens
  -- övriga söks också. Anläggningen och ärendereferensen i meddelandet avgör. Datumet får skilja.
  FOR v_sent IN SELECT m.* FROM public.ediel_messages m
    WHERE m.company_id = p_message.company_id AND m.environment = p_message.environment
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z18'
      AND m.status <> 'cancelled' AND m.message_sent_at IS NOT NULL
      AND (m.id = v_permission.outbound_z18_message_id OR m.customer_id = v_permission.customer_id)
    ORDER BY m.message_sent_at DESC
  LOOP
    v_wire := gridex_received_sources.permission_partition_wire_v1(v_sent.raw_payload);
    IF v_wire IS NULL THEN v_unclear := true; CONTINUE; END IF;
    SELECT jsonb_agg(o -> 'firstLineIndex') INTO v_lines FROM jsonb_array_elements(v_wire -> 'objects') o
      WHERE o ->> 'li' = p_own ->> 'li' AND (o ->> 'point' IS NULL OR o ->> 'point' = p_own ->> 'point');
    CONTINUE WHEN v_lines IS NULL;
    IF v_sent.message_sent_at <= v_withdrawn_at THEN v_earlier := true; CONTINUE; END IF;
    -- Anläggningarna i en Z18V kan ha samma ärendereferens, så raden i meddelandet avgör vilken som
    -- avvisades. Saknas raden i kvittot är det oklart.
    SELECT bool_or(c.ack_scope <> 'object' OR v_lines @> (x #> '{physicalReference,firstLineIndex}')),
        bool_or(c.ack_scope = 'object' AND x #> '{physicalReference,firstLineIndex}' IS NULL AND x ->> 'reference' = p_own ->> 'li')
      INTO v_refused, v_vague
      FROM gridex_ack_authority.source_correlations c CROSS JOIN LATERAL jsonb_array_elements(c.scope_outcomes) x
      WHERE c.company_id = v_sent.company_id AND c.environment = v_sent.environment AND c.source_message_id = v_sent.id
        AND x ->> 'outcome' = 'negative';
    IF v_refused THEN v_rejected := true; CONTINUE; END IF;
    IF v_sent.message_sent_at > p_message.message_received_at THEN v_later := true; CONTINUE; END IF;
    IF v_vague OR p_busy OR p_message.message_received_at IS NULL THEN v_unclear := true; CONTINUE; END IF;
    BEGIN
      v_proven := gridex_received_sources.sent_source_is_current_v1(v_sent);
    EXCEPTION
      WHEN lock_not_available THEN RETURN '{"result": "z15_not_checked", "busy": true}'::jsonb;
      WHEN OTHERS THEN v_proven := false;
    END;
    IF v_proven THEN RETURN NULL; END IF;
    v_unclear := true;
  END LOOP;
  RETURN jsonb_build_object('result', CASE WHEN v_unclear THEN 'z15_not_checked'
    WHEN v_rejected THEN 'z15_own_termination_rejected'
    WHEN v_later THEN 'z15_own_termination_later'
    WHEN v_earlier THEN 'z15_no_new_termination' ELSE 'z15_no_own_termination' END);
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15_ending_deviation_v1(public.ediel_messages, uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Ett larm per anläggning. Det öppnar, stänger och skickar inget. Ett fel här får aldrig stoppa
-- mottagningen: då får handläggaren kontrollera själv, och går inte det heller att spara loggas det.
CREATE OR REPLACE FUNCTION gridex_received_sources.z15_ending_review_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_message public.ediel_messages%ROWTYPE;
  v_permission_id uuid;
  v_own jsonb;
  v_found jsonb;
  v_busy boolean := false;
  v_point uuid;
BEGIN
  SELECT * INTO v_message FROM public.ediel_messages WHERE id = NEW.source_message_id AND company_id = NEW.company_id AND message_code = 'Z15';
  IF v_message.id IS NULL THEN RETURN NEW; END IF;
  FOR v_permission_id, v_own IN
    SELECT (x ->> 'permissionId')::uuid, o FROM jsonb_array_elements(NEW.manifest) x
      JOIN jsonb_array_elements(gridex_received_sources.permission_partition_wire_v1(v_message.raw_payload) -> 'objects') o
        ON o ->> 'firstLineIndex' = x #>> '{object,registers,0,segmentIndex}'
      WHERE o ->> 'reason' IN ('S17', 'S18') AND x ->> 'status' = 'applied'
  LOOP
    BEGIN
      v_found := gridex_received_sources.z15_ending_deviation_v1(v_message, v_permission_id, v_own, v_busy);
    EXCEPTION WHEN OTHERS THEN v_found := '{"result": "z15_not_checked"}'::jsonb;
    END;
    CONTINUE WHEN v_found IS NULL;
    v_busy := v_busy OR v_found ? 'busy';
    BEGIN
      SELECT (array_agg(mp.id))[1] INTO v_point FROM public.metering_points mp
        WHERE mp.company_id = NEW.company_id AND mp.metering_point_id = v_own ->> 'point' HAVING count(*) = 1;
      PERFORM public.gridex_ediel_rule_review_record_v1(NEW.company_id, NEW.actor_user_id, jsonb_build_object(
        'environment', NEW.environment, 'ruleId', 'NY.44', 'subjectType', 'permission_ending',
        'subjectKey', v_message.id::text || ':' || (v_own ->> 'firstLineIndex'), 'meteringPointId', v_point,
        'status', 'action_required', 'ruleEdition', 'R44.5.6',
        'inputRefs', jsonb_build_object('edielMessageId', v_message.id, 'permissionId', v_permission_id, 'segmentIndex', v_own -> 'firstLineIndex',
          'caseReference', v_own -> 'li', 'messageType', CASE v_own ->> 'reason' WHEN 'S17' THEN 'Z15V' ELSE 'Z15VH' END,
          'permissionStatus', v_own -> 'status', 'endReason', v_own -> 'endReason') || (v_found - 'result' - 'busy'),
        'outcome', jsonb_build_object('result', v_found -> 'result')));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'z15_ending_review_not_recorded: % (%)', v_message.id, SQLSTATE;
    END;
  END LOOP;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15_ending_review_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS z15_ending_review_tg ON gridex_received_sources.permission_partition_receipts;
CREATE TRIGGER z15_ending_review_tg AFTER INSERT ON gridex_received_sources.permission_partition_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.z15_ending_review_v1();
