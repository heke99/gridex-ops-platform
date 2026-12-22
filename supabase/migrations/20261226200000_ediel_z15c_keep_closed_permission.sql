-- NY.44, R5.15. Z15C återtar ett avslut och öppnar tillståndet igen, men inte när kunden har
-- återkallat hos oss, när vi själva har avslutat tillståndet eller när tidsgränsen har nåtts.
-- Meddelandet verkställs och besvaras ändå som vanligt. Tillståndet förblir som avslutet lämnade
-- det och en handläggare får en prövning att åtgärda.
--
-- * Prövningen görs per anläggning. En grupp kan öppnas delvis.
-- * Ett öppnat tillstånd behåller inte raderingstiden från det återtagna avslutet.
-- * En Z15C som inte hör till något avslut hos oss öppnar inget (som förut) och larmar nu också.
SET lock_timeout = '5s';

-- Varför anläggningen ska förbli stängd, eller NULL när Z15C får öppna den.
CREATE OR REPLACE FUNCTION gridex_received_sources.z15c_keep_closed_reason_v1(
  p_company_id uuid, p_permission_id uuid, p_point text, p_mode text, p_restored_sites jsonb, p_previous_state jsonb
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_termination public.ediel_messages%ROWTYPE;
  v_wire jsonb;
  v_live boolean;
  v_customer boolean;
  v_ended boolean;
  v_known boolean;
BEGIN
  -- Egen Z18V. En annullerad har aldrig gått ut. Kan den inte läsas gäller den hela tillståndet.
  SELECT m.* INTO v_termination FROM public.metering_permissions p
    JOIN public.ediel_messages m ON m.company_id = p.company_id AND m.id = p.outbound_z18_message_id
    WHERE p.company_id = p_company_id AND p.id = p_permission_id
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z18' AND m.status <> 'cancelled';
  IF v_termination.id IS NOT NULL THEN
    v_wire := gridex_received_sources.permission_wire_v1(v_termination.raw_payload);
    IF v_wire IS NULL OR EXISTS (SELECT FROM jsonb_array_elements(v_wire -> 'objects') o
      WHERE o ->> 'point' IS NULL OR o ->> 'point' = p_point) THEN
      RETURN 'own_termination';
    END IF;
  END IF;

  -- Medgivandena hos oss för just den här anläggningen. Finns inget medgivande avgör uppdraget.
  -- Ett enda gällande medgivande räcker för att tillståndet fortfarande behövs.
  WITH consent AS (
    SELECT a.status AS assignment_status, a.valid_to AS assignment_to, g.id AS grant_id, g.status AS grant_status, g.valid_to AS grant_to,
      (SELECT e.permission_termination_reason FROM public.ediel_service_evidence e
        WHERE e.company_id = a.company_id AND e.assignment_id = a.id AND e.kind = 'service_contract' AND e.status = 'verified'
          AND e.approved_assignment_version = a.scope_basis_version
          AND e.permission_termination_reason IS NOT NULL AND e.permission_termination_at <= now()
        ORDER BY e.permission_termination_reason = 'B79' DESC LIMIT 1) AS termination_reason
    FROM public.ediel_assignment_permission_links l
    JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id
    LEFT JOIN public.ediel_data_access_grants g ON g.company_id = l.company_id AND g.permission_link_id = l.id
      AND g.assignment_id = a.id AND g.status <> 'held' AND p_point = ANY (g.object_ids)
    WHERE l.company_id = p_company_id AND l.permission_id = p_permission_id
      AND a.status <> 'held' AND p_point = ANY (a.object_ids)
  ), decisive AS (
    SELECT * FROM consent WHERE grant_id IS NOT NULL OR NOT EXISTS (SELECT FROM consent WHERE grant_id IS NOT NULL)
  )
  SELECT coalesce(bool_or(assignment_status = 'active' AND (assignment_to IS NULL OR assignment_to > now())
        AND (grant_id IS NULL OR (grant_status = 'active' AND (grant_to IS NULL OR grant_to > now())))
        AND termination_reason IS NULL), false),
      coalesce(bool_or(assignment_status = 'revoked' OR termination_reason = 'B79'
        OR (grant_status = 'revoked' AND assignment_status <> 'ended')), false),
      coalesce(bool_or(assignment_status = 'ended' OR termination_reason IS NOT NULL), false),
      count(*) > 0
    INTO v_live, v_customer, v_ended, v_known FROM decisive;
  IF v_known AND NOT v_live THEN
    RETURN CASE WHEN v_customer THEN 'customer_revoked' WHEN v_ended THEN 'service_ended' ELSE 'time_limit_reached' END;
  END IF;

  -- Tillståndets egen tid (S17) och en gräns för mottagna uppgifter som gällde före avslutet.
  -- För historik (S18) är slutdatumet den historiska periodens slut, inte tillståndets. Har
  -- anläggningen redan ett tidigare avslut (permission_end_at) är det avslutet som gäller.
  IF (p_mode = 'S17' AND EXISTS (SELECT FROM jsonb_array_elements(p_restored_sites) s
        WHERE s ->> 'facility_id' = p_point AND s ->> 'permission_end_at' IS NULL AND (s ->> 'end_at')::timestamptz <= now()))
    OR (p_previous_state ->> 'status' NOT IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout')
        AND (p_previous_state ->> 'data_erase_at')::timestamptz <= now()) THEN
    RETURN 'time_limit_reached';
  END IF;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15c_keep_closed_reason_v1(uuid, uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Skrivaren. Samma kontrollerade ersättning som i 20261220000400: bara en känd föregångare ändras,
-- varje ställe ska finnas exakt en gång och inget annat än funktionskroppen får bli annorlunda.
DO $migration$
DECLARE
  signature CONSTANT text := 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)';
  predecessor_sha256 CONSTANT text := '48be4ff071fc25d8a6030fd161f74fcd3d460a033bf1ef7e9aa0b9e572f9e355';
  qualified_sha256 CONSTANT text := '75844765f089d02402fed290df83a4c17e1e6c66a4b8ace6bb7c25be3a2b1ad0';
  edits CONSTANT text[] := ARRAY[
    -- 1. Variabler.
    $old$qualified_original uuid; qualified_code text;$old$,
    $new$qualified_original uuid; qualified_code text;
 closed jsonb:='[]'; reopened jsonb:='[]'; keep text; restored_erase timestamptz;$new$,
    -- 2. Prövningen före återställningen av varje anläggning.
    $old$    UPDATE public.metering_permission_sites ps SET
     status=CASE WHEN mode='S17' AND old->>'status' IN ('approved','active')$old$,
    $new$    -- NY.44: an own revocation, own termination or reached limit outlives the reversal.
    keep:=gridex_received_sources.z15c_keep_closed_reason_v1(m.company_id,p.id,a->>'point',mode,prior.previous_sites,prior.previous_state);
    IF keep IS NOT NULL THEN closed:=closed||jsonb_build_array(jsonb_build_object('point',a->>'point','reason',keep));CONTINUE;END IF;
    reopened:=reopened||jsonb_build_array(a);
    IF prior.previous_state->>'status' NOT IN ('ended','cancelled','rejected_active','rejected_passive_timeout') THEN
     restored_erase:=least(restored_erase,(prior.previous_state->>'data_erase_at')::timestamptz);END IF;
    UPDATE public.metering_permission_sites ps SET
     status=CASE WHEN mode='S17' AND old->>'status' IN ('approved','active')$new$,
    -- 3. Tillståndets läge ändras bara när någon anläggning öppnades.
    $old$   SELECT tr.resulting_state->>'status' INTO next_status FROM gridex_received_sources.permission_effect_transitions_v1 tr$old$,
    $new$   IF jsonb_array_length(reopened)=0 THEN next_status:=p.status;ELSE
   SELECT tr.resulting_state->>'status' INTO next_status FROM gridex_received_sources.permission_effect_transitions_v1 tr$new$,
    $old$THEN(SELECT ps.end_at FROM public.metering_permission_sites ps WHERE ps.company_id=m.company_id AND ps.metering_permission_id=p.id) ELSE approved_end_at END WHERE id=p.id AND company_id=m.company_id;$old$,
    $new$THEN(SELECT ps.end_at FROM public.metering_permission_sites ps WHERE ps.company_id=m.company_id AND ps.metering_permission_id=p.id) ELSE approved_end_at END WHERE id=p.id AND company_id=m.company_id;
   -- The withdrawn ending must not leave its erasure time on an open permission.
   IF p.status='ended' AND next_status<>'ended' THEN UPDATE public.metering_permissions SET data_erase_at=restored_erase,data_erased_at=NULL WHERE id=p.id AND company_id=m.company_id;END IF;
   END IF;$new$,
    -- 4. Skälet sparas i tillståndets kvitto.
    $old$jsonb_build_object('z15',jsonb_build_object('edielMessageId',m.id,'reason',reason,'objects',wire->'objects'))$old$,
    $new$jsonb_build_object('z15',jsonb_build_object('edielMessageId',m.id,'reason',reason,'objects',wire->'objects')||CASE WHEN jsonb_array_length(closed)>0 THEN jsonb_build_object('closed',closed) ELSE '{}'::jsonb END)$new$,
    -- 5. Historikleveransen öppnas bara för öppnade anläggningar.
    $old$AND mode='S18' AND reason='Z24' THEN PERFORM gridex_vh_history.restore_v1(m.company_id,p.id,m.id,p_actor_user_id,wire);END IF;$old$,
    $new$AND mode='S18' AND reason='Z24' AND jsonb_array_length(reopened)>0 THEN PERFORM gridex_vh_history.restore_v1(m.company_id,p.id,m.id,p_actor_user_id,jsonb_set(wire,'{objects}',reopened));END IF;$new$
  ];
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure(signature);
  original pg_catalog.pg_proc%ROWTYPE;
  qualified pg_catalog.pg_proc%ROWTYPE;
  definition text;
  body text;
  actual_sha256 text;
  i integer;
BEGIN
  IF function_id IS NULL THEN RAISE EXCEPTION 'permission_ny44_predecessor_required' USING ERRCODE = '55000'; END IF;
  SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = function_id;
  actual_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(original.prosrc, 'UTF8')), 'hex');
  IF original.prosecdef IS DISTINCT FROM true
    OR original.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog', 'TimeZone=UTC']
    OR actual_sha256 NOT IN (predecessor_sha256, qualified_sha256) THEN
    RAISE EXCEPTION 'permission_ny44_predecessor_required' USING ERRCODE = '55000';
  END IF;
  IF actual_sha256 = qualified_sha256 THEN RETURN; END IF;

  body := original.prosrc;
  FOR i IN 1 .. cardinality(edits) BY 2 LOOP
    IF length(body) - length(replace(body, edits[i], '')) <> length(edits[i]) THEN
      RAISE EXCEPTION 'permission_ny44_predecessor_required' USING ERRCODE = '55000', DETAIL = i::text;
    END IF;
    body := replace(body, edits[i], edits[i + 1]);
  END LOOP;
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, original.prosrc, '')) <> length(original.prosrc)
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') IS DISTINCT FROM qualified_sha256 THEN
    RAISE EXCEPTION 'permission_ny44_definition_changed' USING ERRCODE = '55000',
      DETAIL = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex');
  END IF;
  EXECUTE replace(definition, original.prosrc, body);
  SELECT * INTO STRICT qualified FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF qualified.prosrc IS DISTINCT FROM body OR (to_jsonb(qualified) - 'prosrc') IS DISTINCT FROM (to_jsonb(original) - 'prosrc') THEN
    RAISE EXCEPTION 'permission_ny44_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$migration$;

