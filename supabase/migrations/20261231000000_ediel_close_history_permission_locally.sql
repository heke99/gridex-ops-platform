-- NY.42, NY.45. En handläggare stänger ett Z13VH hos oss när Z15VH uteblir.
--
-- * Stängningen är en egen rad. Tillståndet, anläggningarna, historiken, åtkomsten och Edielflödet
--   ändras inte, så ett Z14VH, Z15VH eller Z15C som kommer senare hanteras precis som annars.
-- * Det enda som ändras är att tillståndet inte längre hindrar ett nytt Z13VH och inte återanvänds.
--   Vänteregeln på 21 dagar för en begäran som inte har godkänts gäller fortfarande.
-- * Har ett Z15VH kommit men inte införts nekas stängningen. Det mottagna meddelandet ska hanteras först.
--   Detsamma gäller ett mottaget Z15 med ärendets referens som inte går att tolka, för det kan vara slutbeskedet.
--   Ett Z15VH som vi har avvisat med en sänd negativ kvittens hindrar inte.
-- * Regelverket anger ingen tid för när ett Z15VH ska räknas som uteblivet. Handläggaren avgör.
--   Inget stängs automatiskt.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.ediel_history_permission_local_closures (
  permission_id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason = btrim(reason) AND length(reason) BETWEEN 3 AND 1000),
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  -- Sant när nätföretaget inte hade svarat på begäran vid stängningen.
  awaiting_answer boolean NOT NULL,
  FOREIGN KEY (company_id, permission_id) REFERENCES public.metering_permissions (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ediel_history_permission_local_closures_company_idx ON public.ediel_history_permission_local_closures (company_id, permission_id);
COMMENT ON TABLE public.ediel_history_permission_local_closures IS 'NY.45: a handler closed a Z13VH permission on our side because no Z15VH came. No message was sent and the grid owner''s permission is not ended. Written only by ediel_close_history_permission_locally_v1, never changed.';

-- Ingen sessionsläsning, bara tjänstens läsväg. Raderna skrivs bara av funktionen nedan.
ALTER TABLE public.ediel_history_permission_local_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_history_permission_local_closures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_history_permission_local_closures FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_history_permission_local_closures TO service_role;
DROP POLICY IF EXISTS ediel_history_permission_local_closures_company_guard ON public.ediel_history_permission_local_closures;
CREATE POLICY ediel_history_permission_local_closures_company_guard ON public.ediel_history_permission_local_closures
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS ediel_history_permission_local_closures_service ON public.ediel_history_permission_local_closures;
CREATE POLICY ediel_history_permission_local_closures_service ON public.ediel_history_permission_local_closures
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_history_permission_local_closures', 'tenant',
  'Handläggarens stängning hos oss av ett Z13VH där Z15VH har uteblivit (NY.45); company_id är bolaget som äger tillståndet.', NULL,
  'migration:20261231000000')
ON CONFLICT (table_name) DO NOTHING;

