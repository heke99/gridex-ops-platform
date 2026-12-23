-- NY.43, NY.44, NY.45. Egna Z18V och Z13.
--
-- * Z18V bär dagens datum när det sänds, inte dagen då avtalet upphörde. Ett Z18V som blev liggande
--   till nästa dag går inte ut. En ny begäran annullerar det och ger ett nytt med rätt datum. Har det
--   förra gått ut, eller är det osäkert, skapas inget nytt.
-- * Eget Z18V har bara orsaken B80 (avtalet upphört) eller B79 (kunden återkallat).
-- * En andra Z13 sänds bara när kunden har en anläggning som inte redan ingår i en öppen eller
--   godkänd Z13 med samma undertyp. Z13V och Z13VH prövas var för sig.
SET lock_timeout = '5s';

-- Har meddelandet gått ut, eller är det osäkert? Ett försök som mottagarens server bevisligen inte
-- tog emot räknas inte.
CREATE OR REPLACE FUNCTION gridex_service_permission.message_may_have_left_v1(p_company_id uuid, p_message_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
      AND (m.message_sent_at IS NOT NULL OR m.status IN ('sent', 'provider_accepted', 'delivered', 'acknowledged', 'validated')
        OR m.contrl_status IN ('received', 'accepted', 'rejected', 'failed') OR m.aperak_status IN ('received', 'accepted', 'rejected', 'failed')))
    OR EXISTS (SELECT FROM gridex_ediel_transport.attempts a WHERE a.company_id = p_company_id AND a.message_id = p_message_id
      AND (a.entered_at IS NOT NULL OR a.observed_at IS NOT NULL)
      AND (a.classification IN ('pre_connect_negative', 'explicit_negative', 'all_rejected')) IS NOT TRUE)
    OR EXISTS (SELECT FROM gridex_outbound_dispatch.events e WHERE e.company_id = p_company_id AND e.message_id = p_message_id
      AND e.kind IN ('provider_call_entered', 'provider_result'))
    OR EXISTS (SELECT FROM public.ediel_outbox o WHERE o.company_id = p_company_id AND o.ediel_message_id = p_message_id
      AND o.status IN ('sent', 'delivery_uncertain'))
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.message_may_have_left_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- NY.45: anläggningar som ingår i en annan öppen eller godkänd Z13 med samma undertyp, för samma
-- kund och nätföretag.
CREATE OR REPLACE FUNCTION gridex_service_permission.z13_covering_v1(a public.ediel_service_assignments, p public.metering_permissions)
RETURNS TABLE (point text, permission_id uuid, waiting boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $function$
  WITH RECURSIVE own AS (
    SELECT m.id, m.created_at FROM public.ediel_messages m WHERE m.company_id = a.company_id AND m.id = p.outbound_z13_message_id
  ), other AS (
    SELECT DISTINCT q.id, q.status, q.outbound_z13_message_id
    FROM public.ediel_assignment_permission_links l
    JOIN public.ediel_service_assignments b ON b.company_id = l.company_id AND b.id = l.assignment_id
    JOIN public.metering_permissions q ON q.company_id = l.company_id AND q.id = l.permission_id
    WHERE l.company_id = a.company_id AND b.environment = a.environment AND b.provider_actor_id = a.provider_actor_id
      AND b.customer_id = a.customer_id AND b.dso_actor_id = a.dso_actor_id AND b.mode = a.mode
      AND q.customer_id = a.customer_id AND q.id IS DISTINCT FROM p.id
  ), request AS (
    -- Begäran och de rättelser som har gjorts av den.
    SELECT q.id AS permission_id, q.outbound_z13_message_id AS message_id FROM other q
    WHERE q.status IN ('z13_ready', 'z13_sent', 'waiting_for_customer_approval') AND q.outbound_z13_message_id IS NOT NULL
    UNION
    SELECT r.permission_id, corrected.message_id FROM request r
    JOIN gridex_received_sources.prodat_recovery_operations op ON op.company_id = a.company_id AND op.original_message_id = r.message_id
    JOIN gridex_received_sources.prodat_recovery_messages corrected ON corrected.operation_id = op.id
  )
  -- Godkänt och inte utlöpt. Ett godkännande för historik gäller oavsett period.
  SELECT s.facility_id, q.id, false FROM other q
  JOIN public.metering_permission_sites s ON s.company_id = a.company_id AND s.metering_permission_id = q.id
  WHERE q.status IN ('approved', 'partially_approved', 'active', 'z14_received') AND s.status IN ('approved', 'active')
    AND (s.permission_end_at IS NULL OR s.permission_end_at > now())
    AND (a.mode = 'VH' OR s.end_at IS NULL OR s.end_at > now())
  UNION ALL
  -- Öppet: begäran väntar på svar. En Z13 bär en enda begäran, så ett negativt kvitto nekar hela.
  -- En annullerad begäran är öppen så länge den ligger kvar i utkorgen. Av två som ännu inte har
  -- gått ut gäller den äldsta.
  SELECT unnest(b.object_ids), r.permission_id, true FROM request r
  JOIN public.ediel_messages m ON m.company_id = a.company_id AND m.id = r.message_id
  JOIN gridex_service_permission.origins o ON o.company_id = a.company_id AND o.permission_id = r.permission_id AND o.message_code = 'Z13'
  JOIN public.ediel_service_assignments b ON b.company_id = a.company_id AND b.id = o.assignment_id
  WHERE NOT EXISTS (SELECT FROM gridex_ack_authority.source_correlations k WHERE k.company_id = a.company_id AND k.source_message_id = m.id AND k.ack_outcome = 'negative')
    AND (gridex_service_permission.message_may_have_left_v1(a.company_id, m.id)
      OR (m.status NOT IN ('failed', 'validation_failed', 'cancelled')
          OR EXISTS (SELECT FROM public.ediel_outbox x WHERE x.company_id = a.company_id AND x.ediel_message_id = m.id AND x.status IN ('prepared', 'queued', 'sending')))
        AND NOT EXISTS (SELECT FROM own WHERE (own.created_at, own.id) < (m.created_at, m.id)))
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.z13_covering_v1(public.ediel_service_assignments, public.metering_permissions) FROM PUBLIC, anon, authenticated, service_role;

-- Ingår alla uppdragets anläggningar redan? En begäran som själv har gått ut prövas inte igen, om den
-- inte har nekats och ska rättas.
CREATE OR REPLACE FUNCTION gridex_service_permission.z13_sites_covered_v1(a public.ediel_service_assignments, p public.metering_permissions)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  WITH covered AS (SELECT c.point FROM gridex_service_permission.z13_covering_v1(a, p) c)
  SELECT NOT (gridex_service_permission.message_may_have_left_v1(a.company_id, p.outbound_z13_message_id)
      AND NOT EXISTS (SELECT FROM gridex_ack_authority.source_correlations k WHERE k.company_id = a.company_id AND k.source_message_id = p.outbound_z13_message_id AND k.ack_outcome = 'negative'))
    AND NOT EXISTS (SELECT FROM unnest(a.object_ids) wanted(point) WHERE NOT EXISTS (SELECT FROM covered c WHERE c.point = wanted.point))
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions) FROM PUBLIC, anon, authenticated, service_role;