-- Larmet. Mottagningen skriver ett enda kvitto per meddelande, i samma transaktion som effekten.
-- Larmet följer kvittot: finns effekten finns larmet, och ett omtag ger inget nytt.
CREATE OR REPLACE FUNCTION gridex_received_sources.z15c_handler_review_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_message public.ediel_messages%ROWTYPE;
  v_entry jsonb;
  v_own jsonb;
  v_permission uuid;
  v_reason text;
  v_point uuid;
BEGIN
  SELECT * INTO STRICT v_message FROM public.ediel_messages WHERE id = NEW.source_message_id AND company_id = NEW.company_id;
  IF v_message.message_code IS DISTINCT FROM 'Z15' THEN RETURN NEW; END IF;
  FOR v_entry, v_own IN
    SELECT x, o FROM jsonb_array_elements(NEW.manifest) x
      JOIN jsonb_array_elements(gridex_received_sources.permission_partition_wire_v1(v_message.raw_payload) -> 'objects') o
        ON o ->> 'firstLineIndex' = x #>> '{object,registers,0,segmentIndex}'
      WHERE o ->> 'reason' = 'Z24' AND x ->> 'status' IN ('applied', 'held')
  LOOP
    v_permission := (v_entry ->> 'permissionId')::uuid;
    IF v_entry ->> 'status' = 'held' THEN
      v_reason := 'ending_not_matched';
    ELSE
      SELECT c ->> 'reason' INTO v_reason FROM public.metering_permissions p, jsonb_array_elements(p.metadata #> '{z15,closed}') c
        WHERE p.company_id = NEW.company_id AND p.id = v_permission AND p.metadata #>> '{z15,edielMessageId}' = v_message.id::text
          AND c ->> 'point' = v_own ->> 'point';
      IF v_reason IS NULL AND NOT EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = NEW.company_id
        AND s.metering_permission_id = v_permission AND s.facility_id = v_own ->> 'point' AND s.status IN ('approved', 'active')) THEN
        v_reason := 'earlier_ending';
      END IF;
    END IF;
    CONTINUE WHEN v_reason IS NULL;
    SELECT (array_agg(mp.id))[1] INTO v_point FROM public.metering_points mp
      WHERE mp.company_id = NEW.company_id AND mp.metering_point_id = v_own ->> 'point' HAVING count(*) = 1;
    PERFORM public.gridex_ediel_rule_review_record_v1(NEW.company_id, NEW.actor_user_id, jsonb_build_object(
      'environment', NEW.environment, 'ruleId', 'NY.44', 'subjectType', 'permission_ending_withdrawal',
      'subjectKey', v_message.id::text || ':' || (v_own ->> 'firstLineIndex'), 'meteringPointId', v_point,
      'status', 'action_required', 'ruleEdition', 'R44.5.6',
      'inputRefs', jsonb_build_object('edielMessageId', v_message.id, 'permissionId', v_permission, 'segmentIndex', v_own -> 'firstLineIndex'),
      'outcome', jsonb_build_object('result', 'z15c_' || v_reason)));
  END LOOP;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15c_handler_review_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS z15c_handler_review_tg ON gridex_received_sources.permission_partition_receipts;
