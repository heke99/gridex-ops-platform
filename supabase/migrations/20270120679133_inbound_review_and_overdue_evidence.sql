-- Tenant-scoped inbound review and overdue reply evidence.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Serialize retries for unresolved mail without an Ediel identity. Keep the
-- existing message/issue uniqueness rule for canonical Ediel messages.
CREATE OR REPLACE FUNCTION public.gridex_inbound_review_before_insert_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  source_id text := nullif(NEW.payload->>'sourceId','');
  mail_id text := nullif(NEW.payload->>'inboundEmailMessageId','');
BEGIN
  IF NEW.company_id IS NULL OR (mail_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.inbound_email_messages m WHERE m.company_id = NEW.company_id AND m.id = mail_id::uuid
  )) OR (NEW.ediel_message_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.ediel_messages e WHERE e.company_id = NEW.company_id AND e.id = NEW.ediel_message_id
      AND (mail_id IS NULL OR e.inbound_email_message_id = mail_id::uuid
        -- A held duplicate references the original, not the new envelope.
        OR NEW.issue_type = 'inbound_duplicate_response_held'
        -- Exact ACK replays may also arrive in another envelope. Both the
        -- company and the original EDIFACT must still match.
        OR (e.direction = 'inbound' AND e.message_family IN ('CONTRL','APERAK')
          AND nullif(e.raw_payload,'') IS NOT NULL AND EXISTS (
            SELECT FROM public.inbound_email_messages m
            WHERE m.company_id = e.company_id AND m.id = mail_id::uuid AND m.environment = e.environment
              AND (m.raw_edifact_payload = e.raw_payload OR EXISTS (
                SELECT FROM public.inbound_ediel_parse_results p
                WHERE p.company_id = m.company_id AND p.inbound_email_message_id = m.id
                  AND p.message_family = e.message_family AND p.message_code = e.message_code AND p.raw_payload = e.raw_payload
              ))
          )))
  )) THEN
    RAISE EXCEPTION 'inbound_review_source_scope_required' USING ERRCODE = '23514';
  END IF;
  IF source_id IS NULL OR NEW.ediel_message_id IS NOT NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(NEW.company_id, NEW.issue_type, source_id)::text, 0));
  IF EXISTS (
    SELECT FROM public.ediel_manual_review_items i WHERE i.company_id = NEW.company_id
      AND i.issue_type = NEW.issue_type AND i.status IN ('open','in_review')
      AND i.ediel_message_id IS NULL AND i.payload->>'sourceId' = source_id
  ) THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_inbound_review_before_insert_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gridex_inbound_review_before_insert BEFORE INSERT ON public.ediel_manual_review_items
-- Canonical reviews must be checked before ON CONFLICT, including legacy
-- writers whose payload does not carry an inbound_mail_task marker.
FOR EACH ROW WHEN (NEW.payload->>'createdBy' = 'inbound_mail_task'
  OR (NEW.company_id IS NOT NULL AND NEW.ediel_message_id IS NOT NULL))
EXECUTE FUNCTION public.gridex_inbound_review_before_insert_v1();

-- Check under an identity lock so two mail workers cannot both read an empty queue.
CREATE OR REPLACE FUNCTION public.gridex_inbound_task_before_insert_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  source_id text := nullif(NEW.metadata->>'sourceId','');
BEGIN
  IF NEW.company_id IS NULL OR NEW.customer_id IS NULL OR source_id IS NULL THEN
    RAISE EXCEPTION 'inbound_task_scope_required' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array(NEW.company_id, NEW.customer_id, NEW.task_type, source_id)::text, 0));
  IF EXISTS (
    SELECT FROM public.customer_operation_tasks t
    WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id
      AND t.task_type = NEW.task_type AND t.status IN ('open','in_progress','blocked','action_required')
      AND t.metadata->>'sourceId' = source_id
  ) THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_inbound_task_before_insert_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gridex_inbound_task_before_insert BEFORE INSERT ON public.customer_operation_tasks