CREATE OR REPLACE FUNCTION gridex_service_permission.history_closed_locally_v1(p_company_id uuid, p_permission_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT FROM public.ediel_history_permission_local_closures x WHERE x.company_id = p_company_id AND x.permission_id = p_permission_id)
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.history_closed_locally_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Samma kontrollerade ersättning som i 20261227800000: bara en känd föregångare ändras, varje ställe
-- ska finnas exakt en gång och inget annat än funktionskroppen får bli annorlunda.
DO $migration$
DECLARE
  -- Funktion, känd föregångare, färdigt resultat, gammal text, ny text.
  edits CONSTANT text[][] := ARRAY[
    -- 1. Ett stängt tillstånd hindrar inte ett nytt Z13VH.
    ARRAY['gridex_service_permission.z13_covering_v1(public.ediel_service_assignments,public.metering_permissions)',
      'e4f418e0ddcc1882a86b26ff226fbd4e435e39140d3fe41a92d19278e898e13c', '939b8564369f93f9948e93d1cca1299d8c5d7c8ec2cd6348dff056015a0f6ab7',
      $old$AND q.customer_id = a.customer_id AND q.id IS DISTINCT FROM p.id$old$,
      $new$AND q.customer_id = a.customer_id AND q.id IS DISTINCT FROM p.id
      AND NOT gridex_service_permission.history_closed_locally_v1(a.company_id, q.id)$new$],
    -- 2. En stängd begäran som inte gick fram lämnar oss inte på nytt.
    ARRAY['gridex_service_permission.z13_sites_covered_v1(public.ediel_service_assignments,public.metering_permissions)',
      'e0c3dcfb52de216cf5f2ba320dd7c108a5ad71adb892879d9a5d09b7caaafedb', '5368fa29eec6450489da94f89412349887b036aeff8e3363e479483059ad002a',
      $old$    AND NOT EXISTS (SELECT FROM unnest(a.object_ids) wanted(point) WHERE NOT EXISTS (SELECT FROM covered c WHERE c.point = wanted.point))$old$,
      $new$    AND (gridex_service_permission.history_closed_locally_v1(a.company_id, p.id)
      OR NOT EXISTS (SELECT FROM unnest(a.object_ids) wanted(point) WHERE NOT EXISTS (SELECT FROM covered c WHERE c.point = wanted.point)))$new$],
    -- 3. Ett stängt tillstånd återanvänds inte av ett annat uppdrag.
    ARRAY['gridex_service_administration.coordinate_before_manual_resolution_v1(uuid,uuid,uuid,bigint,text)',
      '7bfa2c375d5733bb72fcf2b99794ed8cd9c3dd24a79f9f17d4424168f9fe9e22', '4fa3bd18d3c5026406ebafd1462292172f3b275e4da9ba6ae3a688be3d93ffa7',
      $old$ and p.status in ('draft','z13_ready','z13_sent','waiting_for_customer_approval','approved','partially_approved','z14_received','active')
$old$,
      $new$ and p.status in ('draft','z13_ready','z13_sent','waiting_for_customer_approval','approved','partially_approved','z14_received','active')
 -- NY.45: a permission that a handler closed on our side is never reused.
 and not gridex_service_permission.history_closed_locally_v1(p.company_id,p.id)
$new$],
    -- 4. Uppdraget som redan är bundet till det stängda tillståndet får veta det.
    ARRAY['public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid)',
      '0c6386f1e50f9a48b3e5436644c667a19e8a3af4b98edd9c6c597ebd11afccec', '6b23691c2446662468713701a28a415e2b18a0ec1a6845683cb208ea71e9eb97',
      $old$DECLARE timing jsonb;BEGIN$old$,
      $new$DECLARE timing jsonb;result jsonb;BEGIN$new$],
    ARRAY['', '', '',
      $old$ RETURN gridex_service_permission.resolve_before_request_timing_v1(p_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_permission_id);$old$,
      $new$ result:=gridex_service_permission.resolve_before_request_timing_v1(p_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_permission_id);
 IF result->>'status' IN('reuse_permission','permission_required') AND gridex_service_permission.history_closed_locally_v1(p_company_id,p_permission_id) THEN
  RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',ARRAY['history_permission_closed_locally']);
 END IF;
 RETURN result;$new$],
    -- 5. Uppgiften när en begäran för hand hålls.
    ARRAY['gridex_service_administration.manual_hold_v1(uuid,uuid,uuid,jsonb,jsonb)',
      'f756c554f46139cfc15892ac68914668a372f467a2d5defbd9427299b775b874', 'a8e962b37069febacdc38d6a36eda5658998a9ce5ed9cd987593eb0824d22c43',
      $old$THEN 'Godkänt: be nätföretaget sända Z15VH när historiken är levererad.'
       ELSE 'Godkänt: avsluta tillståndet med Z18V först, om det inte längre behövs.' END END) INTO existing,advice$old$,
      $new$THEN 'Godkänt: be nätföretaget sända Z15VH när historiken är levererad.'
       ELSE 'Godkänt: avsluta tillståndet med Z18V först, om det inte längre behövs.' END END,
      CASE a.mode WHEN 'VH' THEN 'Kommer inget Z15VH kan ni stänga tillståndet hos er och ange orsaken. Då kan ett nytt Z13VH skickas, men har den förra begäran inte besvarats tidigast dag 22. Nätföretagets tillstånd avslutas inte av det.' END,
      -- Ett tillstånd gäller bara för det ändamål som det begärdes för.
      CASE WHEN bool_or(NOT EXISTS(SELECT FROM public.ediel_assignment_permission_links l JOIN public.ediel_service_assignments b ON b.company_id=l.company_id AND b.id=l.assignment_id
        WHERE l.company_id=c AND l.permission_id=q.id AND b.purpose=a.purpose)) THEN 'Tillståndet kan inte användas för det här uppdraget, eftersom ändamålet är ett annat.' END) INTO existing,advice$new$],
    ARRAY['', '', '',
      $old$  ELSIF missing ? 'permission_termination_not_reached' THEN$old$,
      $new$  ELSIF missing ? 'history_permission_closed_locally' THEN
   v_title:='Tillståndet är stängt hos er';
   v_description:='En handläggare har stängt tillståndet hos er, så det används inte för en ny begäran. Registrera ett nytt uppdrag om ett nytt Z13VH ska skickas. Stängningen gäller bara hos er och avslutar inte nätföretagets tillstånd.';
  ELSIF missing ? 'permission_termination_not_reached' THEN$new$]
  ];
  function_id pg_catalog.regprocedure;
  original pg_catalog.pg_proc%ROWTYPE;
  qualified pg_catalog.pg_proc%ROWTYPE;
  definition text;
  body text;
  actual_sha256 text;
  expected_sha256 text;
  i integer;
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    IF edits[i][1] <> '' THEN
      function_id := pg_catalog.to_regprocedure(edits[i][1]);
      IF function_id IS NULL THEN RAISE EXCEPTION 'history_closure_predecessor_required' USING ERRCODE = '55000', DETAIL = edits[i][1]; END IF;
      SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = function_id;
      actual_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(original.prosrc, 'UTF8')), 'hex');
      expected_sha256 := edits[i][3];
      IF original.prosecdef IS DISTINCT FROM true OR actual_sha256 NOT IN (edits[i][2], expected_sha256) THEN
        RAISE EXCEPTION 'history_closure_predecessor_required' USING ERRCODE = '55000', DETAIL = edits[i][1] || ' ' || actual_sha256;
      END IF;
      body := original.prosrc;
    END IF;
    IF actual_sha256 = expected_sha256 THEN CONTINUE; END IF;
    IF length(body) - length(replace(body, edits[i][4], '')) <> length(edits[i][4]) THEN
      RAISE EXCEPTION 'history_closure_predecessor_required' USING ERRCODE = '55000', DETAIL = i::text;
    END IF;
    body := replace(body, edits[i][4], edits[i][5]);
    -- Nästa rad utan funktionsnamn hör till samma funktion.
    IF i < array_length(edits, 1) AND edits[i + 1][1] = '' THEN CONTINUE; END IF;
    definition := pg_catalog.pg_get_functiondef(function_id);
    IF length(definition) - length(replace(definition, original.prosrc, '')) <> length(original.prosrc)
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') IS DISTINCT FROM expected_sha256 THEN
      RAISE EXCEPTION 'history_closure_definition_changed' USING ERRCODE = '55000',
        DETAIL = function_id::text || ' ' || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex');
    END IF;
    EXECUTE replace(definition, original.prosrc, body);
    SELECT * INTO STRICT qualified FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF qualified.prosrc IS DISTINCT FROM body OR (to_jsonb(qualified) - 'prosrc') IS DISTINCT FROM (to_jsonb(original) - 'prosrc') THEN
      RAISE EXCEPTION 'history_closure_authority_changed' USING ERRCODE = '55000', DETAIL = function_id::text;
    END IF;
  END LOOP;
