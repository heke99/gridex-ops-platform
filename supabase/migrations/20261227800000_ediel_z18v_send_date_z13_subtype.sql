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

-- NY.45: ingår alla uppdragets anläggningar redan i en annan öppen eller godkänd Z13 med samma
-- undertyp? En begäran som själv har gått ut prövas inte igen, om den inte har nekats och ska rättas.
CREATE OR REPLACE FUNCTION gridex_service_permission.z13_sites_covered_v1(a public.ediel_service_assignments, p public.metering_permissions)
RETURNS boolean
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
      AND q.customer_id = a.customer_id AND q.id <> p.id
  ), request AS (
    -- Begäran och de rättelser som har gjorts av den.
    SELECT q.id AS permission_id, q.outbound_z13_message_id AS message_id FROM other q
    WHERE q.status IN ('z13_ready', 'z13_sent', 'waiting_for_customer_approval') AND q.outbound_z13_message_id IS NOT NULL
    UNION
    SELECT r.permission_id, corrected.message_id FROM request r
    JOIN gridex_received_sources.prodat_recovery_operations op ON op.company_id = a.company_id AND op.original_message_id = r.message_id
    JOIN gridex_received_sources.prodat_recovery_messages corrected ON corrected.operation_id = op.id
  ), covered AS (
    -- Godkänt och inte utlöpt. Historik täcks bara av ett godkännande för samma historiska period.
    SELECT s.facility_id AS point FROM other q
    JOIN public.metering_permission_sites s ON s.company_id = a.company_id AND s.metering_permission_id = q.id
    WHERE q.status IN ('approved', 'partially_approved', 'active', 'z14_received') AND s.status IN ('approved', 'active')
      AND (s.permission_end_at IS NULL OR s.permission_end_at > now())
      AND CASE WHEN a.mode = 'VH' THEN s.start_at <= a.data_start AND s.end_at >= a.data_end
        ELSE s.end_at IS NULL OR s.end_at > now() END
    UNION ALL
    -- Öppet: begäran väntar på svar. En Z13 bär en enda begäran, så ett negativt kvitto nekar hela.
    -- Av två som ännu inte har gått ut gäller den äldsta.
    SELECT unnest(b.object_ids) FROM request r
    JOIN public.ediel_messages m ON m.company_id = a.company_id AND m.id = r.message_id AND m.status <> 'cancelled'
    JOIN gridex_service_permission.origins o ON o.company_id = a.company_id AND o.permission_id = r.permission_id AND o.message_code = 'Z13'
    JOIN public.ediel_service_assignments b ON b.company_id = a.company_id AND b.id = o.assignment_id
    WHERE NOT EXISTS (SELECT FROM gridex_ack_authority.source_correlations k WHERE k.company_id = a.company_id AND k.source_message_id = m.id AND k.ack_outcome = 'negative')
      AND (gridex_service_permission.message_may_have_left_v1(a.company_id, m.id)
        OR m.status NOT IN ('failed', 'validation_failed') AND NOT EXISTS (SELECT FROM own WHERE (own.created_at, own.id) < (m.created_at, m.id)))
  )
  SELECT NOT EXISTS (SELECT FROM own WHERE gridex_service_permission.message_may_have_left_v1(a.company_id, own.id)
      AND NOT EXISTS (SELECT FROM gridex_ack_authority.source_correlations k WHERE k.company_id = a.company_id AND k.source_message_id = own.id AND k.ack_outcome = 'negative'))
    AND NOT EXISTS (SELECT FROM unnest(a.object_ids) wanted(point) WHERE NOT EXISTS (SELECT FROM covered c WHERE c.point = wanted.point))
$function$;
REVOKE ALL ON FUNCTION gridex_service_permission.z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions) FROM PUBLIC, anon, authenticated, service_role;

-- Underlaget. Samma kontrollerade ersättning som i 20261226200000: bara en känd föregångare ändras,
-- varje ställe ska finnas exakt en gång och inget annat än funktionskroppen får bli annorlunda.
DO $migration$
DECLARE
  signature CONSTANT text := 'gridex_service_permission.context_source_base_v1(uuid,uuid,uuid,bigint,text,uuid)';
  predecessor_sha256 CONSTANT text := '3dabe9bc2cc18026219eeeeec999bea8e8f22ff54b839bc5f7e5b2789bf6aa94';
  qualified_sha256 CONSTANT text := '4335c221043ec8164807657ce054118c74f9f20982b24e34fc8bfac0a1e7d4f8';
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
    -- 3. Orsaken, det förra Z18V och dagens datum.
    $old$  IF p.outbound_z18_message_id IS NOT NULL THEN$old$,
    $new$  -- NY.44: our own Z18V says B80 (agreement ended) or B79 (customer revoked) and nothing else.
  IF (e.permission_termination_reason IN ('B79','B80')) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',ARRAY['own_termination_reason_not_allowed']); END IF;
  IF p.outbound_z18_message_id IS NOT NULL THEN$new$,
    $old$   IF NOT FOUND OR (NOT(previous_origin.basis->>'evidenceId'=e.id::text AND (previous_origin.basis->>'permissionStateVersion')::bigint=p.market_state_version) AND (p.metadata#>>'{z15,reason}' IS DISTINCT FROM 'Z24' OR p.market_state_version<=(previous_origin.basis->>'permissionStateVersion')::bigint)) THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
  END IF;$old$,
    $new$   IF NOT FOUND THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
   -- A Z18V that never left us neither opens a cycle nor fixes a date.
   IF gridex_service_permission.message_may_have_left_v1(c,p.outbound_z18_message_id) THEN
    IF previous_origin.basis->>'evidenceId'=e.id::text AND (previous_origin.basis->>'permissionStateVersion')::bigint=p.market_state_version THEN termination_end:=(previous_origin.basis#>>'{objects,0,permissionEnd}')::timestamptz;
    ELSIF p.metadata#>>'{z15,reason}' IS DISTINCT FROM 'Z24' OR p.market_state_version<=(previous_origin.basis->>'permissionStateVersion')::bigint THEN RETURN jsonb_build_object('status','held','missing',ARRAY['prior_termination_cycle_not_source_cancelled']); END IF;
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
