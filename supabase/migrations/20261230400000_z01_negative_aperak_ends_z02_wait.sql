-- R44.5.6 F02, PV.02, PV.03, NY.02: the wait for Z02 also ends when the grid
-- company answers the Z01 with a negative APERAK. The watch becomes rejected and
-- the customer request goes to correction. A late Z02 does not revive the request.
-- No new Z01 is ever sent from here. A Z02 that was applied before the refusal
-- stands: the watch stays fulfilled and the request keeps its answer.
BEGIN;
SET LOCAL lock_timeout='10s';

-- The committed negative answer for one physical object of one sent Z01: the
-- whole document, or the own object key of the acknowledgement authority.
CREATE FUNCTION gridex_business_expectations.z01_object_refusal_v1(p_company uuid,p_environment text,p_source uuid,p_source_hash text,p_line_index integer)
RETURNS TABLE(ack_message_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE original_raw text;object_key text;
BEGIN
 -- Without any negative answer the original is not parsed again.
 IF NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=p_source AND x.ack_family='APERAK' AND x.outcome='negative') THEN RETURN; END IF;
 IF EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=p_source AND x.ack_family='APERAK' AND x.outcome='negative' AND x.ack_scope='object') THEN
  SELECT m.raw_payload INTO original_raw FROM public.ediel_messages m WHERE m.id=p_source AND m.company_id=p_company AND m.environment=p_environment;
  SELECT gridex_ack_authority.prodat_physical_scope_key_v1(p_source,p_line_index,o->>'li') INTO object_key
   FROM jsonb_array_elements(gridex_ack_authority.prodat_physical_source_objects_v1(original_raw)) o WHERE (o->>'lineIndex')::integer=p_line_index;
 END IF;
 RETURN QUERY SELECT c.ack_message_id FROM gridex_ack_authority.scope_outcomes x
  JOIN gridex_ack_authority.source_correlations c ON c.ack_message_id=x.ack_message_id AND c.source_message_id=x.source_message_id AND c.ack_family=x.ack_family
  JOIN public.ediel_messages m ON m.id=c.ack_message_id AND m.company_id=c.company_id AND m.environment=c.environment AND m.direction='inbound' AND m.message_family='APERAK'
  WHERE x.source_message_id=p_source AND x.ack_family='APERAK' AND x.outcome='negative'
   AND (x.ack_scope='message' OR (x.ack_scope='object' AND x.source_reference=object_key))
   AND c.company_id=p_company AND c.environment=p_environment AND c.source_payload_hash=p_source_hash
   AND c.ack_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  ORDER BY c.correlated_at,c.ack_message_id LIMIT 1;
END $$;