END
$migration$;

-- Mottagna Z14 eller Z15VH för samma bolag och ärende som inte är införda. Ett Z15VH ska också gälla ärendets anläggning.
-- Prövas per anläggning, eftersom samma meddelande kan vara infört för en och avvisat för en annan.
-- Samma meddelande som har kommit två gånger räknas som ett: innehållets summa avgör.
-- readable är falskt för en fil som bär ärendets referens men inte går att tolka. Innehållet är då okänt, så bara
-- en sänd negativ kvittens på filen gör att den räknas som avvisad.
-- refused är sant när vi slutgiltigt har avvisat allt i meddelandet som gäller ärendet och inte är infört.
CREATE OR REPLACE FUNCTION gridex_service_permission.unapplied_history_messages_v1(p_company_id uuid, p_permission_id uuid, p_code text)
RETURNS TABLE (message_id uuid, received_at timestamptz, readable boolean, refused boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  WITH permission AS MATERIALIZED (
    SELECT p.id, p.rff_li_reference AS li,
      -- För en fil som inte går att tolka: referensen som ett helt ord. Skiljetecknet ? tas bort på båda sidor.
      '(^|[^A-Za-z0-9_-])' || regexp_replace(replace(p.rff_li_reference, '?', ''), '([][\\.^$*+(){}|])', '\\\1', 'g') || '($|[^A-Za-z0-9_-])' AS li_pattern,
      z.environment, gridex_received_sources.permission_partition_wire_v1(z.raw_payload) AS request
    FROM public.metering_permissions p
    JOIN public.ediel_messages z ON z.company_id = p.company_id AND z.id = coalesce(p.source_z13_message_id, p.outbound_z13_message_id)
    WHERE p.company_id = p_company_id AND p.id = p_permission_id AND nullif(p.rff_li_reference, '') IS NOT NULL
  ), received AS MATERIALIZED (
    SELECT m.id, coalesce(m.message_received_at, m.created_at) AS received_at, encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex') AS payload_hash,
      m.raw_payload, gridex_received_sources.permission_partition_wire_v1(m.raw_payload) AS wire
    FROM permission p JOIN public.ediel_messages m ON m.company_id = p_company_id AND m.environment = p.environment
      AND m.direction = 'inbound' AND m.message_family = 'PRODAT' AND m.message_code = p_code
    -- Bara originalen som kan bära ärendets referens tolkas. Tecken som skrivs om i filen får inte sålla bort något.
    WHERE p.li ~ '[^A-Za-z0-9 _./-]' OR position(p.li IN m.raw_payload) > 0
  ), refusal AS MATERIALIZED (
    -- En negativ kvittens räknas först när den är sänd. Dess omfattning kan inte ändras efteråt.
    SELECT a.id, a.related_message_id, a.message_family FROM permission p JOIN public.ediel_messages a ON a.company_id = p_company_id AND a.environment = p.environment
      AND a.direction = 'outbound' AND a.message_family IN ('CONTRL', 'APERAK') AND a.ack_outcome = 'negative' AND a.message_sent_at IS NOT NULL
      AND a.status IN ('sent', 'provider_accepted', 'delivered', 'acknowledged')
    WHERE a.related_message_id IN (SELECT r.id FROM received r)
  )
  SELECT m.id, m.received_at, m.wire IS NOT NULL,
    own.refused OR EXISTS (SELECT FROM refusal a WHERE a.related_message_id = m.id AND a.message_family = 'CONTRL')
  FROM permission p CROSS JOIN received m CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT FROM refusal a JOIN received same ON same.id = a.related_message_id AND same.payload_hash = m.payload_hash WHERE a.message_family = 'APERAK') AS refused
    WHERE m.wire IS NULL AND replace(m.raw_payload, '?', '') ~ p.li_pattern
    UNION ALL
    SELECT bool_and(EXISTS (SELECT FROM gridex_ediel_ack_guide.outbound_prodat_scopes r
        JOIN public.ediel_messages a ON a.id = r.ack_message_id AND a.company_id = r.company_id
        WHERE r.company_id = p_company_id AND r.environment = p.environment AND r.source_payload_sha256 = m.payload_hash AND r.outcome = 'negative'
          AND (r.scope_kind = 'message' OR r.scope_reference = o ->> 'firstLineIndex')
          AND a.direction = 'outbound' AND a.message_sent_at IS NOT NULL AND a.status IN ('sent', 'provider_accepted', 'delivered', 'acknowledged')))
    FROM jsonb_array_elements(m.wire -> 'objects') o
    WHERE o ->> 'li' = p.li
      AND (p_code = 'Z14' OR o ->> 'reason' = 'S18'
        AND (EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_company_id AND s.metering_permission_id = p.id AND s.facility_id = o ->> 'point')
          OR EXISTS (SELECT FROM jsonb_array_elements(p.request -> 'objects') w WHERE w ->> 'li' = p.li AND (w ->> 'point' IS NULL OR w ->> 'point' = o ->> 'point'))))
      AND NOT EXISTS (SELECT FROM gridex_received_sources.permission_transitions t
        WHERE t.company_id = p_company_id AND t.permission_id = p.id AND t.payload_hash = m.payload_hash)
      AND NOT EXISTS (SELECT FROM gridex_received_sources.permission_effect_receipts e CROSS JOIN jsonb_array_elements(e.object_scopes) scope
        WHERE e.company_id = p_company_id AND e.permission_id = p.id AND e.payload_hash = m.payload_hash
          AND scope #> '{registers,0,segmentIndex}' = o -> 'firstLineIndex')
    HAVING m.wire IS NOT NULL AND count(*) > 0
  ) own
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.unapplied_history_messages_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Mottagna Z15VH som varken är införda eller slutgiltigt avvisade.
CREATE OR REPLACE FUNCTION gridex_service_permission.unhandled_history_ends_v1(p_company_id uuid, p_permission_id uuid)
RETURNS TABLE (message_id uuid, received_at timestamptz, readable boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT u.message_id, u.received_at, u.readable FROM gridex_service_permission.unapplied_history_messages_v1(p_company_id, p_permission_id, 'Z15') u
  WHERE NOT u.refused ORDER BY u.received_at, u.message_id
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.unhandled_history_ends_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Vad som har kommit på en begäran som varken är godkänd eller nekad:
--   received         ett Z14 har kommit men är inte infört
--   request_refused  nätföretaget har avvisat begäran, och varje rättelse som kan ha gått ut, med en negativ kvittens
--   answer_refused   ett Z14 har kommit men vi har avvisat det
--   none             inget svar
CREATE OR REPLACE FUNCTION gridex_service_permission.history_request_answer_v1(p_company_id uuid, p_permission_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  WITH RECURSIVE answers AS MATERIALIZED (
    SELECT u.refused FROM gridex_service_permission.unapplied_history_messages_v1(p_company_id, p_permission_id, 'Z14') u
  ), request AS (
    SELECT p.outbound_z13_message_id AS message_id FROM public.metering_permissions p WHERE p.company_id = p_company_id AND p.id = p_permission_id
    UNION
    SELECT corrected.message_id FROM request r
    JOIN gridex_received_sources.prodat_recovery_operations op ON op.company_id = p_company_id AND op.original_message_id = r.message_id
    JOIN gridex_received_sources.prodat_recovery_messages corrected ON corrected.operation_id = op.id
  )
  SELECT CASE
    WHEN EXISTS (SELECT FROM answers WHERE NOT refused) THEN 'received'
    WHEN (SELECT bool_and(EXISTS (SELECT FROM gridex_ack_authority.source_correlations k
        WHERE k.company_id = p_company_id AND k.source_message_id = r.message_id AND k.ack_outcome = 'negative'))
      FROM request r WHERE gridex_service_permission.message_may_have_left_v1(p_company_id, r.message_id)) THEN 'request_refused'
    WHEN EXISTS (SELECT FROM answers) THEN 'answer_refused'
    ELSE 'none' END
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.history_request_answer_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Det sidan visar om historiktillstånden: stängningen hos oss, vad nätföretaget har gjort och ohanterade Z15VH.
CREATE OR REPLACE FUNCTION public.ediel_history_permission_states_v1(p_company_id uuid, p_permission_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' AND session_user <> 'service_role' THEN
    RAISE EXCEPTION 'ediel_service_manual_service_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_permission_ids IS NULL OR cardinality(p_permission_ids) > 100 THEN RAISE EXCEPTION 'ediel_history_permission_states_invalid' USING ERRCODE = '22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('permissionId', p.id,
      'closure', CASE WHEN x.permission_id IS NOT NULL THEN jsonb_build_object('reason', x.reason, 'closedAt', x.closed_at, 'awaitingAnswer', x.awaiting_answer) END,
      'approved', p.status IN ('approved', 'partially_approved', 'active', 'z14_received'),
      'rejected', p.status IN ('rejected_active', 'rejected_passive_timeout'),
      'answer', CASE WHEN x.awaiting_answer AND p.status NOT IN ('approved', 'partially_approved', 'active', 'z14_received', 'rejected_active', 'rejected_passive_timeout', 'ended')
        THEN gridex_service_permission.history_request_answer_v1(p.company_id, p.id) END,
      'ended', p.status = 'ended', 'partlyEnded', p.status <> 'ended' AND s.ended,
      'unhandledEnds', (SELECT coalesce(jsonb_agg(jsonb_build_object('messageId', u.message_id, 'receivedAt', u.received_at, 'readable', u.readable) ORDER BY u.received_at, u.message_id), '[]')
        FROM gridex_service_permission.unhandled_history_ends_v1(p.company_id, p.id) u)) ORDER BY p.id), '[]')
    FROM public.metering_permissions p
    LEFT JOIN public.ediel_history_permission_local_closures x ON x.company_id = p.company_id AND x.permission_id = p.id
    CROSS JOIN LATERAL (SELECT coalesce(bool_or(i.permission_end_at IS NOT NULL), false) AS ended FROM public.metering_permission_sites i
      WHERE i.company_id = p.company_id AND i.metering_permission_id = p.id) s
    WHERE p.company_id = p_company_id AND p.id = ANY (p_permission_ids));