-- NY.44: ett skickat Z18V med en orsak som inte längre är tillåten kan inte rättas. Har nätföretaget
-- nekat det i sin helhet får ett nytt med rätt orsak skickas. Nekades bara en del av anläggningarna,
-- eller finns en rättelse, gäller spärren.
CREATE OR REPLACE FUNCTION gridex_service_permission.termination_refused_v1(o gridex_service_permission.origins)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce(o.basis ->> 'terminationReason' NOT IN ('B79', 'B80'), false)
    AND EXISTS (SELECT FROM gridex_ack_authority.source_correlations k WHERE k.company_id = o.company_id AND k.source_message_id = o.message_id AND k.ack_outcome = 'negative'
      AND (k.ack_scope IN ('interchange', 'message') OR jsonb_array_length(o.basis -> 'objects') = 1))
    AND NOT EXISTS (SELECT FROM gridex_received_sources.prodat_recovery_operations op
      JOIN gridex_received_sources.prodat_recovery_messages corrected ON corrected.operation_id = op.id
      WHERE op.company_id = o.company_id AND op.original_message_id = o.message_id)
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.termination_refused_v1(gridex_service_permission.origins) FROM PUBLIC, anon, authenticated, service_role;

-- Underlaget. Samma kontrollerade ersättning som i 20261226200000: bara en känd föregångare ändras,
-- varje ställe ska finnas exakt en gång och inget annat än funktionskroppen får bli annorlunda.
DO $migration$
DECLARE
  signature CONSTANT text := 'gridex_service_permission.context_source_base_v1(uuid,uuid,uuid,bigint,text,uuid)';
  predecessor_sha256 CONSTANT text := '3dabe9bc2cc18026219eeeeec999bea8e8f22ff54b839bc5f7e5b2789bf6aa94';
  qualified_sha256 CONSTANT text := '63f217a95012ce60bd9e1b9c09d73993f1ec418deccd3c423f4ba13d6d405bc0';
  edits CONSTANT text[] := ARRAY[
    -- 1. Variabel.
    $old$previous_origin gridex_service_permission.origins%rowtype;$old$,
    $new$previous_origin gridex_service_permission.origins%rowtype; termination_end timestamptz;
 today CONSTANT timestamptz:=date_trunc('day',now() AT TIME ZONE 'Europe/Stockholm') AT TIME ZONE INTERVAL '01:00';$new$,
    -- 2. Andra Z13 för samma anläggningar.
    $old$  objects:=jsonb_build_array(jsonb_build_object('point',NULL,$old$,
    $new$  -- NY.45: a further Z13 is sent only for a site that no open or approved Z13 of the same subtype holds.
  IF gridex_service_permission.z13_sites_covered_v1(a,p) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['z13_same_sites_open_or_approved']); END IF;
  objects:=jsonb_build_array(jsonb_build_object('point',NULL,$new$,
    -- 3. Bara underlag med en tillåten orsak räknas. Ett rättat underlag gäller då direkt.
    $old$ORDER BY x.id LIMIT 1;
  IF NOT FOUND OR (SELECT count(DISTINCT (x.permission_termination_reason,$old$,
    $new$AND x.permission_termination_reason IN ('B79','B80') ORDER BY x.id LIMIT 1;
  -- NY.44: our own Z18V says B80 (agreement ended) or B79 (customer revoked) and nothing else.
  IF NOT FOUND AND EXISTS(SELECT FROM public.ediel_service_evidence x WHERE x.company_id=c AND x.assignment_id=aid AND x.kind='service_contract' AND x.status='verified' AND x.approved_assignment_version=a.scope_basis_version AND x.valid_from<=now() AND (x.valid_to IS NULL OR x.valid_to>now()) AND x.approved_at<=now() AND x.permission_termination_reason IS NOT NULL) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['own_termination_reason_not_allowed']); END IF;
  IF e.id IS NULL OR (SELECT count(DISTINCT (x.permission_termination_reason,$new$,
    $old$AND x.approved_at<=now())<>1 THEN RETURN jsonb_build_object('status','held','missing',ARRAY['source_assessed_permission_termination']); END IF;$old$,
    $new$AND x.approved_at<=now() AND x.permission_termination_reason IN ('B79','B80'))<>1 THEN RETURN jsonb_build_object('status','held','missing',ARRAY['source_assessed_permission_termination']); END IF;$new$,
    -- 4. Det förra Z18V och dagens datum.
    $old$   IF NOT FOUND OR (NOT(previous_origin.basis->>'evidenceId'=e.id::text AND (previous_origin.basis->>'permissionStateVersion')::bigint=p.market_state_version) AND (p.metadata#>>'{z15,reason}' IS DISTINCT FROM 'Z24' OR p.market_state_version<=(previous_origin.basis->>'permissionStateVersion')::bigint)) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
  END IF;$old$,
    $new$   IF NOT FOUND THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
   -- A Z18V that never left us neither opens a cycle nor fixes a date.
   IF gridex_service_permission.message_may_have_left_v1(c,p.outbound_z18_message_id) THEN
    IF previous_origin.basis->>'evidenceId'=e.id::text AND (previous_origin.basis->>'permissionStateVersion')::bigint=p.market_state_version THEN termination_end:=(previous_origin.basis#>>'{objects,0,permissionEnd}')::timestamptz;
    ELSIF (p.metadata#>>'{z15,reason}' IS DISTINCT FROM 'Z24' OR p.market_state_version<=(previous_origin.basis->>'permissionStateVersion')::bigint) AND NOT gridex_service_permission.termination_refused_v1(previous_origin) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
   -- Another assignment's Z18V for the same permission still leaves today. A second one would say the same.
   ELSIF previous_origin.assignment_id<>aid AND (previous_origin.basis->>'permissionStateVersion')::bigint=p.market_state_version AND (previous_origin.basis#>>'{objects,0,permissionEnd}')::timestamptz=today THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
  END IF;
  -- NY.43: the wire carries the Swedish date of the day it is sent. The evidence keeps the end of the
  -- agreement. Field 327 is always read as +01:00, so today's midnight is in standard time all year.
  IF termination_end IS NULL THEN
   IF e.permission_termination_at>now() THEN RETURN jsonb_build_object('status','held','missing',ARRAY['permission_termination_not_reached']); END IF;
   termination_end:=today;
  END IF;$new$,
    $old$'permissionEnd',e.permission_termination_at) ORDER BY$old$,
    $new$'permissionEnd',termination_end) ORDER BY$new$
  ];
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure(signature);
  original pg_catalog.pg_proc%ROWTYPE;
  qualified pg_catalog.pg_proc%ROWTYPE;
  definition text;
  body text;
  actual_sha256 text;
  i integer;
BEGIN
  IF function_id IS NULL THEN RAISE EXCEPTION 'permission_ny43_predecessor_required' USING ERRCODE = '55000'; END IF;
  SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = function_id;
  actual_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(original.prosrc, 'UTF8')), 'hex');
  IF original.prosecdef IS DISTINCT FROM true OR actual_sha256 NOT IN (predecessor_sha256, qualified_sha256) THEN
    RAISE EXCEPTION 'permission_ny43_predecessor_required' USING ERRCODE = '55000', DETAIL = actual_sha256;
  END IF;
  IF actual_sha256 = qualified_sha256 THEN RETURN; END IF;
  body := original.prosrc;
  FOR i IN 1 .. cardinality(edits) BY 2 LOOP
    IF length(body) - length(replace(body, edits[i], '')) <> length(edits[i]) THEN
      RAISE EXCEPTION 'permission_ny43_predecessor_required' USING ERRCODE = '55000', DETAIL = i::text;
    END IF;
    body := replace(body, edits[i], edits[i + 1]);
  END LOOP;
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, original.prosrc, '')) <> length(original.prosrc)
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex') IS DISTINCT FROM qualified_sha256 THEN
    RAISE EXCEPTION 'permission_ny43_definition_changed' USING ERRCODE = '55000',
      DETAIL = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex');
  END IF;
  EXECUTE replace(definition, original.prosrc, body);
  SELECT * INTO STRICT qualified FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF qualified.prosrc IS DISTINCT FROM body OR (to_jsonb(qualified) - 'prosrc') IS DISTINCT FROM (to_jsonb(original) - 'prosrc') THEN
    RAISE EXCEPTION 'permission_ny43_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$migration$;

-- Reservationen. Datumet ingår i nyckeln, så en ny dag ger ett nytt Z18V. Det gamla annulleras i
-- samma transaktion. Har det gått ut nekas en andra begäran.
CREATE OR REPLACE FUNCTION gridex_service_permission.reserve_v1(c uuid, aid uuid, actor uuid, expected_version bigint, code text, pid uuid, iid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE b jsonb; i public.ediel_message_intents%rowtype; saved gridex_service_permission.origins%rowtype; prior gridex_service_permission.origins%rowtype; v_command_key text;
BEGIN
 IF code='Z18' THEN
  -- Same order as the check at sending: sources, messages, permission. The unsent Z18V is locked
  -- before it is judged, so it cannot be sent and replaced at the same time.
  PERFORM gridex_ediel_services.lock_evidence_graph_v1();
  LOCK TABLE public.ediel_messages IN ROW EXCLUSIVE MODE;
  PERFORM m.id FROM public.ediel_messages m WHERE m.company_id=c AND m.id IN (SELECT o.message_id FROM gridex_service_permission.origins o WHERE o.company_id=c AND o.permission_id=pid AND o.message_code='Z18') ORDER BY m.id FOR UPDATE;
 END IF;
 b:=gridex_service_permission.context_v1(c,aid,actor,expected_version,code,pid);
 IF b->>'status' IS DISTINCT FROM 'authorized' THEN RETURN b; END IF;
 SELECT * INTO STRICT i FROM public.ediel_message_intents WHERE id=iid AND company_id=c FOR SHARE;
 IF i.business_process IS DISTINCT FROM 'metering_permission' OR i.environment IS DISTINCT FROM b->>'environment' OR i.message_family IS DISTINCT FROM 'PRODAT' OR i.message_code IS DISTINCT FROM code OR i.customer_id IS DISTINCT FROM (b->>'customerId')::uuid OR i.payload->'sourcePermissionBasis' IS DISTINCT FROM b THEN RAISE EXCEPTION 'ediel_permission_origin_intent_mismatch'; END IF;
 -- An intent keeps the key it once got. Keys from before NY.43 carry no date.
 SELECT o.command_key INTO v_command_key FROM gridex_service_permission.origins o WHERE o.intent_id=iid AND o.company_id=c AND o.permission_id=pid AND o.message_code=code;
 v_command_key:=coalesce(v_command_key,CASE WHEN code='Z13' THEN 'original' ELSE (b->>'evidenceId')||':'||(b->>'permissionStateVersion')||':'||((b#>>'{objects,0,permissionEnd}')::timestamptz AT TIME ZONE INTERVAL '01:00')::date END);
 IF code='Z18' THEN
  FOR prior IN SELECT o.* FROM gridex_service_permission.origins o WHERE o.company_id=c AND o.permission_id=pid AND o.message_code='Z18' AND o.message_id IS NOT NULL AND o.intent_id<>iid ORDER BY o.created_at,o.intent_id LOOP
   IF gridex_service_permission.message_may_have_left_v1(c,prior.message_id) THEN
    IF prior.basis->>'evidenceId'=b->>'evidenceId' AND prior.basis->>'permissionStateVersion'=b->>'permissionStateVersion' THEN RAISE EXCEPTION 'ediel_permission_origin_frozen_basis_conflict'; END IF;
    CONTINUE;
   END IF;
   UPDATE public.ediel_messages SET status='cancelled',processing_status='cancelled',failure_reason='ediel_permission_termination_replaced',updated_by=actor,updated_at=now() WHERE company_id=c AND id=prior.message_id AND status<>'cancelled';
   IF FOUND THEN INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by) VALUES(c,prior.message_id,'cancelled','warning','Status uppdaterad till cancelled.',jsonb_build_object('failureReason','ediel_permission_termination_replaced','replacedByIntentId',iid),actor); END IF;
   UPDATE public.ediel_outbox SET status='superseded',last_error='ediel_permission_termination_replaced',locked_at=NULL,locked_by=NULL,updated_by=actor,updated_at=now() WHERE company_id=c AND ediel_message_id=prior.message_id AND status<>'superseded';
  END LOOP;
 END IF;
 INSERT INTO gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,actor_user_id,message_code,command_key,basis) VALUES(iid,c,aid,pid,actor,code,v_command_key,b) ON CONFLICT(company_id,permission_id,message_code,command_key) DO NOTHING;
 SELECT * INTO STRICT saved FROM gridex_service_permission.origins WHERE company_id=c AND permission_id=pid AND message_code=code AND origins.command_key=v_command_key FOR UPDATE;
 IF saved.intent_id IS DISTINCT FROM iid OR saved.basis IS DISTINCT FROM b THEN RAISE EXCEPTION 'ediel_permission_origin_frozen_basis_conflict'; END IF;
 RETURN jsonb_build_object('status','reserved','messageId',saved.message_id);
END $function$;

-- Kontrollen av källan. Ett Z18V med ett tidigare datum får en egen felkod. Kontrollen anropas både
-- när sändningen förbereds och när den börjar, så koden är densamma.
CREATE OR REPLACE FUNCTION gridex_service_permission.require_original_source_current_v1(c uuid, message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE timing jsonb;s gridex_service_permission.origins%rowtype;current_source gridex_service_permission.origins%rowtype;b jsonb;m public.ediel_messages%rowtype;
BEGIN
 IF c IS NULL OR message IS NULL THEN RAISE EXCEPTION 'ediel_service_permission_scope_required';END IF;
 SELECT * INTO s FROM gridex_service_permission.origins WHERE company_id=c AND message_id=message;
 IF s.message_id IS NULL THEN RETURN;END IF;
 SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=c AND id=message FOR UPDATE;
 IF m.direction IS DISTINCT FROM 'outbound' OR m.message_family IS DISTINCT FROM 'PRODAT' OR m.message_code IS DISTINCT FROM s.message_code OR m.intent_id IS DISTINCT FROM s.intent_id OR m.environment IS DISTINCT FROM s.basis->>'environment'
  OR m.raw_payload IS NULL OR m.immutable_rendered_at IS NULL OR m.immutable_payload_hash IS NULL OR m.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'ediel_permission_origin_source_message_changed';END IF;
 -- NY.43: a Z18V that has not left us carries today's date. Both checks before sending come here.
 IF s.message_code='Z18' AND (s.basis#>>'{objects,0,permissionEnd}')::timestamptz<date_trunc('day',now() AT TIME ZONE 'Europe/Stockholm') AT TIME ZONE INTERVAL '01:00' AND NOT gridex_service_permission.message_may_have_left_v1(c,message) THEN
  IF m.status='cancelled' THEN RAISE EXCEPTION 'ediel_service_permission_message_cancelled';END IF;
  RAISE EXCEPTION 'ediel_permission_termination_date_not_today';
 END IF;
 b:=gridex_service_permission.context_source_v1(s.company_id,s.assignment_id,s.actor_user_id,(s.basis->>'assignmentVersion')::bigint,s.message_code,s.permission_id);
 SELECT * INTO current_source FROM gridex_service_permission.origins WHERE company_id=c AND message_id=message FOR SHARE;
 IF s.message_code='Z13' THEN timing:=gridex_service_permission.request_timing_source_v1(s.company_id,s.assignment_id,(s.basis->>'assignmentVersion')::bigint,true); IF timing->>'status' IS DISTINCT FROM 'authorized' OR timing->>'permissionId' IS DISTINCT FROM s.permission_id::text OR s.basis->'requestTiming' IS DISTINCT FROM timing->'proof' THEN RAISE EXCEPTION 'ediel_permission_origin_basis_stale';END IF; b:=b||jsonb_build_object('requestTiming',timing->'proof');END IF;
 IF current_source IS DISTINCT FROM s OR b IS DISTINCT FROM s.basis OR b->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'ediel_permission_origin_basis_stale';END IF;
 PERFORM gridex_service_permission.require_agreement_reference_v1(m,b);
 PERFORM gridex_service_permission.require_requested_method_v1(m,b);
END$function$;

-- Kontrollen före sändning. Ett annullerat Z13 eller Z18 går inte ut.
CREATE OR REPLACE FUNCTION public.ediel_require_service_permission_origin_current_v1(p_company_id uuid, p_message_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE op gridex_received_sources.prodat_recovery_operations%rowtype;origin jsonb;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_service_permission_scope_required';END IF;
 IF EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company_id AND m.id=p_message_id AND m.direction='outbound' AND m.message_family='PRODAT' AND m.message_code IN('Z13','Z18') AND m.status='cancelled') THEN RAISE EXCEPTION 'ediel_service_permission_message_cancelled';END IF;
 PERFORM gridex_service_permission.require_original_source_current_v1(p_company_id,p_message_id);
 SELECT operation.* INTO op FROM gridex_received_sources.prodat_recovery_messages link JOIN gridex_received_sources.prodat_recovery_operations operation ON operation.id=link.operation_id WHERE link.message_id=p_message_id AND operation.company_id=p_company_id;
 IF op.id IS NULL THEN RETURN;END IF;
 PERFORM public.ediel_require_prodat_recovery_current_v1(p_company_id,p_message_id);
 -- Same original service authority, without treating its preparer as today's
 -- transport executor. No new intent is rebound to an old service origin.
 origin:=gridex_received_sources.qualified_recovery_origin_v1(p_company_id,op.id);
 PERFORM gridex_service_permission.require_original_source_current_v1(p_company_id,(origin->>'sourceOriginMessageId')::uuid);
END$function$;

-- Ett Z18V som blev liggande över dygnsskiftet ger en uppgift till den som begärde det.
CREATE OR REPLACE FUNCTION gridex_service_permission.termination_not_sent_task_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE o gridex_service_permission.origins%rowtype;
BEGIN
  SELECT * INTO o FROM gridex_service_permission.origins x WHERE x.company_id = NEW.company_id AND x.message_id = NEW.ediel_message_id AND x.message_code = 'Z18';
  IF NOT FOUND OR EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = o.company_id AND t.customer_id = (o.basis ->> 'customerId')::uuid
      AND t.task_type = 'ediel_termination_not_sent' AND t.metadata ->> 'edielMessageId' = o.message_id::text) THEN RETURN NULL; END IF;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, assigned_to, metadata, created_by, updated_by)
    VALUES (o.company_id, (o.basis ->> 'customerId')::uuid, 'ediel_termination_not_sent', 'open', 'high', 'Uppsägningen av tillståndet skickades inte',
      'Z18V hann inte skickas samma dag som det skapades och bär därför fel datum. Begär uppsägningen igen, så skapas ett nytt Z18V med dagens datum. Det gamla annulleras.',
      o.actor_user_id, jsonb_build_object('edielMessageId', o.message_id, 'permissionId', o.permission_id, 'assignmentId', o.assignment_id), o.actor_user_id, o.actor_user_id);
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION gridex_service_permission.termination_not_sent_task_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ediel_termination_not_sent_task ON public.ediel_outbox;
CREATE TRIGGER ediel_termination_not_sent_task AFTER UPDATE OF status ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status = 'failed' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.last_error LIKE '%ediel_permission_termination_date_not_today%')
  EXECUTE FUNCTION gridex_service_permission.termination_not_sent_task_v1();

-- Uppgiften när en begäran för hand hålls: en egen text för de nya skälen.
CREATE OR REPLACE FUNCTION gridex_service_administration.manual_hold_v1(c uuid, customer uuid, actor uuid, selection jsonb, missing jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$DECLARE request_id uuid;task uuid;fingerprint text;v_title text:='Mätvärdestillstånd behöver källunderlag';advice text;v_description text:='Välj ett entydigt aktuellt tjänsteuppdrag och styrkt behörighetsunderlag innan marknadsbegäran skapas.';existing text;a public.ediel_service_assignments%rowtype;p public.metering_permissions%rowtype;BEGIN
 fingerprint:=encode(sha256(convert_to(selection::text||':'||missing::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_manual_permission:'||c::text||':'||customer::text||':'||actor::text||':'||fingerprint,0));
 SELECT r.id INTO request_id FROM gridex_service_administration.manual_permission_requests r WHERE r.company_id=c AND r.customer_id=customer AND r.actor_user_id=actor AND r.selection_hash=fingerprint;
 IF request_id IS NULL THEN
  request_id:=gen_random_uuid();
  IF missing ? 'z13_same_sites_open_or_approved' THEN
   SELECT * INTO p FROM public.metering_permissions x WHERE x.company_id=c AND x.customer_id=customer AND x.id=(selection->>'permissionId')::uuid;
   SELECT * INTO a FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.customer_id=customer
    AND x.id=coalesce((selection->>'assignmentId')::uuid,(SELECT l.assignment_id FROM public.ediel_assignment_permission_links l WHERE l.company_id=c AND l.permission_id=p.id LIMIT 1));
   SELECT string_agg(format('%s (%s)',coalesce(nullif(q.permission_reference,''),nullif(q.rff_li_reference,''),q.id::text),CASE WHEN held.waiting THEN 'väntar på svar' ELSE 'godkänt' END),', ' ORDER BY q.created_at,q.id),
     concat_ws(' ',CASE WHEN bool_or(held.waiting) THEN 'Väntar på svar: begär svar (Z14) från nätföretaget.' END,
      CASE WHEN bool_or(NOT held.waiting) THEN CASE a.mode WHEN 'VH' THEN 'Godkänt: be nätföretaget sända Z15VH när historiken är levererad.'
       ELSE 'Godkänt: avsluta tillståndet med Z18V först, om det inte längre behövs.' END END) INTO existing,advice
    FROM (SELECT k.permission_id,bool_and(k.waiting) AS waiting FROM gridex_service_permission.z13_covering_v1(a,p) k WHERE k.point=ANY(a.object_ids) GROUP BY k.permission_id) held
    JOIN public.metering_permissions q ON q.company_id=c AND q.id=held.permission_id;
   v_title:='Tillstånd finns redan för anläggningarna';
   v_description:='Uppdragets anläggningar ingår redan i ett tillstånd som är godkänt eller väntar på svar'||coalesce(': '||existing,'')||'. '||coalesce(advice,'');
  ELSIF missing ? 'permission_termination_not_reached' THEN
   v_title:='Avtalet har inte upphört ännu';
   v_description:='Z18V skickas först när avtalet har upphört. Vänta till slutdagen och begär uppsägningen igen.';
  ELSIF missing ? 'own_termination_reason_not_allowed' THEN
   v_title:='Uppsägningen har fel orsak';
   v_description:='Registrera ett nytt underlag med B80 när avtalet har upphört, eller B79 när kunden har återkallat. Begär sedan uppsägningen igen.';
  ELSIF missing ? 'prior_termination_cycle_not_source_cancelled' THEN
   v_title:='Uppsägningen av tillståndet finns redan';
   v_description:='Ett Z18V för tillståndet är redan skapat, och ett nytt kan inte ersätta det. Följ upp det Z18V som finns och nätföretagets svar på det.';
  END IF;
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,assigned_to,metadata,created_by,updated_by)
   VALUES(c,customer,'ediel_service_permission_source_held','open','high',v_title,v_description,actor,jsonb_build_object('serviceCommandRequestId',request_id,'selection',selection,'missing',missing,'marketActivationGranted',false),actor,actor) RETURNING id INTO task;
  INSERT INTO gridex_service_administration.manual_permission_requests(id,company_id,customer_id,actor_user_id,selection,selection_hash,missing,task_id) VALUES(request_id,c,customer,actor,selection,fingerprint,missing,task);
 END IF;
 RETURN jsonb_build_object('status','held','requestId',request_id,'missing',missing);
END $function$;