-- The customer request of a fully rejected Z01 leaves the wait and names what
-- the grid company refused. Only requests that still wait for that answer move.
-- The refusal is recorded on every request, so that a closed one is known too.
CREATE FUNCTION gridex_business_expectations.close_rejected_z01_request_v1(p_company uuid,p_environment text,p_source uuid,p_ack uuid,p_rejected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE request public.customer_info_requests%rowtype;actor uuid;errors jsonb;reason text;
 next_step constant text:='Kontakta kunden, rätta uppgifterna och sänd en ny Z01.';
BEGIN
 SELECT c.actor_user_id INTO STRICT actor FROM gridex_ack_authority.source_correlations c
  WHERE c.ack_message_id=p_ack AND c.source_message_id=p_source AND c.company_id=p_company AND c.environment=p_environment;
 -- Error code and field exactly as the received answers state them.
 SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('code',own.code,'field',own.field)),'[]') INTO errors FROM (
  SELECT t.x#>>'{elements,1,0}' AS code,
   (SELECT f.x#>>'{elements,3,0}' FROM jsonb_array_elements(a.tokens) f(x) WHERE f.x->>'tag'='FTX' AND (f.x->>'index')::integer>(t.x->>'index')::integer
     AND (f.x->>'index')::integer<coalesce((SELECT min((n.x->>'index')::integer) FROM jsonb_array_elements(a.tokens) n(x) WHERE n.x->>'tag'='ERC' AND (n.x->>'index')::integer>(t.x->>'index')::integer),2147483647)
    ORDER BY (f.x->>'index')::integer LIMIT 1) AS field
  FROM (SELECT gridex_received_sources.wire_tokens_bounded_v1(m.raw_payload,999999) AS tokens FROM public.ediel_messages m
    WHERE m.company_id=p_company AND m.environment=p_environment AND m.id IN (SELECT (r->>'ackMessageId')::uuid FROM jsonb_array_elements(p_rejected) r)) a
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(a.tokens,'[]')) t(x)
  WHERE t.x->>'tag'='ERC' AND t.x#>>'{elements,1,0}' IS DISTINCT FROM '100') own;
 reason:='Nätföretaget avvisade begäran med negativt APERAK'||coalesce((SELECT ' ('||string_agg('felkod '||(x->>'code')||coalesce(', fält '||nullif(x->>'field',''),''),'; ' ORDER BY x->>'code',x->>'field')||')'
  FROM jsonb_array_elements(errors) x WHERE nullif(x->>'code','') IS NOT NULL),'')||'.';
 FOR request IN SELECT r.* FROM public.customer_info_requests r WHERE r.company_id=p_company AND r.ediel_message_id=p_source
  ORDER BY r.id FOR UPDATE LOOP
  -- The watch proves that the Z01 was sent, so a request whose own projection
  -- lagged behind (ready_to_send, z01_prepared) waits for the same answer.
  IF request.status IN ('ready_to_send','z01_prepared','sent_to_grid_owner','sent','waiting_response','waiting_for_contrl','waiting_for_aperak','waiting_for_z02')
   OR (request.status='manual_review_required' AND request.blocker_code IN ('response_overdue','z02_original_refused')) THEN
   UPDATE public.customer_info_requests SET status='negative_aperak',blocker_code='negative_aperak',blocker_reason=reason,
    blocker_details=jsonb_build_object('blocker_code','negative_aperak','blocker_reason',reason,'next_required_action',next_step,'ackMessageId',p_ack,'errors',errors,'automaticResendAllowed',false),
    next_required_action=next_step,updated_by=actor,updated_at=now() WHERE id=request.id AND company_id=p_company;
  END IF;
  INSERT INTO public.customer_info_request_events(company_id,customer_info_request_id,customer_id,event_type,message,payload,created_by)
   VALUES(p_company,request.id,request.customer_id,'z01_negative_aperak',reason||' '||next_step,
    jsonb_build_object('ackMessageId',p_ack,'sourceMessageId',p_source,'previousStatus',request.status,'errors',errors,'rejectedObjects',p_rejected,'automaticResendAllowed',false),actor);
  -- The automation step that waited for this answer goes to review. It would
  -- otherwise block the corrected request a handler asks for.
  UPDATE public.customer_operation_jobs SET status='needs_review',last_error=reason,updated_at=now()
   WHERE company_id=p_company AND customer_id=request.customer_id AND job_type='request_customer_data' AND status='waiting_response'
    AND result->>'customer_info_request_id'=request.id::text;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION gridex_business_expectations.reconcile_before_supply_rescission_v1(p_expectation uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE b gridex_business_expectations.bindings%rowtype; e public.ediel_business_expectations%rowtype;
 resolved uuid; decision text; original public.ediel_messages%rowtype; original_wire jsonb;
 own jsonb; refusal record; rejected jsonb:='[]'; answered_by_z02 boolean:=false; bound_requests uuid[]; held_requests uuid[];
BEGIN
 SELECT * INTO b FROM gridex_business_expectations.bindings WHERE expectation_id=p_expectation;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO e FROM public.ediel_business_expectations WHERE id=p_expectation AND company_id=b.company_id AND environment=b.environment FOR UPDATE;
 IF NOT FOUND OR e.status NOT IN ('pending','timeout','manual_review') THEN RETURN; END IF;
 IF e.expected_code='Z02' THEN
  SELECT * INTO original FROM public.ediel_messages WHERE id=b.source_message_id AND company_id=b.company_id AND environment=b.environment;
  IF NOT FOUND OR original.immutable_payload_hash IS DISTINCT FROM b.source_payload_hash OR b.source_payload_hash IS DISTINCT FROM encode(sha256(convert_to(original.raw_payload,'UTF8')),'hex') THEN RETURN; END IF;
  original_wire:=gridex_received_sources.z02_core_wire_v1(original.raw_payload);
  IF original_wire IS NULL OR jsonb_array_length(original_wire->'objects')=0 THEN RETURN; END IF;
  -- F02: every own object needs its answer, a Z02 or a negative APERAK. The
  -- outcome comes only from the immutable acknowledgement authority.
  FOR own IN SELECT o FROM jsonb_array_elements(original_wire->'objects') o LOOP
   IF EXISTS(
    SELECT FROM gridex_received_sources.z02_core_applications tr JOIN public.ediel_messages m ON m.id=tr.source_message_id AND m.company_id=tr.company_id AND m.environment=tr.environment
    WHERE tr.company_id=b.company_id AND tr.environment=b.environment AND tr.originating_z01_message_id=b.source_message_id
     AND tr.object_id=own->>'objectId' AND tr.identity_agency=own->>'identityAgency'
     AND tr.source_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')) THEN answered_by_z02:=true; CONTINUE; END IF;
   SELECT * INTO refusal FROM gridex_business_expectations.z01_object_refusal_v1(b.company_id,b.environment,b.source_message_id,b.source_payload_hash,(own->>'segmentIndex')::integer);
   IF NOT FOUND THEN RETURN; END IF;
   rejected:=rejected||jsonb_build_array(jsonb_build_object('objectId',own->>'objectId','identityAgency',own->>'identityAgency',
    'lineReference',own->>'lineReference','ackMessageId',refusal.ack_message_id));
  END LOOP;
  IF NOT answered_by_z02 THEN
   SELECT c.ack_message_id INTO STRICT resolved FROM gridex_ack_authority.source_correlations c
    WHERE c.company_id=b.company_id AND c.environment=b.environment AND c.source_message_id=b.source_message_id
     AND EXISTS(SELECT FROM jsonb_array_elements(rejected) r WHERE r->>'ackMessageId'=c.ack_message_id::text)
    ORDER BY c.correlated_at DESC,c.ack_message_id LIMIT 1;
   -- The Z02 owner locks the customer request before the watch, so waiting for
   -- a held request here could deadlock. The next read or expiry run decides.
   SELECT coalesce(array_agg(r.id),'{}') INTO bound_requests FROM public.customer_info_requests r
    WHERE r.company_id=b.company_id AND r.ediel_message_id=b.source_message_id;
   SELECT coalesce(array_agg(held.id),'{}') INTO held_requests FROM (SELECT r.id FROM public.customer_info_requests r
    WHERE r.company_id=b.company_id AND r.id=ANY(bound_requests) ORDER BY r.id FOR UPDATE SKIP LOCKED) held;
   IF cardinality(held_requests)<>cardinality(bound_requests) THEN RETURN; END IF;
   UPDATE public.ediel_business_expectations SET status='rejected',fulfilled_by_message_id=resolved,updated_at=now(),
    metadata=metadata||jsonb_build_object('resolvedBy','negative_aperak','resolvedAt',now(),'rejectedObjects',rejected) WHERE id=e.id;
   PERFORM gridex_business_expectations.close_rejected_z01_request_v1(b.company_id,b.environment,b.source_message_id,resolved,rejected);
   RETURN;
  END IF;
  SELECT tr.source_message_id,'fulfilled' INTO resolved,decision
   FROM gridex_received_sources.z02_core_applications tr JOIN public.ediel_messages m ON m.id=tr.source_message_id AND m.company_id=tr.company_id AND m.environment=tr.environment
   WHERE tr.company_id=b.company_id AND tr.environment=b.environment AND tr.originating_z01_message_id=b.source_message_id
    AND tr.source_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND m.direction='inbound'
   ORDER BY tr.applied_at DESC,tr.source_message_id LIMIT 1;
 ELSIF e.expected_code='Z14' THEN
  SELECT tr.source_message_id,CASE WHEN tr.resulting_state->>'status' IN ('rejected_active','rejected_passive_timeout') THEN 'rejected' ELSE 'fulfilled' END INTO resolved,decision
   FROM gridex_received_sources.permission_transitions tr JOIN public.ediel_messages m ON m.id=tr.source_message_id AND m.company_id=tr.company_id AND m.environment=b.environment
   WHERE tr.company_id=b.company_id AND tr.qualified_original_message_id=b.source_message_id AND tr.qualified_expected_message_code='Z14'
    AND tr.resulting_state->>'inbound_z14_message_id'=tr.source_message_id::text
    AND tr.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND m.direction='inbound'
   ORDER BY tr.applied_at,tr.source_message_id LIMIT 1;
 ELSIF e.expected_code='Z15' THEN
  -- The permission source owner supplies exact physical request/result
  -- correlation; a last-outbound pointer alone never qualifies a notice.
  SELECT tr.source_message_id,'fulfilled' INTO resolved,decision
   FROM gridex_received_sources.permission_transitions tr JOIN public.ediel_messages m ON m.id=tr.source_message_id AND m.company_id=tr.company_id AND m.environment=b.environment
   WHERE tr.company_id=b.company_id AND tr.qualified_original_message_id=b.source_message_id AND tr.qualified_expected_message_code='Z15'
    AND tr.resulting_state->>'inbound_z15_message_id'=tr.source_message_id::text
    AND tr.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND m.direction='inbound'
   ORDER BY tr.applied_at,tr.source_message_id LIMIT 1;
 END IF;
 IF resolved IS NOT NULL THEN
  UPDATE public.ediel_business_expectations SET status=decision,fulfilled_by_message_id=resolved,updated_at=now(),
   metadata=metadata||jsonb_build_object('resolvedBy','immutable_applied_business_source','resolvedAt',now())
    ||CASE WHEN rejected='[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('rejectedObjects',rejected) END WHERE id=e.id;
 END IF;
END $$;

-- The authority writes the correlation before its object outcomes, so the watch
-- is reconciled once the whole answer is committed.
CREATE FUNCTION gridex_business_expectations.reconcile_on_negative_aperak_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE watch uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.ack_message_id=NEW.ack_message_id AND x.source_message_id=NEW.source_message_id AND x.outcome='negative') THEN RETURN NULL; END IF;
 FOR watch IN SELECT owned.expectation_id FROM gridex_business_expectations.bindings owned JOIN public.ediel_business_expectations x ON x.id=owned.expectation_id
  WHERE owned.company_id=NEW.company_id AND owned.environment=NEW.environment AND owned.source_message_id=NEW.source_message_id
   AND owned.source_payload_hash=NEW.source_payload_hash AND x.expected_code='Z02' ORDER BY owned.expectation_id LOOP
  PERFORM gridex_business_expectations.reconcile_v1(watch);
 END LOOP;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reconcile_z01_watch_on_negative_aperak AFTER INSERT ON gridex_ack_authority.source_correlations
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.ack_family='APERAK') EXECUTE FUNCTION gridex_business_expectations.reconcile_on_negative_aperak_v1();

