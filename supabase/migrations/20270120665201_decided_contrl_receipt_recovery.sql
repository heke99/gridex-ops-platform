-- r4456: NY.03
-- An explicit operator decision after a resend can finish an interrupted
-- rejection. Reading an ordinary committed receipt remains side-effect free.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_apply_decided_contrl_v1(
  p_company_id uuid, p_environment text, p_ack_message_id uuid, p_source_message_id uuid, p_actor_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '500ms'
AS $$
DECLARE
  src public.ediel_messages;
  ack public.ediel_messages;
  req public.outbound_requests;
  sw public.supplier_switch_requests;
  owner_req public.grid_owner_data_requests;
  cancellation public.customer_cases;
  cancellation_case_id uuid;
  notice jsonb;
  action_text text;
  switch_id uuid;
  owner_id uuid;
  failure text;
  decision jsonb;
  receipt jsonb;
  patch jsonb;
  changed boolean := false;
BEGIN
  IF current_user <> 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'ediel_contrl_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Use the same graph and source-before-ACK order as the existing receipt writer.
  PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
  IF NOT EXISTS (
    SELECT FROM public.companies c
      JOIN public.company_memberships cm ON cm.company_id=c.id AND cm.user_id=p_actor_user_id
      JOIN public.user_profiles u ON u.id=cm.user_id
    WHERE c.id=p_company_id AND c.is_active AND c.status='active' AND u.user_status='active'
      AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL
      AND public.gridex_actor_has_company_permission(u.id,c.id,'communication.write')
      AND (public.gridex_actor_has_company_permission(u.id,c.id,'communication.send')
        OR public.gridex_actor_has_company_permission(u.id,c.id,'ediel.send'))
  ) THEN
    RAISE EXCEPTION 'ediel_contrl_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  SELECT * INTO src FROM public.ediel_messages m
    WHERE m.company_id=p_company_id AND m.id=p_source_message_id AND m.environment=p_environment AND m.direction='outbound'
    FOR UPDATE NOWAIT;
  SELECT * INTO ack FROM public.ediel_messages a
    WHERE a.company_id=p_company_id AND a.id=p_ack_message_id AND a.environment=p_environment
      AND a.direction='inbound' AND a.message_family='CONTRL'
    FOR UPDATE NOWAIT;
  SELECT i.payload INTO decision FROM public.ediel_manual_review_items i
    WHERE i.company_id=p_company_id AND i.ediel_message_id=ack.id AND i.issue_type='ediel_contrl_after_resend'
      AND i.status='resolved' AND i.payload->>'originalMessageId'=src.id::text
      AND i.payload#>>'{decision,outcome}'='rejected' AND i.payload->'context'='{}'::jsonb
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_contrl_decision_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.ediel_outbox o
    WHERE o.company_id=p_company_id AND o.environment=p_environment AND o.ediel_message_id=src.id
      AND o.id::text=decision->>'outboxId' AND decision ? 'sendAttemptId'
      AND o.current_send_attempt_id::text IS NOT DISTINCT FROM decision->>'sendAttemptId'
    FOR SHARE NOWAIT;
  IF NOT FOUND OR src.acknowledged_at IS NOT NULL OR src.ack_outcome IS NOT NULL
     OR (ack.related_message_id IS NOT NULL AND ack.related_message_id<>src.id)
     OR (ack.outbound_request_id IS NOT NULL AND ack.outbound_request_id IS DISTINCT FROM src.outbound_request_id)
     OR src.aperak_status NOT IN ('pending','not_required','sent')
     OR src.utilts_err_status NOT IN ('pending','not_required','sent')
     OR (src.contrl_status NOT IN ('pending','not_required','sent')
       AND (src.contrl_status='failed' AND src.status='failed' AND ack.related_message_id=src.id) IS NOT TRUE)
  THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;

  patch := jsonb_build_object('inboundAckMessageId',ack.id,'inboundAckFamily','CONTRL','inboundAckOutcome','negative');
  IF src.outbound_request_id IS NOT NULL THEN
    SELECT * INTO req FROM public.outbound_requests r
      WHERE r.company_id=p_company_id AND r.id=src.outbound_request_id
        AND (r.customer_id,r.site_id,r.metering_point_id) IS NOT DISTINCT FROM (src.customer_id,src.site_id,src.metering_point_id)
      FOR UPDATE NOWAIT;
    IF NOT FOUND OR req.acknowledged_at IS NOT NULL OR
       (req.status IN ('queued','prepared','sent')
        OR (req.status='waiting_attention' AND req.failure_reason='Ediel-kvittens saknas')
        OR (req.status='failed' AND req.response_payload @> patch)) IS NOT TRUE
       OR (req.source_type IN ('supplier_switch_request','grid_owner_data_request') AND EXISTS (
         SELECT FROM public.outbound_requests newer
         WHERE newer.company_id=p_company_id AND newer.source_type=req.source_type AND newer.source_id=req.source_id
           AND newer.request_type=req.request_type AND newer.id<>req.id
           AND (newer.created_at>req.created_at OR newer.sent_at>req.sent_at)
       ))
       OR src.id IS DISTINCT FROM (
         SELECT m.id FROM public.ediel_messages m
         WHERE m.company_id=p_company_id AND m.outbound_request_id=req.id AND m.direction='outbound'
           AND m.message_family NOT IN ('CONTRL','APERAK','UTILTS_ERR')
         ORDER BY m.message_sent_at DESC NULLS LAST,m.id DESC LIMIT 1
       )
    THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;
  END IF;

  -- Both the first write and any retry go through the authoritative source
  -- verifier. A diagnostic, a partial receipt or another original cannot qualify.
  receipt := public.gridex_apply_inbound_ack_source_v1(p_company_id,p_environment,ack.id,src.id,p_actor_user_id);
  IF (receipt @> jsonb_build_object('version',1,'outcome','negative','scope','interchange','wholeSourceRejected',true,
        'sourceAccepted',false,'sourceMessage',jsonb_build_object('id',src.id,'company_id',p_company_id,
          'environment',p_environment,'direction','outbound','contrl_status','failed','status','failed',
          'outbound_request_id',src.outbound_request_id))
      AND jsonb_typeof(receipt->'idempotent')='boolean'
      AND (receipt->'idempotent'='false' OR (src.contrl_status='failed' AND src.status='failed' AND ack.related_message_id=src.id))) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;

  IF req.id IS NOT NULL AND req.status<>'failed' THEN
    req := jsonb_populate_record(NULL::public.outbound_requests, public.gridex_apply_ediel_outbound_provider_status_v1(
      req.id,p_company_id,p_actor_user_id,'failed',ack.external_reference,receipt->>'failureReason',patch,NULL,NULL,NULL));
    IF (req.company_id=p_company_id AND req.id=src.outbound_request_id AND req.status='failed' AND req.response_payload @> patch) IS NOT TRUE
    THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;
    changed := true;
  END IF;
  -- Keep the switch and grid-owner transitions inside this transaction as
  -- well. A retry must never move a confirmed or closed request backwards.
  switch_id := coalesce(src.switch_request_id,CASE WHEN req.source_type='supplier_switch_request' THEN req.source_id END);
  owner_id := coalesce(src.grid_owner_data_request_id,CASE WHEN req.source_type='grid_owner_data_request' THEN req.source_id END);
  failure := coalesce(receipt->>'failureReason','CONTRL negativ kvittens.');
  IF (req.source_type='supplier_switch_request' AND req.source_id IS DISTINCT FROM switch_id)
    OR (req.source_type='grid_owner_data_request' AND req.source_id IS DISTINCT FROM owner_id)
    OR (ack.switch_request_id IS NOT NULL AND ack.switch_request_id IS DISTINCT FROM switch_id)
    OR (ack.grid_owner_data_request_id IS NOT NULL AND ack.grid_owner_data_request_id IS DISTINCT FROM owner_id)
  THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;
  IF switch_id IS NOT NULL THEN
    SELECT * INTO sw FROM public.supplier_switch_requests s
      WHERE s.company_id=p_company_id AND s.id=switch_id AND s.customer_id=src.customer_id
        AND s.site_id=src.site_id AND s.metering_point_id=src.metering_point_id
      FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;
    IF sw.confirmed_start_date IS NULL AND sw.inbound_z04_message_id IS NULL
      AND (sw.outbound_z03_message_id IS NULL OR sw.outbound_z03_message_id=src.id)
      AND (sw.status IN ('draft','prepared','queued','submitted','manual_followup_required')
        OR (sw.status='rejected' AND sw.failure_reason='CONTRL avvisade Ediel-meddelandet.'))
      AND NOT EXISTS (SELECT FROM public.supplier_switch_events e WHERE e.company_id=p_company_id
        AND e.switch_request_id=sw.id AND e.event_type='ediel_ack_received' AND e.payload->>'ackEdielMessageId'=ack.id::text)
    THEN
      PERFORM public.gridex_transition_supplier_switch_v1(p_company_id,sw.id,
        jsonb_build_object('status','failed','failed_at',clock_timestamp(),'updated_by',p_actor_user_id,
          'failure_reason',failure,'external_reference',coalesce(ack.external_reference,sw.external_reference)),
        jsonb_build_object('event_type','ediel_ack_received','event_status','failed','created_by',p_actor_user_id,
          'message','Nekande CONTRL mottagen. Leverantörsbytet har misslyckats.',
          'payload',jsonb_build_object('sourceEdielMessageId',src.id,'ackEdielMessageId',ack.id,
            'outboundRequestId',req.id,'outcome','negative')));
    END IF;
  END IF;
  IF owner_id IS NOT NULL THEN
    SELECT * INTO owner_req FROM public.grid_owner_data_requests g
      WHERE g.company_id=p_company_id AND g.id=owner_id AND g.customer_id=src.customer_id
        AND (g.site_id IS NULL OR g.site_id=src.site_id) AND (g.metering_point_id IS NULL OR g.metering_point_id=src.metering_point_id)
      FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514'; END IF;
    IF owner_req.status IN ('pending','sent') AND owner_req.received_at IS NULL
      AND NOT (owner_req.response_payload ? 'inboundAckMessageId') THEN
      PERFORM public.gridex_apply_grid_owner_provider_status_v1(owner_id,p_company_id,p_actor_user_id,ack.id,'ediel_ack_negative',failure,patch);
    END IF;
  END IF;
  -- A Z03C can already be bound to a withdrawal case. Its own original
  -- is the first Z03, not the cancellation. Record the rejection only once.
  IF src.message_code='Z03' AND src.original_message_id=sw.outbound_z03_message_id::text THEN
    SELECT * INTO cancellation FROM public.customer_cases c
      WHERE c.company_id=p_company_id AND c.customer_id=src.customer_id
        AND c.cancellation_ediel_message_id=src.id AND c.supplier_switch_request_id=sw.id
        AND (c.site_id IS NULL OR c.site_id=src.site_id) AND (c.metering_point_id IS NULL OR c.metering_point_id=src.metering_point_id)
        AND c.cancellation_required AND c.status NOT IN ('closed','cancelled','resolved')
        AND c.closed_at IS NULL AND c.resolved_at IS NULL
      FOR UPDATE NOWAIT;
    IF cancellation.cancellation_status IN ('draft_created','sent') THEN
      notice := jsonb_build_object('ackMessageId',ack.id,'ackFamily','CONTRL','outcome','negative',
        'finalAckReached',receipt->'finalAckReached','processedAt',clock_timestamp(),'manualContrl',true);
      action_text := 'Annulleringen fick negativ kvittens. Kontrollera feltext, kontakta nätägare och håll fakturering blockerad.';
      UPDATE public.customer_cases c SET status='manual_follow_up',cancellation_status='rejected',billing_blocked=true,
        billing_manual_review=true,next_action=action_text,metadata=c.metadata||jsonb_build_object('cancellationAck',notice),
        updated_by=p_actor_user_id,updated_at=clock_timestamp()
      WHERE c.company_id=p_company_id AND c.id=cancellation.id;
      INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
      VALUES (p_company_id,cancellation.id,cancellation.customer_id,'cancellation_ack_rejected','error',action_text,notice,p_actor_user_id);
      INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
      VALUES (p_company_id,p_actor_user_id,'customer_case',cancellation.id::text,'cancellation_ack_rejected',
        jsonb_build_object('customerCaseId',cancellation.id,'cancellationEdielMessageId',src.id,'ackMessageId',ack.id,
          'outcome','negative','finalAckReached',receipt->'finalAckReached'),jsonb_build_object('customer_id',cancellation.customer_id));
      cancellation_case_id := cancellation.id;
    ELSIF cancellation.cancellation_status='rejected' AND cancellation.status='manual_follow_up'
      AND cancellation.metadata->'cancellationAck' @> jsonb_build_object('ackMessageId',ack.id,'manualContrl',true) THEN
      cancellation_case_id := cancellation.id;
    END IF;
  END IF;
  RETURN receipt || jsonb_build_object('outboundRequest',CASE WHEN req.id IS NOT NULL THEN to_jsonb(req) END,
    'requestRecovered',changed,'cancellationCaseId',cancellation_case_id);
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'ediel_contrl_decision_failed' USING ERRCODE = '23514';
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_apply_decided_contrl_v1(uuid,text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_apply_decided_contrl_v1(uuid,text,uuid,uuid,uuid) TO service_role;
COMMIT;
