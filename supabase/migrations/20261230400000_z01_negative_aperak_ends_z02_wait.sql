-- R44.5.6 F02, PV.02, PV.03, NY.02: the wait for Z02 also ends when the grid
-- company answers the Z01 with a negative APERAK. The watch becomes rejected and
-- the customer request goes to correction. No new Z01 is ever sent from here.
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
  -- The watch proves that the Z01 was sent, so a request whose own projection
  -- lagged behind (ready_to_send, z01_prepared) waits for the same answer.
  AND (r.status IN ('ready_to_send','z01_prepared','sent_to_grid_owner','sent','waiting_response','waiting_for_contrl','waiting_for_aperak','waiting_for_z02')
   OR (r.status='manual_review_required' AND r.blocker_code='response_overdue')) ORDER BY r.id FOR UPDATE LOOP
  UPDATE public.customer_info_requests SET status='negative_aperak',blocker_code='negative_aperak',blocker_reason=reason,
   blocker_details=jsonb_build_object('blocker_code','negative_aperak','blocker_reason',reason,'next_required_action',next_step,'ackMessageId',p_ack,'errors',errors,'automaticResendAllowed',false),
   next_required_action=next_step,updated_by=actor,updated_at=now() WHERE id=request.id AND company_id=p_company;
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

REVOKE ALL ON FUNCTION gridex_business_expectations.z01_object_refusal_v1(uuid,text,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.close_rejected_z01_request_v1(uuid,text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.reconcile_before_supply_rescission_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_business_expectations.reconcile_on_negative_aperak_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