-- F02: true when the grid company refused the own object of the request's Z01.
-- The immutable acknowledgement authority decides, also when the projection of
-- the request lags behind or a handler has closed the request.
CREATE FUNCTION gridex_business_expectations.z01_request_refused_v1(p_company uuid,p_request uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE request public.customer_info_requests%rowtype;original public.ediel_messages%rowtype;wire jsonb;own jsonb;facility text;
 own_found boolean:=false;any_refused boolean:=false;
BEGIN
 SELECT * INTO request FROM public.customer_info_requests WHERE id=p_request AND company_id=p_company;
 IF NOT FOUND THEN RETURN false; END IF;
 IF request.status='negative_aperak' THEN RETURN true; END IF;
 SELECT * INTO original FROM public.ediel_messages WHERE id=request.ediel_message_id AND company_id=p_company
  AND direction='outbound' AND message_family='PRODAT' AND message_code='Z01';
 IF NOT FOUND OR NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=original.id AND x.ack_family='APERAK' AND x.outcome='negative') THEN RETURN false; END IF;
 wire:=gridex_received_sources.z02_core_wire_v1(original.raw_payload);
 IF wire IS NULL THEN RETURN true; END IF;
 SELECT coalesce(nullif(btrim(s.normalized_facility_id),''),nullif(btrim(s.facility_id),'')) INTO facility
  FROM public.customer_sites s WHERE s.id=request.site_id AND s.company_id=p_company;
 FOR own IN SELECT o FROM jsonb_array_elements(wire->'objects') o LOOP
  IF EXISTS(SELECT FROM gridex_business_expectations.z01_object_refusal_v1(p_company,original.environment,original.id,original.immutable_payload_hash,(own->>'segmentIndex')::integer)) THEN
   IF own->>'objectId'=facility THEN RETURN true; END IF;
   any_refused:=true;
  ELSIF own->>'objectId'=facility THEN own_found:=true; END IF;
 END LOOP;
 -- The site no longer names an object of the Z01: any refusal needs a person.
 RETURN any_refused AND NOT own_found;