FOR EACH ROW WHEN (NEW.metadata @> '{"inboundTask":true}')
EXECUTE FUNCTION public.gridex_inbound_task_before_insert_v1();

-- The existing ACK monitor holds the request lock. A task in progress is still open.
CREATE OR REPLACE FUNCTION public.gridex_record_inbound_overdue_task_v1(p_company_id uuid, p_request_id uuid, p_monitor text, p_checked_at timestamp with time zone, p_deadline_minutes integer) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  request public.outbound_requests%ROWTYPE;
  existing_task boolean;
BEGIN
  IF p_monitor IN ('z04_overdue','z14_overdue') THEN
    RAISE EXCEPTION 'inbound_overdue_monitor_retired' USING ERRCODE = '22023';
  END IF;
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_checked_at IS NULL
     OR p_deadline_minutes IS NULL OR p_deadline_minutes < 0
     OR p_monitor IS DISTINCT FROM 'ack_overdue' THEN
    RAISE EXCEPTION 'inbound_overdue_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO request FROM public.outbound_requests r
    WHERE r.company_id = p_company_id AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF request.status NOT IN ('sent','prepared','queued') OR request.acknowledged_at IS NOT NULL
     OR request.sent_at IS NULL OR request.sent_at >= p_checked_at - make_interval(mins => p_deadline_minutes) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (SELECT FROM public.customer_operation_tasks t
    WHERE t.company_id = request.company_id AND t.task_type = 'ediel_ack_overdue'
      AND t.customer_id = request.customer_id AND t.status IN ('open','in_progress','blocked','action_required')
      AND t.metadata @> jsonb_build_object('sourceId',request.id)
  ) INTO existing_task;

  UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = 'Ediel-kvittens saknas'
    WHERE r.company_id = request.company_id AND r.id = request.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound_overdue_request_update_rejected';
  END IF;
  IF existing_task THEN RETURN true; END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_ack_overdue','open','high','Ediel-kvittens saknas',
    format('Utskick %s har varit skickat längre än %s minuter utan säker inbound-kvittens.',request.id,p_deadline_minutes),
    jsonb_build_object('monitor',p_monitor,'checkedAt',p_checked_at,'sourceId',request.id,
      'createdBy','batch_7a_overdue_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'customer_id',request.customer_id,'site_id',request.site_id,
        'metering_point_id',request.metering_point_id,'grid_owner_id',request.grid_owner_id,'request_type',request.request_type,
        'message_family',request.message_family,'message_code',request.message_code,'sent_at',request.sent_at,
        'status',request.status,'external_reference',request.external_reference))
  );
  IF NOT FOUND THEN RAISE EXCEPTION 'inbound_overdue_task_insert_rejected'; END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_record_inbound_overdue_task_v1(uuid,uuid,text,timestamptz,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_inbound_overdue_task_v1(uuid,uuid,text,timestamptz,integer) TO service_role;

-- A matching response resolves the waiting task only. This trigger never
-- changes the request, resends a message or dismisses a rejection/conflict.
CREATE OR REPLACE FUNCTION public.gridex_inbound_reply_tasks_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  req public.outbound_requests%ROWTYPE;
  original public.ediel_messages%ROWTYPE;
  reply public.ediel_messages%ROWTYPE;
  original_id uuid;
  reply_id uuid;
  principal uuid;
  previous_mail_id text;
  receipt_environment text;
  receipt_family text;
  monitor text;
  native boolean := TG_TABLE_SCHEMA <> 'public';
  reopen boolean := false;
  evidence jsonb;
  moment timestamptz := clock_timestamp();
BEGIN
  IF TG_TABLE_NAME = 'applied_receipts' THEN
    -- Only a committed final positive ACK qualifies. A positive CONTRL
    -- preceding a required APERAK does not settle that application deadline.
    IF NOT (NEW.result @> '{"sourceAccepted":true,"finalAckReached":true}') THEN RETURN NEW; END IF;
    SELECT c.company_id,c.source_message_id,c.ack_message_id,c.environment,c.ack_family
    INTO principal,original_id,reply_id,receipt_environment,receipt_family
    FROM gridex_ack_authority.source_correlations c
    WHERE c.ack_message_id = NEW.ack_message_id AND c.ack_family IN ('CONTRL','APERAK')
      AND c.ack_outcome = 'positive' AND c.source_message_id::text = NEW.result#>>'{sourceMessage,id}';
    IF NOT FOUND THEN RETURN NEW; END IF;
    monitor := 'ack_overdue';
  ELSIF TG_TABLE_NAME = 'normal_switch_confirmations' THEN
    principal := NEW.company_id;
    original_id := NEW.original_message_id;
    reply_id := NEW.source_message_id;
    monitor := 'z04_overdue';
  ELSIF TG_TABLE_NAME = 'ediel_messages' THEN
    principal := NEW.company_id;
    original_id := NEW.id;
    reply_id := NEW.related_message_id;
    monitor := 'ack_overdue';
    reopen := OLD.ack_outcome = 'positive' AND NEW.ack_outcome IS DISTINCT FROM 'positive';
    IF reopen THEN
      reply_id := OLD.related_message_id;
    ELSIF NEW.ack_outcome IS DISTINCT FROM 'positive' OR NEW.acknowledged_at IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    req := NEW;
    principal := req.company_id;
    previous_mail_id := OLD.response_payload->>'inboundEmailMessageId';
    monitor := 'z04_overdue';
    reopen := OLD.status = 'confirmed' AND req.status IN ('syntax_accepted','application_accepted','acknowledged','waiting_attention')
      AND req.response_payload->>'inboundCode' IS NULL;
    IF NOT reopen AND (req.status <> 'confirmed' OR NOT (req.response_payload @> jsonb_build_object(
        'inboundFamily','PRODAT','inboundCode','Z04','outboundMatch',
        jsonb_build_object('status','matched','entityType','outbound_request','entityId',req.id)))) THEN RETURN NEW; END IF;
  END IF;

  IF original_id IS NOT NULL THEN
    SELECT * INTO original FROM public.ediel_messages o
    WHERE o.company_id = principal AND o.id = original_id AND o.direction = 'outbound';
    SELECT * INTO req FROM public.outbound_requests r
    WHERE r.company_id = principal AND r.id = original.outbound_request_id AND r.customer_id = original.customer_id;
  END IF;
  IF req.id IS NULL OR NOT EXISTS (
    SELECT FROM public.customer_operation_tasks t WHERE t.company_id = principal AND t.customer_id = req.customer_id
      AND t.metadata->>'sourceId' = req.id::text AND t.metadata->>'monitor' = monitor
      AND t.task_type IN ('ediel_ack_overdue','ediel_z04_overdue','ediel_z04l_anchor_missing')
  ) THEN RETURN NEW; END IF;

  IF reopen THEN
    UPDATE public.customer_operation_tasks t
    SET status = 'open', resolved_at = NULL, updated_at = moment,
        metadata = (t.metadata - 'autoResolution') || jsonb_build_object(
          'previousResolution',t.metadata->'autoResolution','reopenedAt',moment,'reopenedBy','inbound_reply_withdrawn')
    WHERE t.company_id = principal AND t.customer_id = req.customer_id AND t.status = 'done'
      AND t.metadata->>'sourceId' = req.id::text AND t.metadata->>'monitor' = monitor
      AND t.metadata#>>'{autoResolution,rule}' = 'inbound_reply_v1'
      AND t.metadata#>>'{autoResolution,requestId}' = req.id::text
      AND ((monitor = 'ack_overdue' AND t.task_type = 'ediel_ack_overdue'
          AND t.metadata#>>'{autoResolution,outboundId}' = original_id::text
          AND t.metadata#>>'{autoResolution,replyId}' = reply_id::text)
        OR (monitor = 'z04_overdue' AND t.task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing')
          AND t.metadata#>>'{autoResolution,mailId}' = previous_mail_id));
    RETURN NEW;
  END IF;

  -- Resolve the latest physical send, never a request in a different environment
  -- or a reply to an earlier attempt. Request ids alone have no environment.
  SELECT * INTO original FROM public.ediel_messages o
  WHERE o.company_id = principal AND o.outbound_request_id = req.id AND o.direction = 'outbound'
    AND o.message_family NOT IN ('CONTRL','APERAK','UTILTS_ERR')
  ORDER BY o.message_sent_at DESC NULLS LAST, o.id DESC LIMIT 1;
  IF NOT FOUND OR original.message_sent_at IS NULL OR original.customer_id IS DISTINCT FROM req.customer_id
    OR original.status NOT IN ('sent','acknowledged')
    OR (original_id IS NOT NULL AND original.id <> original_id)
    OR EXISTS (SELECT FROM public.ediel_messages o WHERE o.company_id = principal AND o.direction = 'outbound'
      AND o.outbound_request_id = req.id AND o.message_family NOT IN ('CONTRL','APERAK','UTILTS_ERR')
      AND (o.environment <> original.environment OR (o.id <> original.id AND o.message_sent_at = original.message_sent_at)))
  THEN RETURN NEW; END IF;

  IF reply_id IS NULL AND monitor = 'z04_overdue' THEN
    -- More than one Z04 on the same retained mail is ambiguous.
    SELECT (array_agg(i.id))[1] INTO reply_id FROM public.ediel_messages i
    WHERE i.company_id = principal AND i.direction = 'inbound' AND i.outbound_request_id = req.id
      AND i.message_family = 'PRODAT' AND i.message_code = 'Z04'
      AND i.inbound_email_message_id::text = req.response_payload->>'inboundEmailMessageId'
    HAVING count(*) = 1;
  END IF;
  SELECT * INTO reply FROM public.ediel_messages i
  WHERE i.company_id = principal AND i.id = reply_id AND i.direction = 'inbound'
    AND i.environment = original.environment AND i.message_received_at >= original.message_sent_at
    AND (receipt_environment IS NULL OR (i.environment = receipt_environment AND i.message_family = receipt_family))
    AND (i.related_message_id IS NULL OR i.related_message_id = original.id)
    AND (i.outbound_request_id = req.id OR (native AND i.outbound_request_id IS NULL))
    AND (i.customer_id = req.customer_id OR (native AND i.customer_id IS NULL))
    AND (native OR (i.business_match_status = 'matched' AND i.status IN ('received','parsed','validated','acknowledged')
      AND nullif(i.sender_ediel_id,'') = original.receiver_ediel_id AND nullif(i.receiver_ediel_id,'') = original.sender_ediel_id
      AND i.sender_sub_address IS NOT DISTINCT FROM original.receiver_sub_address
      AND i.receiver_sub_address IS NOT DISTINCT FROM original.sender_sub_address));
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF monitor = 'ack_overdue' THEN
    IF reply.message_family NOT IN ('CONTRL','APERAK') OR original.ack_outcome = 'negative'
      OR req.status IN ('syntax_rejected','application_rejected','cancelled','failed')
      OR reply.ack_outcome = 'negative'
      OR (reply.message_family = 'CONTRL' AND original.requires_aperak)
      OR (NOT native AND NOT coalesce(
        reply.ack_outcome = 'positive'
        AND reply.validation_report @> jsonb_build_object('canonicalAck',jsonb_build_object('family',reply.message_family,'outcome','positive'))
        AND ((reply.message_family = 'CONTRL' AND original.contrl_status = 'accepted'
            AND nullif(original.interchange_reference,'') IS NOT NULL
            AND reply.parsed_payload#>'{references,UCI}' = jsonb_build_array(original.interchange_reference))
          OR (reply.message_family = 'APERAK' AND original.aperak_status = 'accepted'
            AND nullif(coalesce(original.bgm_reference,original.external_reference),'') IS NOT NULL
            AND reply.parsed_payload#>'{references,ACW}' = jsonb_build_array(coalesce(original.bgm_reference,original.external_reference)))),false))
    THEN RETURN NEW; END IF;
  ELSE
    IF req.request_type <> 'supplier_switch' OR req.message_code IS DISTINCT FROM 'Z03'
      OR req.status IN ('syntax_rejected','application_rejected','cancelled','failed')
      OR original.message_family <> 'PRODAT' OR original.message_code <> 'Z03'
      OR reply.message_family <> 'PRODAT' OR reply.message_code <> 'Z04' THEN RETURN NEW; END IF;
    IF native THEN
      IF req.source_type IS DISTINCT FROM 'supplier_switch_request' OR req.source_id IS DISTINCT FROM NEW.switch_id
      THEN RETURN NEW; END IF;
    ELSIF nullif(req.external_reference,'') IS NULL OR original.external_reference IS DISTINCT FROM req.external_reference
      OR reply.parsed_payload#>'{references,ACW}' IS DISTINCT FROM jsonb_build_array(req.external_reference)
    THEN RETURN NEW; END IF;
  END IF;
  evidence := jsonb_build_object('rule','inbound_reply_v1','replyId',reply.id,'outboundId',original.id,
    'requestId',req.id,'mailId',reply.inbound_email_message_id,'family',reply.message_family,
    'code',reply.message_code,'receivedAt',reply.message_received_at,'closedAt',moment);
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = moment, updated_at = moment,
    metadata = t.metadata || jsonb_build_object('autoResolution',evidence)
  WHERE t.company_id = principal AND t.customer_id = req.customer_id
    AND t.status IN ('open','in_progress','blocked','action_required')
    AND t.metadata->>'sourceId' = req.id::text AND t.metadata->>'monitor' = monitor
    AND t.metadata#>>'{outboundRequest,id}' = req.id::text
    AND (t.metadata#>>'{outboundRequest,external_reference}' IS NULL
      OR t.metadata#>>'{outboundRequest,external_reference}' = req.external_reference)
    AND t.metadata#>>'{outboundRequest,company_id}' = principal::text
    AND coalesce(t.metadata#>>'{outboundRequest,customer_id}',req.customer_id::text) = req.customer_id::text
    AND ((monitor = 'ack_overdue' AND t.task_type = 'ediel_ack_overdue' AND t.metadata->>'createdBy' = 'batch_7a_overdue_monitor')
      OR (monitor = 'z04_overdue' AND t.task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing')
        AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor'));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_inbound_reply_tasks_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gridex_late_ack_receipt AFTER INSERT ON gridex_ack_authority.applied_receipts
FOR EACH ROW EXECUTE FUNCTION public.gridex_inbound_reply_tasks_v1();
CREATE TRIGGER gridex_late_switch_confirmation AFTER INSERT ON gridex_received_sources.normal_switch_confirmations
FOR EACH ROW EXECUTE FUNCTION public.gridex_inbound_reply_tasks_v1();
CREATE TRIGGER gridex_late_mail_ack AFTER UPDATE OF related_message_id, ack_outcome, acknowledged_at ON public.ediel_messages
FOR EACH ROW WHEN (NEW.direction = 'outbound' AND NEW.outbound_request_id IS NOT NULL
  AND (OLD.ack_outcome = 'positive' OR NEW.ack_outcome = 'positive'))
EXECUTE FUNCTION public.gridex_inbound_reply_tasks_v1();
CREATE TRIGGER gridex_late_mail_z04 AFTER UPDATE OF status, response_payload ON public.outbound_requests
FOR EACH ROW WHEN (NEW.message_code = 'Z03' AND (OLD.status = 'confirmed' OR NEW.status = 'confirmed'))
EXECUTE FUNCTION public.gridex_inbound_reply_tasks_v1();

COMMIT;