END $function$;
REVOKE ALL ON FUNCTION public.ediel_history_permission_states_v1(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_history_permission_states_v1(uuid, uuid[]) TO service_role;

-- Stängningen. Samma lås i samma ordning som de andra tillståndskommandona. Ett Z15VH som finns hos oss när
-- låset är taget är antingen infört eller nekar stängningen. Ett som kommer senare tas emot som vanligt.
CREATE OR REPLACE FUNCTION public.ediel_close_history_permission_locally_v1(p_company_id uuid, p_actor_user_id uuid, p_permission_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_reason text := btrim(p_reason, E' \t\r\n');
  p public.metering_permissions%rowtype;
  a public.ediel_service_assignments%rowtype;
  x public.ediel_history_permission_local_closures%rowtype;
  v_open boolean;
  v_waiting boolean;
  v_readable boolean;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' AND session_user <> 'service_role' THEN
    RAISE EXCEPTION 'ediel_service_manual_service_required' USING ERRCODE = '42501';
  END IF;
  PERFORM gridex_service_permission.lock_request_writer_v1();
  PERFORM gridex_service_administration.require_manual_actor_v1(p_company_id, p_actor_user_id);
  IF v_reason IS NULL OR length(v_reason) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'ediel_history_closure_reason_required'; END IF;
  SELECT * INTO p FROM public.metering_permissions WHERE company_id = p_company_id AND id = p_permission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_service_manual_permission_not_owned'; END IF;

  -- Alla uppdrag som delar ett tillstånd har samma kund, nätföretag och undertyp.
  SELECT b.* INTO a FROM public.ediel_assignment_permission_links l
    JOIN public.ediel_service_assignments b ON b.company_id = l.company_id AND b.id = l.assignment_id
    WHERE l.company_id = p_company_id AND l.permission_id = p.id AND b.customer_id = p.customer_id ORDER BY l.created_at, l.id LIMIT 1;
  IF NOT FOUND OR a.mode IS DISTINCT FROM 'VH' OR coalesce(p.permission_scope, 'VH') <> 'VH' THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['history_permission_required']);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(a.company_id::text || ':' || a.environment || ':' || a.provider_actor_id::text || ':' || a.customer_id::text || ':' || a.dso_actor_id::text || ':' || a.mode, 0));
  SELECT * INTO STRICT p FROM public.metering_permissions WHERE company_id = p_company_id AND id = p_permission_id FOR UPDATE;

  SELECT * INTO x FROM public.ediel_history_permission_local_closures WHERE company_id = p_company_id AND permission_id = p.id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'closed_locally', 'permissionId', p.id, 'alreadyClosed', true, 'closedAt', x.closed_at, 'reason', x.reason);
  END IF;

  -- Öppet eller godkänt betyder detsamma som när ett nytt Z13VH prövas (NY.45). En anläggning med ett
  -- slutdatum från nätföretaget har redan fått sitt Z15VH.
  SELECT bool_or(k.waiting OR NOT EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_company_id
      AND s.metering_permission_id = p.id AND s.facility_id = k.point AND s.permission_end_at IS NOT NULL)), bool_and(k.waiting)
    INTO v_open, v_waiting FROM gridex_service_permission.z13_covering_v1(a, NULL::public.metering_permissions) k WHERE k.permission_id = p.id;
  IF v_open IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY[CASE WHEN p.inbound_z15_message_id IS NOT NULL AND p.metadata #>> '{z15,reason}' = 'S18'
      THEN 'history_delivery_end_received' ELSE 'history_permission_not_open' END]);
  END IF;
  -- Ett Z13VH som inte har gått ut kan inte ha ett uteblivet Z15VH.
  IF v_waiting AND NOT gridex_service_permission.message_may_have_left_v1(p_company_id, p.outbound_z13_message_id) THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['history_request_not_sent']);
  END IF;

  SELECT bool_or(u.readable) INTO v_readable FROM gridex_service_permission.unhandled_history_ends_v1(p_company_id, p.id) u;
  IF v_readable IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY[CASE WHEN v_readable THEN 'history_delivery_end_unhandled' ELSE 'history_delivery_end_unreadable' END]);
  END IF;

  INSERT INTO public.ediel_history_permission_local_closures (permission_id, company_id, reason, closed_by, awaiting_answer)
    VALUES (p.id, p_company_id, v_reason, p_actor_user_id, v_waiting) RETURNING * INTO x;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'user', 'metering_permission', p.id::text, 'ediel_history_permission_closed_locally',
      jsonb_build_object('closedLocally', true), jsonb_build_object('reason', x.reason, 'closedAt', x.closed_at, 'messageSent', false, 'marketPermissionEnded', false));
  RETURN jsonb_build_object('status', 'closed_locally', 'permissionId', p.id, 'alreadyClosed', false, 'closedAt', x.closed_at, 'reason', x.reason);
END $function$;
REVOKE ALL ON FUNCTION public.ediel_close_history_permission_locally_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_close_history_permission_locally_v1(uuid, uuid, uuid, text) TO service_role;