END $$;

-- F02: holds a late Z02 for a refused Z01 under the request lock and opens one
-- case per Z02. The request keeps its status. Returns NULL when nothing is held.
CREATE FUNCTION gridex_business_expectations.hold_z02_after_refusal_v1(p_company uuid,p_request uuid,p_message uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE request public.customer_info_requests%rowtype;created boolean:=false;source_key text:='z02-after-refusal:'||p_message;
 reason constant text:='Nätföretaget har avvisat Z01 och sänt Z02 för samma begäran. Uppgifterna är inte införda och inget byte är startat.';
 next_step constant text:='Kontakta nätföretaget. Rätta uppgifterna och sänd en ny Z01, om det inte redan är gjort.';
BEGIN
 SELECT * INTO request FROM public.customer_info_requests WHERE id=p_request AND company_id=p_company FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM public.ediel_messages m WHERE m.id=p_message AND m.company_id=p_company AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z02')
  OR EXISTS(SELECT FROM public.ediel_messages own JOIN public.ediel_messages m ON m.id=p_message WHERE own.id=request.ediel_message_id AND own.environment IS DISTINCT FROM m.environment)
  -- A Z02 that was applied before the refusal stays the answer.
  OR EXISTS(SELECT FROM gridex_received_sources.z02_core_applications a WHERE a.source_message_id=p_message AND a.request_id=p_request)
  OR NOT gridex_business_expectations.z01_request_refused_v1(p_company,p_request) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company AND t.customer_id=request.customer_id
  AND t.task_type='inbound_ediel_mail_review' AND t.metadata->>'sourceId'=source_key) THEN
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata,created_by,updated_by)
   VALUES(p_company,request.customer_id,request.site_id,request.metering_point_id,'inbound_ediel_mail_review','open','high','Z02 kom efter avvisad Z01',reason||' '||next_step,
    jsonb_build_object('sourceId',source_key,'edielMessageId',p_message,'customerInfoRequestId',p_request,'originatingZ01MessageId',request.ediel_message_id,'automaticResendAllowed',false),p_actor,p_actor);
  created:=true;
 END IF;
 RETURN jsonb_build_object('code','z02_original_refused','reason',reason,'nextStep',next_step,'created',created);
