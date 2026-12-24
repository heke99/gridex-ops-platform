-- NY.44, R5.15. När nätföretaget drar tillbaka ett avslut (Z15C) får det inte köra över ett stopp
-- som kommer från vår sida: ett återkallat medgivande, ett avslutat uppdrag, en egen Z18V eller en
-- tid som har gått ut. Vi tar emot och svarar på samma sätt i båda fallen. Skillnaden är att
-- avslutet får stå kvar och att en handläggare får en prövning att åtgärda.
--
-- * Varje anläggning prövas för sig, så en grupp kan öppnas delvis.
-- * Ett öppnat tillstånd behåller inte raderingstiden från avslutet som drogs tillbaka.
-- * En handläggare larmas också när återtagandet avviker från avslutet eller inte kan genomföras.
SET lock_timeout = '5s';

-- En avtalad raderingstid, eller NULL när tiden bara är standardtiden från ett tidigare avslut.
-- Standardtiden sätts när tillståndet stängs. Första gången en avtalad tid syns är läget öppet.
CREATE OR REPLACE FUNCTION gridex_received_sources.z15c_agreed_erase_at_v1(p_company_id uuid, p_permission_id uuid, p_erase_at timestamptz)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
  SELECT CASE WHEN (
    SELECT s.state ->> 'status' FROM gridex_received_sources.permission_effect_transitions_v1 tr
      CROSS JOIN LATERAL (VALUES (0, tr.previous_state), (1, tr.resulting_state)) s(ord, state)
      WHERE tr.company_id = p_company_id AND tr.permission_id = p_permission_id AND (s.state ->> 'data_erase_at')::timestamptz = p_erase_at
      ORDER BY (tr.resulting_state ->> 'market_state_version')::bigint, s.ord LIMIT 1
  ) IN ('ended', 'cancelled', 'rejected_active', 'rejected_passive_timeout') THEN NULL ELSE p_erase_at END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15c_agreed_erase_at_v1(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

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
  v_reason text;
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

  -- Uppdragen hos oss, vart och ett för sig. De som nämner anläggningen avgör, annars alla som är
  -- kopplade till tillståndet: nätföretaget kan ha godkänt fler än uppdraget nämner. En återkallelse
  -- (B79) på ett uppdrag som inte nämner anläggningen hindrar därför inte ett annat gällande uppdrag
  -- som gör det. Uppdrag som vilar eller ännu inte har börjat gälla avgör inget, men ett vilande
  -- uppdrag vars tid har gått ut håller anläggningen stängd om inget annat uppdrag gäller. Ett
  -- gällande uppdrag räcker för att tillståndet behövs, även utan eget medgivande. Är ett medgivande
  -- för anläggningen återkallat krävs däremot att ett annat gällande uppdrag har ett eget giltigt
  -- medgivande för den.
  WITH assignment AS (
    SELECT p_point = ANY (a.object_ids) AS named, own.valid AS own_valid,
      a.status = 'active' AND a.valid_from <= now() AS started,
      a.status = 'revoked' OR e.reason = 'B79' OR (own.withdrawn AND NOT own.valid) AS withdrawn,
      CASE WHEN a.status = 'revoked' OR e.reason = 'B79' OR (own.withdrawn AND NOT own.valid)
          OR (own.any_withdrawn AND NOT own.any_valid) THEN 'consent_revoked'
        WHEN a.status = 'ended' OR e.reason IS NOT NULL THEN 'service_ended'
        WHEN a.valid_to <= now() OR (own.expired AND NOT own.valid) THEN 'time_limit_reached' END AS stop
    FROM public.ediel_assignment_permission_links l
    JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_or(k.valid AND k.covers), false) AS valid, coalesce(bool_or(k.valid), false) AS any_valid,
        coalesce(bool_or(k.withdrawn AND k.covers), false) AS withdrawn, coalesce(bool_or(k.withdrawn), false) AS any_withdrawn,
        coalesce(bool_or(k.expired AND k.covers), false) AS expired
      FROM (SELECT p_point = ANY (g.object_ids) AS covers,
          g.status = 'active' AND g.valid_from <= now() AND (g.valid_to IS NULL OR g.valid_to > now()) AS valid,
          g.status = 'expired' OR (g.status = 'active' AND g.valid_to <= now()) AS expired,
          -- När ett uppdrag avslutas återkallas dess medgivanden i samma transaktion, med samma tid.
          -- Det är ingen återkallelse i sig. En annan tid, en registrerad grund eller ett genomfört
          -- återkallelsekommando visar en sådan. Ett avvisat kommando sparas inte.
          g.status = 'revoked' AND (a.status <> 'ended' OR g.revoked_at <> a.updated_at
            OR EXISTS (SELECT FROM public.ediel_grant_revocation_bases b WHERE b.company_id = g.company_id AND b.grant_id = g.id)
            OR EXISTS (SELECT FROM gridex_service_administration.commands c WHERE c.company_id = g.company_id
              AND c.input ->> 'action' = 'revoke_grant' AND c.result ->> 'status' = 'revoked' AND c.result ->> 'grantId' = g.id::text)) AS withdrawn
        FROM public.ediel_data_access_grants g
        WHERE g.company_id = l.company_id AND g.permission_link_id = l.id AND g.assignment_id = a.id) k
    ) own
    LEFT JOIN LATERAL (SELECT x.permission_termination_reason AS reason FROM public.ediel_service_evidence x
      WHERE x.company_id = a.company_id AND x.assignment_id = a.id AND x.kind = 'service_contract' AND x.status = 'verified'
        AND x.approved_assignment_version = a.scope_basis_version
        AND x.permission_termination_reason IS NOT NULL AND x.permission_termination_at <= now()
      ORDER BY x.permission_termination_reason = 'B79' DESC LIMIT 1) e ON true
    WHERE l.company_id = p_company_id AND l.permission_id = p_permission_id
  ), deciding AS (
    SELECT named, own_valid, withdrawn, stop, started AND stop IS NULL AS live FROM assignment WHERE started OR stop IS NOT NULL
  )
  SELECT CASE
      WHEN bool_or(withdrawn) AND NOT bool_or(live AND own_valid)
        THEN CASE WHEN bool_or(live) THEN 'consent_revoked_other_assignment' ELSE 'consent_revoked' END
      WHEN bool_or(live) THEN NULL
      WHEN bool_or(stop = 'consent_revoked') THEN 'consent_revoked'
      WHEN bool_or(stop = 'service_ended') THEN 'service_ended'
      WHEN bool_or(stop = 'time_limit_reached') THEN 'time_limit_reached' END
    INTO v_reason FROM deciding WHERE named OR NOT EXISTS (SELECT FROM deciding WHERE named);
  IF v_reason IS NOT NULL THEN RETURN v_reason; END IF;

  -- Tillståndets egen tid (S17) och en gräns för mottagna uppgifter som gällde före avslutet.
  -- För historik (S18) är slutdatumet den historiska periodens slut, inte tillståndets. Har
  -- anläggningen redan ett tidigare avslut (permission_end_at) är det avslutet som gäller.
  IF (p_mode = 'S17' AND EXISTS (SELECT FROM jsonb_array_elements(p_restored_sites) s
        WHERE s ->> 'facility_id' = p_point AND s ->> 'permission_end_at' IS NULL AND (s ->> 'end_at')::timestamptz <= now()))
    OR gridex_received_sources.z15c_agreed_erase_at_v1(p_company_id, p_permission_id, (p_previous_state ->> 'data_erase_at')::timestamptz) <= now() THEN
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
  qualified_sha256 CONSTANT text := '7f445e04dfb13f92d78c943f210691a7be9e3bae8cf600d5dc6a74c3f1970a8e';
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
    restored_erase:=least(restored_erase,gridex_received_sources.z15c_agreed_erase_at_v1(m.company_id,p.id,(prior.previous_state->>'data_erase_at')::timestamptz));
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
  v_ending jsonb;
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
    -- Avslutet som återtas: det senaste för anläggningen före det här meddelandet.
    SELECT x INTO v_ending FROM gridex_received_sources.permission_effect_transitions_v1 tr
      CROSS JOIN LATERAL jsonb_array_elements(tr.resulting_state #> '{metadata,z15,objects}') x
      WHERE tr.company_id = NEW.company_id AND tr.permission_id = v_permission AND tr.source_message_id <> v_message.id
        AND tr.qualified_expected_message_code = 'Z15' AND x ->> 'point' = v_own ->> 'point'
      ORDER BY (tr.resulting_state ->> 'market_state_version')::bigint DESC LIMIT 1;
    IF v_entry ->> 'status' = 'held' THEN
      v_reason := CASE
        WHEN EXISTS (SELECT FROM public.metering_permissions p WHERE p.company_id = NEW.company_id AND p.id = v_permission
          AND p.status = 'cancelled') THEN 'permission_stopped'
        WHEN v_entry ->> 'reason' = 'z15c_status_unqualified' THEN 'status_differs'
        WHEN v_entry ->> 'reason' = 'z15c_original_ending_not_bound'
          AND v_ending ->> 'permissionId' = v_own ->> 'permissionId' AND v_ending ->> 'li' = v_own ->> 'li'
          AND (v_ending ->> 'reason' = 'Z24') = (v_ending ->> 'permissionEnd' = v_own ->> 'permissionEnd')
          THEN CASE WHEN v_ending ->> 'reason' = 'Z24' THEN 'repeated' ELSE 'end_date_differs' END
        WHEN v_entry ->> 'reason' IN ('z15c_original_ending_not_bound', 'permission_independent_source_unavailable',
          'z15_permission_object_mismatch') THEN 'ending_not_matched'
        ELSE 'not_applied' END;
    ELSE
      SELECT c ->> 'reason' INTO v_reason FROM public.metering_permissions p, jsonb_array_elements(p.metadata #> '{z15,closed}') c
        WHERE p.company_id = NEW.company_id AND p.id = v_permission AND p.metadata #>> '{z15,edielMessageId}' = v_message.id::text
          AND c ->> 'point' = v_own ->> 'point';
      IF v_reason IS NULL THEN
        v_reason := CASE
          WHEN NOT EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = NEW.company_id
            AND s.metering_permission_id = v_permission AND s.facility_id = v_own ->> 'point' AND s.status IN ('approved', 'active')) THEN 'earlier_ending'
          WHEN v_ending ->> 'endReason' IS DISTINCT FROM v_own ->> 'endReason' THEN 'end_reason_differs' END;
      END IF;
    END IF;
    CONTINUE WHEN v_reason IS NULL;
    SELECT (array_agg(mp.id))[1] INTO v_point FROM public.metering_points mp
      WHERE mp.company_id = NEW.company_id AND mp.metering_point_id = v_own ->> 'point' HAVING count(*) = 1;
    PERFORM public.gridex_ediel_rule_review_record_v1(NEW.company_id, NEW.actor_user_id, jsonb_build_object(
      'environment', NEW.environment, 'ruleId', 'NY.44', 'subjectType', 'permission_ending_withdrawal',
      'subjectKey', v_message.id::text || ':' || (v_own ->> 'firstLineIndex'), 'meteringPointId', v_point,
      'status', 'action_required', 'ruleEdition', 'R44.5.6',
      'inputRefs', jsonb_build_object('edielMessageId', v_message.id, 'permissionId', v_permission, 'segmentIndex', v_own -> 'firstLineIndex',
        'caseReference', v_own -> 'li'),
      'outcome', jsonb_build_object('result', 'z15c_' || v_reason)));
  END LOOP;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15c_handler_review_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS z15c_handler_review_tg ON gridex_received_sources.permission_partition_receipts;
CREATE TRIGGER z15c_handler_review_tg AFTER INSERT ON gridex_received_sources.permission_partition_receipts
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.z15c_handler_review_v1();

-- Tidigare Z15C lämnade raderingstiden från det återtagna avslutet kvar. En avtalad tid behålls.
-- Är tillståndet öppet tas den gamla tiden bort. Har det stängts igen av ett nytt avslut får det
-- standardtiden för det avslutet. En radering före den nya tiden gäller inte uppgifter som kom in
-- efteråt, så de ska raderas på nytt. En radering efter den nya tiden står kvar.
UPDATE public.metering_permissions p SET
  data_erase_at = CASE WHEN NOT stale.found THEN p.data_erase_at
    WHEN p.status = 'ended' THEN ending.ended_at + interval '30 days' END,
  data_erased_at = CASE WHEN p.data_erased_at < reopened.last_at
      OR (stale.found AND (p.status <> 'ended' OR p.data_erased_at < greatest(reopened.changed_at, ending.ended_at + interval '30 days'))) THEN NULL
    ELSE p.data_erased_at END
FROM (SELECT tr.company_id, tr.permission_id, max(tr.applied_at) AS changed_at,
        max(tr.applied_at) FILTER (WHERE tr.resulting_state #>> '{metadata,z15,reason}' = 'Z24' AND tr.resulting_state ->> 'status' <> 'ended') AS last_at
      FROM gridex_received_sources.permission_effect_transitions_v1 tr
      WHERE tr.qualified_expected_message_code = 'Z15'
      GROUP BY tr.company_id, tr.permission_id) reopened
JOIN public.metering_permissions own ON own.company_id = reopened.company_id AND own.id = reopened.permission_id
-- Den kvarlämnade tiden: samma som före en Z15C som öppnade tillståndet, och inte avtalad.
CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM gridex_received_sources.permission_effect_transitions_v1 tr
      WHERE tr.company_id = own.company_id AND tr.permission_id = own.id AND tr.qualified_expected_message_code = 'Z15'
        AND tr.resulting_state #>> '{metadata,z15,reason}' = 'Z24' AND tr.resulting_state ->> 'status' <> 'ended'
        AND (tr.previous_state ->> 'data_erase_at')::timestamptz = own.data_erase_at)
    AND gridex_received_sources.z15c_agreed_erase_at_v1(own.company_id, own.id, own.data_erase_at) IS NULL AS found) stale
CROSS JOIN LATERAL (SELECT public.gridex_permission_ended_at_v1(own.company_id, own.id, own.approved_end_at) AS ended_at) ending
WHERE p.company_id = own.company_id AND p.id = own.id AND reopened.last_at IS NOT NULL
  AND p.status IN ('active', 'approved', 'partially_approved', 'z14_received', 'ended')
  AND (stale.found OR p.data_erased_at < reopened.last_at);
