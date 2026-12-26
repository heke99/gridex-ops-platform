-- r4456: NY.03
-- Efter omsändning ligger kvittenslarmet kvar på begäran. Endast ett sparat beslut om
-- avvisning för den sändningen får passera larmet. Vanlig omläsning har samma villkor som förut.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target regprocedure := 'public.gridex_apply_negative_ack_to_latest_send_v1(uuid,uuid,uuid,text,text[],jsonb,text,timestamptz)'::regprocedure;
  body text;
  definition text;
  metadata jsonb;
  wanted text;
  guard text := $old$  IF p_allowed_statuses IS NOT NULL AND NOT (v_status = ANY (p_allowed_statuses)) THEN$old$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT body, definition, metadata
    FROM pg_catalog.pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> 'e6c397d888016c8f15ac095daddf1d2ee7849b45ceaaa521dda70180782f0164'
     OR cardinality(string_to_array(body, guard)) <> 2 THEN
    RAISE EXCEPTION 'decided_contrl_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
  wanted := replace(body, '  v_latest uuid;', $new$  v_latest uuid;
  v_manual boolean := p_response_payload ? 'decidedContrlId';
  v_contrl record;
  v_case_id uuid;
  v_actor uuid;
  v_notice jsonb;
  v_action text;
  v_reject_source boolean := false;$new$);
  -- När målet är filen själv är målets id och filens id samma. Även då krävs alla tre id,
  -- och beslutets sparade mål måste vara exakt den filen.
  wanted := replace(wanted, '  SELECT r.status INTO v_status', $new$  IF v_manual AND p_outbound_request_id = p_outbound_message_id THEN
    v_latest := p_outbound_message_id;
  ELSE
  IF v_manual THEN
    BEGIN
      PERFORM FROM public.outbound_requests r WHERE r.company_id = p_company_id AND r.id = p_outbound_request_id FOR UPDATE NOWAIT;
      IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
    EXCEPTION WHEN lock_not_available THEN RETURN 'status_mismatch';
    END;
  END IF;
  SELECT r.status INTO v_status$new$);
  wanted := replace(wanted, guard, $new$  END IF;

  IF v_manual THEN
    -- När målet är en begäran är den redan låst. Lås även filen fram till avvisningen.
    BEGIN
    SELECT a.message_received_at, r.source_type, r.source_id, r.request_type, r.created_at, r.sent_at,
           m.customer_id, m.site_id, m.metering_point_id, m.switch_request_id, m.grid_owner_data_request_id,
           m.message_code, m.original_message_id, m.outbound_request_id, a.id AS ack_id, i.payload #>> '{decision,decidedBy}' AS decided_by,
           i.payload #> '{context,outboundMatch,candidates}' AS candidates,
           m.contrl_status = 'rejected' AND m.ack_outcome = 'negative' AND m.related_message_id = a.id AS applied
      INTO v_contrl
      FROM public.ediel_messages m
      LEFT JOIN public.outbound_requests r ON v_status IS NOT NULL AND r.company_id = m.company_id AND r.id = m.outbound_request_id
      JOIN public.ediel_messages a ON a.company_id = m.company_id AND a.environment = m.environment
      JOIN public.ediel_manual_review_items i ON i.company_id = m.company_id AND i.ediel_message_id = a.id
      JOIN public.ediel_outbox o ON o.company_id = m.company_id AND o.ediel_message_id = m.id
      CROSS JOIN LATERAL (SELECT gridex_ack_authority.wire_v1(a.raw_payload) AS wire OFFSET 0) answer
     WHERE m.company_id = p_company_id AND m.id = v_latest AND m.direction = 'outbound'
       AND p_status = 'syntax_rejected' AND a.message_received_at IS NOT NULL
       AND i.payload #>> '{context,outboundMatch,entityId}' = p_outbound_request_id::text
       AND ((v_status IS NULL AND i.payload #>> '{context,outboundMatch,entityType}' = 'ediel_message' AND a.related_message_id = m.id)
         OR (i.payload #>> '{context,outboundMatch,entityType}' = 'outbound_request'
           AND r.id = p_outbound_request_id AND a.outbound_request_id = r.id AND r.acknowledged_at IS NULL
           AND (r.customer_id, r.site_id, r.metering_point_id) IS NOT DISTINCT FROM (m.customer_id, m.site_id, m.metering_point_id)
           AND ((r.status = 'waiting_attention' AND r.failure_reason = 'Ediel-kvittens saknas')
             OR r.status IN ('queued','prepared','sent')
             OR (r.status = 'syntax_rejected' AND (r.response_payload->>'rawPayload' = a.raw_payload
                  OR r.response_payload->>'inboundEdielMessageId' = a.id::text)))))
       AND a.id = (p_response_payload->>'decidedContrlId')::uuid AND a.direction = 'inbound' AND a.message_family = 'CONTRL'
       AND answer.wire->>'family' = 'CONTRL' AND answer.wire->>'uciAction' = '4' AND answer.wire->>'environment' = a.environment
       AND i.issue_type = 'ediel_contrl_after_resend' AND i.status = 'resolved' AND i.payload #>> '{decision,outcome}' = 'rejected'
       AND i.payload->>'originalMessageId' = m.id::text AND i.payload->>'outboxId' = o.id::text
       AND i.payload->>'sendAttemptId' IS NOT DISTINCT FROM o.current_send_attempt_id::text
       AND m.acknowledged_at IS NULL AND (m.ack_outcome IS NULL OR (m.ack_outcome = 'negative' AND m.related_message_id = a.id))
       AND (m.contrl_status IS NULL OR m.contrl_status IN ('pending','not_required','sent')
         OR (m.contrl_status = 'rejected' AND m.related_message_id = a.id))
       AND (m.aperak_status IS NULL OR m.aperak_status IN ('pending','not_required','sent'))
       AND (m.utilts_err_status IS NULL OR m.utilts_err_status IN ('pending','not_required','sent'))
       -- UCI kan dela sina 14 tecken med en annan fil. Parterna och eventuell UCM måste
       -- peka ut ett enda sänt original. Som i counterparty_answered_v1 får UNB sakna app.
       AND ARRAY(
         SELECT s.id FROM (
           SELECT f.id, f.raw_payload, f.immutable_payload_hash FROM public.ediel_messages f
            WHERE f.company_id = m.company_id AND f.environment = m.environment AND f.direction = 'outbound'
              AND f.immutable_rendered_at IS NOT NULL AND date_trunc('second',f.message_sent_at) <= a.message_received_at
              -- Sålla bara vid en entydig början på UNB enligt ediel_messages_inbound_contrl_lookup_idx.
              -- Vid avvikande UNA, skyddstecken, radbrytning eller långt huvud avgör hela tolken.
              AND coalesce(substring(left(f.raw_payload,512) FROM
                '^(?:UNA:[+][.,][?] '')?UNB[+](?:[^+?''\r\n]*[+]){4}([^+?:''\r\n]{1,14})[^+?:''\r\n]*[+]'), answer.wire->>'uciRef') = answer.wire->>'uciRef'
           OFFSET 0
         ) s
         CROSS JOIN LATERAL (SELECT gridex_ack_authority.wire_v1(s.raw_payload) AS wire OFFSET 0) original
         WHERE s.immutable_payload_hash = encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex')
           AND gridex_ack_authority.source_match_v1(CASE WHEN nullif(answer.wire->>'app','') IS NULL
             THEN answer.wire || jsonb_build_object('app',original.wire->'app') ELSE answer.wire END, original.wire)
         LIMIT 2
       ) = ARRAY[m.id]
     FOR UPDATE OF m NOWAIT FOR SHARE OF a, i, o NOWAIT;
    IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
    -- Samma beslut får slutföras igen men får inte återställa ett senare affärsbeslut.
    IF v_contrl.applied AND (v_status IS NULL OR v_status = 'syntax_rejected') THEN RETURN 'applied'; END IF;
    p_failed_at := v_contrl.message_received_at;

    -- Z03C är kopplad till kundärendet genom filen, även vid direktträff.
    -- Avvisningen gäller annulleringen. Själva bytet behåller sitt utfall.
    IF v_contrl.message_code = 'Z03' AND v_contrl.original_message_id IS NOT NULL AND v_contrl.switch_request_id IS NOT NULL THEN
      BEGIN
        SELECT c.id INTO STRICT v_case_id
          FROM public.customer_cases c JOIN public.supplier_switch_requests s
            ON s.company_id = c.company_id AND s.id = c.supplier_switch_request_id AND s.customer_id = c.customer_id
         WHERE c.company_id = p_company_id AND c.customer_id = v_contrl.customer_id
           AND c.cancellation_ediel_message_id = v_latest AND s.id = v_contrl.switch_request_id
           AND s.outbound_z03_message_id::text = v_contrl.original_message_id
           AND s.site_id = v_contrl.site_id AND s.metering_point_id = v_contrl.metering_point_id
           AND s.status NOT IN ('cancelled_before_start','completed','rejected','failed')
           AND (c.site_id IS NULL OR c.site_id = s.site_id) AND (c.metering_point_id IS NULL OR c.metering_point_id = s.metering_point_id)
           AND c.cancellation_required AND c.cancellation_status IN ('draft_created','sent')
           AND c.status NOT IN ('resolved','closed','cancelled') AND c.resolved_at IS NULL AND c.closed_at IS NULL
         FOR UPDATE OF c NOWAIT FOR SHARE OF s NOWAIT;
      EXCEPTION WHEN no_data_found THEN NULL;
                WHEN too_many_rows THEN RETURN 'status_mismatch';
      END;
      IF v_case_id IS NOT NULL THEN
        v_actor := v_contrl.decided_by::uuid;
        IF v_actor IS NULL THEN RETURN 'status_mismatch'; END IF;
        -- En direktträff ändrar inte begäran men får inte passera ett senare besked eller utskick.
        IF v_status IS NULL AND v_contrl.outbound_request_id IS NOT NULL THEN
          PERFORM FROM public.outbound_requests r
           WHERE r.company_id = p_company_id AND r.id = v_contrl.outbound_request_id AND r.acknowledged_at IS NULL
             AND (r.customer_id,r.site_id,r.metering_point_id) IS NOT DISTINCT FROM (v_contrl.customer_id,v_contrl.site_id,v_contrl.metering_point_id)
             AND (r.status IN ('queued','prepared','sent') OR (r.status = 'waiting_attention' AND r.failure_reason = 'Ediel-kvittens saknas'))
             AND v_latest = (SELECT f.id FROM public.ediel_messages f
               WHERE f.company_id = r.company_id AND f.outbound_request_id = r.id AND f.direction = 'outbound'
                 AND f.message_family NOT IN ('CONTRL','APERAK','UTILTS_ERR')
               ORDER BY f.message_sent_at DESC NULLS LAST, f.id DESC LIMIT 1)
           FOR SHARE NOWAIT;
          IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
        END IF;
      END IF;
    END IF;
    -- Bara en träff på begäran får ändra dess källa. Den sparade och den nuvarande
    -- kopplingen måste stämma, också om källan har fått ett nytt utskick.
    IF v_status IS NOT NULL AND (v_contrl.source_type IN ('supplier_switch_request','grid_owner_data_request')
       OR v_contrl.candidates #>> '{0,source_type}' IN ('supplier_switch_request','grid_owner_data_request')) THEN
      IF v_contrl.source_id IS NULL OR jsonb_array_length(v_contrl.candidates) IS DISTINCT FROM 1
         OR v_contrl.candidates #>> '{0,id}' IS DISTINCT FROM p_outbound_request_id::text
         OR v_contrl.candidates #>> '{0,source_type}' IS DISTINCT FROM v_contrl.source_type
         OR v_contrl.candidates #>> '{0,source_id}' IS DISTINCT FROM v_contrl.source_id::text
      THEN RETURN 'status_mismatch'; END IF;
      IF v_contrl.source_type = 'supplier_switch_request' THEN
        SELECT s.status IN ('draft','prepared','queued','submitted','manual_followup_required')
               AND s.confirmed_start_date IS NULL AND s.inbound_z04_message_id IS NULL
          INTO v_reject_source FROM public.supplier_switch_requests s
         WHERE s.company_id = p_company_id AND s.id = v_contrl.source_id
           AND (s.customer_id,s.site_id,s.metering_point_id) IS NOT DISTINCT FROM (v_contrl.customer_id,v_contrl.site_id,v_contrl.metering_point_id)
           AND (v_contrl.switch_request_id IS NULL OR v_contrl.switch_request_id = s.id)
           AND (s.outbound_z03_message_id IS NULL OR s.outbound_z03_message_id = v_latest)
         FOR UPDATE NOWAIT;
      ELSE
        SELECT g.status IN ('pending','sent') AND g.received_at IS NULL
          INTO v_reject_source FROM public.grid_owner_data_requests g
         WHERE g.company_id = p_company_id AND g.id = v_contrl.source_id
           AND (g.customer_id,g.site_id,g.metering_point_id) IS NOT DISTINCT FROM (v_contrl.customer_id,v_contrl.site_id,v_contrl.metering_point_id)
           AND (v_contrl.grid_owner_data_request_id IS NULL OR v_contrl.grid_owner_data_request_id = g.id)
         FOR UPDATE NOWAIT;
      END IF;
      IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
      IF EXISTS (SELECT FROM public.outbound_requests n WHERE n.company_id = p_company_id
          AND n.source_type = v_contrl.source_type AND n.source_id = v_contrl.source_id AND n.request_type = v_contrl.request_type
          AND n.id <> p_outbound_request_id AND (n.created_at > v_contrl.created_at OR n.sent_at > v_contrl.sent_at))
      THEN RETURN 'superseded_send'; END IF;
    END IF;
    EXCEPTION WHEN lock_not_available THEN
      -- Sändningen kan redan ha låst filen och vänta på begäran. Beslutet går att slutföra senare.
      RETURN 'status_mismatch';
    END;
    IF v_status = 'waiting_attention' THEN p_allowed_statuses := array_append(p_allowed_statuses, v_status); END IF;
  END IF;

$new$ || guard);
  wanted := replace(wanted, '  UPDATE public.outbound_requests', $new$  IF v_manual THEN
    -- Samma utfall som för en nekande CONTRL via mejl. Försöket får inte bytas mellan kontroll och skrivning.
    UPDATE public.ediel_messages
       SET contrl_status = 'rejected', syntax_check_status = 'failed', ack_outcome = 'negative',
           failed_at = p_failed_at, acknowledged_at = NULL, related_message_id = (p_response_payload->>'decidedContrlId')::uuid,
           failure_reason = 'Negativ CONTRL (UCI/0083=4) mottagen via canonical inbound engine.', updated_at = now()
     WHERE company_id = p_company_id AND id = v_latest AND direction = 'outbound';
    IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
    IF v_case_id IS NOT NULL THEN
      v_notice := jsonb_build_object('ackMessageId',v_contrl.ack_id,'ackFamily','CONTRL','outcome','negative',
        'finalAckReached',false,'processedAt',clock_timestamp(),'manualContrl',true);
      v_action := 'Annulleringen fick negativ kvittens. Kontrollera feltext, kontakta nätägare och håll fakturering blockerad.';
      UPDATE public.customer_cases c
         SET status = 'manual_follow_up', cancellation_status = 'rejected', billing_blocked = true, billing_manual_review = true,
             next_action = v_action, metadata = c.metadata || jsonb_build_object('cancellationAck',v_notice),
             updated_by = v_actor, updated_at = clock_timestamp()
       WHERE c.company_id = p_company_id AND c.id = v_case_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'decided_contrl_case_update_required'; END IF;
      INSERT INTO public.customer_case_events(company_id,customer_case_id,customer_id,event_type,event_status,message,payload,created_by)
      VALUES (p_company_id,v_case_id,v_contrl.customer_id,'cancellation_ack_rejected','error',v_action,v_notice,v_actor);
      INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
      VALUES (p_company_id,v_actor,'customer_case',v_case_id::text,'cancellation_ack_rejected',
        jsonb_build_object('customerCaseId',v_case_id,'cancellationEdielMessageId',v_latest,'ackMessageId',v_contrl.ack_id,
          'outcome','negative','finalAckReached',false),jsonb_build_object('customer_id',v_contrl.customer_id));
    END IF;
    IF v_status IS NULL THEN RETURN 'applied'; END IF;
    IF v_reject_source THEN
      IF v_contrl.source_type = 'supplier_switch_request' THEN
        UPDATE public.supplier_switch_requests
           SET status = 'rejected', failed_at = p_failed_at, failure_reason = 'CONTRL avvisade Ediel-meddelandet.', updated_at = now()
         WHERE company_id = p_company_id AND id = v_contrl.source_id;
      ELSE
        UPDATE public.grid_owner_data_requests
           SET status = 'failed', failed_at = p_failed_at, failure_reason = 'CONTRL avvisade Ediel-meddelandet.', updated_at = now()
         WHERE company_id = p_company_id AND id = v_contrl.source_id;
      END IF;
      IF NOT FOUND THEN RAISE EXCEPTION 'decided_contrl_source_update_required'; END IF;
    END IF;
    p_response_payload := p_response_payload - 'decidedContrlId';
  END IF;

  UPDATE public.outbound_requests$new$);
  wanted := replace(wanted, $old$  RETURN 'applied';
END$old$, $new$  IF v_manual AND NOT FOUND THEN RAISE EXCEPTION 'decided_contrl_request_update_required'; END IF;
  RETURN 'applied';
END$new$);
  EXECUTE replace(definition, body, wanted);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid = target AND p.prosrc = wanted AND to_jsonb(p)-'prosrc' = metadata) THEN
    RAISE EXCEPTION 'decided_contrl_function_changed' USING ERRCODE = '55000';
  END IF;
END $migration$;

COMMIT;