CREATE TRIGGER z15c_handler_review_tg AFTER INSERT ON gridex_received_sources.permission_partition_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.z15c_handler_review_v1();

-- Tillstånd som redan är öppnade av en tidigare Z15C bär kvar raderingstiden från avslutet.
-- En tid som fanns före det första avslutet är avtalad och behålls.
UPDATE public.metering_permissions p SET
  data_erase_at = CASE WHEN ending.previous_state ->> 'data_erase_at' IS NULL THEN NULL ELSE p.data_erase_at END,
  data_erased_at = NULL
FROM (SELECT DISTINCT ON (tr.company_id, tr.permission_id) tr.company_id, tr.permission_id, tr.previous_state
      FROM gridex_received_sources.permission_effect_transitions_v1 tr WHERE tr.qualified_expected_message_code = 'Z15'
      ORDER BY tr.company_id, tr.permission_id, (tr.resulting_state ->> 'market_state_version')::bigint) ending
WHERE ending.company_id = p.company_id AND ending.permission_id = p.id
  AND p.status IN ('active', 'approved', 'partially_approved', 'z14_received') AND p.metadata #>> '{z15,reason}' = 'Z24'
  AND (p.data_erased_at IS NOT NULL OR (p.data_erase_at IS NOT NULL AND ending.previous_state ->> 'data_erase_at' IS NULL));