END $$;

-- The application asks before it queues the answer.
CREATE FUNCTION public.gridex_hold_z02_after_refusal_v1(p_company_id uuid,p_request_id uuid,p_message_id uuid,p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'z02_source_service_required' USING ERRCODE='42501'; END IF;
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'z02_execution_actor_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_business_expectations.hold_z02_after_refusal_v1(p_company_id,p_request_id,p_message_id,p_actor_user_id);
END $$;

-- Runs before every other Z02 gate on the job (the trigger name sorts first).
-- Those gates move the request to review, and automation would then resume it.
CREATE FUNCTION gridex_business_expectations.hold_refused_z02_job_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE held jsonb;own_uuid constant text:='^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
BEGIN
 IF NEW.job_type<>'apply_inbound_grid_owner_response' OR NEW.status NOT IN ('queued','running')
  OR (NEW.payload->>'customer_info_request_id'~own_uuid AND NEW.payload->>'ediel_message_id'~own_uuid) IS NOT TRUE THEN RETURN NEW; END IF;
 held:=gridex_business_expectations.hold_z02_after_refusal_v1(NEW.company_id,(NEW.payload->>'customer_info_request_id')::uuid,(NEW.payload->>'ediel_message_id')::uuid,NEW.created_by);
 IF held IS NULL THEN RETURN NEW; END IF;
 NEW.status:='needs_review';NEW.last_error:=held->>'reason';
 NEW.result:=coalesce(NEW.result,'{}'::jsonb)||jsonb_build_object('reason',held->>'code','reason_code',held->>'code',
  'blocker_reason',held->>'reason','next_required_action',held->>'nextStep','z02_atomic_core_applied',false);
 RETURN NEW;
END $$;
CREATE TRIGGER trg_customer_operation_job_z02_a_refused_original BEFORE INSERT OR UPDATE OF status,payload,job_type,request_snapshot,result
 ON public.customer_operation_jobs FOR EACH ROW EXECUTE FUNCTION gridex_business_expectations.hold_refused_z02_job_v1();

CREATE OR REPLACE FUNCTION public.gridex_apply_exact_z02_core(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_request_id uuid, p_message_id uuid, p_operation_id uuid DEFAULT NULL::uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.ediel_messages%rowtype;s gridex_received_sources.sources%rowtype;
 prior gridex_received_sources.z02_core_applications%rowtype;application jsonb;obj jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'z02_source_service_required' USING ERRCODE='42501';END IF;
 -- Preserve the deployed atomic-core request -> message -> site lock order.
 -- These are the same tenant/customer/site predicates as the protected kernel.
 IF NOT EXISTS(SELECT FROM gridex_received_sources.z02_core_applications
  WHERE source_message_id=p_message_id AND request_id=p_request_id) THEN
  PERFORM r.id FROM public.customer_info_requests r WHERE r.id=p_request_id
   AND r.company_id=p_company_id AND r.customer_id=p_customer_id AND r.site_id=p_site_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','z02_request_site_customer_mismatch');END IF;
 END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id FOR UPDATE;
 IF m.id IS NULL OR m.direction IS DISTINCT FROM 'inbound' OR m.message_family IS DISTINCT FROM 'PRODAT' OR m.message_code IS DISTINCT FROM 'Z02' THEN
  RETURN jsonb_build_object('ok',false,'code','z02_inbound_message_not_found');END IF;
 IF NOT EXISTS(SELECT FROM gridex_received_sources.z02_core_applications
  WHERE source_message_id=p_message_id AND request_id=p_request_id) THEN
  PERFORM site.id FROM public.customer_sites site WHERE site.id=p_site_id
   AND site.company_id=p_company_id AND site.customer_id=p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','z02_site_not_found');END IF;
 END IF;
 SELECT * INTO s FROM gridex_received_sources.sources WHERE source_message_id=m.id AND company_id=p_company_id AND environment=m.environment AND message_code='Z02';
 IF s.source_message_id IS NULL OR s.raw_payload IS NULL OR s.raw_payload IS DISTINCT FROM m.raw_payload
  OR s.payload_hash IS DISTINCT FROM m.immutable_payload_hash OR s.payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN
  RETURN jsonb_build_object('ok',false,'code','z02_frozen_source_unavailable');END IF;
 SELECT * INTO prior FROM gridex_received_sources.z02_core_applications WHERE source_message_id=m.id AND request_id=p_request_id;
 IF prior.source_message_id IS NOT NULL AND (prior.company_id IS DISTINCT FROM p_company_id OR prior.environment IS DISTINCT FROM m.environment
   OR prior.customer_id IS DISTINCT FROM p_customer_id OR prior.site_id IS DISTINCT FROM p_site_id OR prior.source_payload_hash IS DISTINCT FROM s.payload_hash) THEN
  RETURN jsonb_build_object('ok',false,'code','z02_applied_source_scope_mismatch');END IF;
 -- Fixed history remains confidential. Current READ authorization does not
 -- relabel, replay or apply the old result and does not reselect its rulepack.
 PERFORM cm.user_id FROM public.company_memberships cm WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id
  AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'z02_execution_actor_required' USING ERRCODE='42501';END IF;
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'z02_execution_actor_required' USING ERRCODE='42501';END IF;
 IF prior.source_message_id IS NOT NULL THEN
  IF NOT(coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'communication.read'),false)
   OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.read'),false)) THEN
   RAISE EXCEPTION 'z02_history_actor_read_required' USING ERRCODE='42501';END IF;
  RETURN prior.result;
 END IF;
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'z02_execution_actor_required' USING ERRCODE='42501';END IF;
 PERFORM gridex_ediel_inbound_context.require_v1(p_company_id,m.id);
 PERFORM gridex_ediel_source_rules.require_v1(p_company_id,m.id);
 application:=gridex_received_sources.require_prodat_application_objects_v1(p_company_id,m.id);
 IF application->>'headerDecision' IS DISTINCT FROM 'accepted' OR jsonb_typeof(application->'objects') IS DISTINCT FROM 'array'
  OR jsonb_array_length(application->'objects')=0 THEN RETURN jsonb_build_object('ok',false,'code','z02_own_application_scope_unavailable');END IF;
 -- The legacy whole-source Z02 operation still requires global acceptance.
 -- Its exact own LIN/register correlation is unchanged in the delegate. Full
 -- canonical field-owner acceptance is additionally required, never inferred
 -- from a register-only or ACK-planning facet.
 FOR obj IN SELECT e FROM jsonb_array_elements(application->'objects') e LOOP
  IF gridex_received_sources.prodat_application_object_accepted_v1(p_company_id,m.id,(application->>'assessmentId')::uuid,obj-'applicationDecision'-'reasonCodes') IS DISTINCT FROM true THEN
   RETURN jsonb_build_object('ok',false,'code','z02_own_application_scope_unavailable');END IF;
 END LOOP;
 -- F02: a refused Z01 is never revived by a late Z02. The request lock taken
 -- above keeps the answer stable until this apply is committed.
 IF gridex_business_expectations.z01_request_refused_v1(p_company_id,p_request_id) THEN
  RETURN jsonb_build_object('ok',false,'code','z02_original_refused');END IF;
 RETURN gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(p_company_id,p_customer_id,p_site_id,p_request_id,m.id,p_operation_id,p_actor_user_id);
END $$;

-- NY.02: a refusal ends the switch only while no Z04 has been carried out. The
-- status is checked under the row lock that a Z04 takes, in the same transaction
-- as the write. Nothing is written when the switch has moved on.
CREATE FUNCTION public.gridex_refuse_supplier_switch_v1(p_company_id uuid,p_request_id uuid,p_patch jsonb,p_event jsonb,p_open_statuses text[],p_outbound_z03_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_switch public.supplier_switch_requests%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='supplier_switch_refusal_service_role_required'; END IF;
  IF p_patch->>'status' IS DISTINCT FROM 'failed' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='supplier_switch_refusal_status_invalid'; END IF;
  SELECT s.* INTO v_switch FROM public.supplier_switch_requests s WHERE s.id=p_request_id AND s.company_id=p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='supplier_switch_not_found_for_tenant'; END IF;
  IF v_switch.status IN ('accepted','completed') OR (p_open_statuses IS NOT NULL AND NOT v_switch.status=ANY(p_open_statuses))
    OR (p_outbound_z03_message_id IS NOT NULL AND v_switch.outbound_z03_message_id IS DISTINCT FROM p_outbound_z03_message_id) THEN
    RETURN jsonb_build_object('applied',false,'request',to_jsonb(v_switch));
  END IF;
  RETURN public.gridex_transition_supplier_switch_v1(p_company_id,p_request_id,p_patch,p_event)||jsonb_build_object('applied',true);
END $$;

REVOKE ALL ON FUNCTION gridex_business_expectations.z01_object_refusal_v1(uuid,text,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.close_rejected_z01_request_v1(uuid,text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.reconcile_before_supply_rescission_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.reconcile_on_negative_aperak_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.z01_request_refused_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.hold_z02_after_refusal_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.hold_refused_z02_job_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_hold_z02_after_refusal_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_hold_z02_after_refusal_v1(uuid,uuid,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_refuse_supplier_switch_v1(uuid,uuid,jsonb,jsonb,text[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_refuse_supplier_switch_v1(uuid,uuid,jsonb,jsonb,text[],uuid) TO service_role;
COMMIT;
