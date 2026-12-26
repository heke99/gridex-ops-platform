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
  -- När målet är filen själv är målets id och filens id samma. Även då krävs alla tre id,
  -- och beslutets sparade mål måste vara exakt den filen.
  wanted := replace(body, '  SELECT r.status INTO v_status', $new$  IF p_response_payload ? 'decidedContrlId' AND p_outbound_request_id = p_outbound_message_id THEN
    v_latest := p_outbound_message_id;
  ELSE
  SELECT r.status INTO v_status$new$);
  wanted := replace(wanted, guard, $new$  END IF;

  IF p_response_payload ? 'decidedContrlId' THEN
    -- När målet är en begäran är den redan låst. Lås även filen fram till avvisningen.
    BEGIN
    SELECT a.message_received_at INTO p_failed_at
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
    EXCEPTION WHEN lock_not_available THEN
      -- Sändningen kan redan ha låst filen och vänta på begäran. Beslutet går att slutföra senare.
      RETURN 'status_mismatch';
    END;
    IF v_status = 'waiting_attention' THEN p_allowed_statuses := array_append(p_allowed_statuses, v_status); END IF;
  END IF;

$new$ || guard);
  wanted := replace(wanted, '  UPDATE public.outbound_requests', $new$  IF p_response_payload ? 'decidedContrlId' THEN
    -- Samma utfall som för en nekande CONTRL via mejl. Försöket får inte bytas mellan kontroll och skrivning.
    UPDATE public.ediel_messages
       SET contrl_status = 'rejected', syntax_check_status = 'failed', ack_outcome = 'negative',
           failed_at = p_failed_at, acknowledged_at = NULL, related_message_id = (p_response_payload->>'decidedContrlId')::uuid,
           failure_reason = 'Negativ CONTRL (UCI/0083=4) mottagen via canonical inbound engine.', updated_at = now()
     WHERE company_id = p_company_id AND id = v_latest AND direction = 'outbound';
    IF NOT FOUND THEN RETURN 'status_mismatch'; END IF;
    IF v_status IS NULL THEN RETURN 'applied'; END IF;
    p_response_payload := p_response_payload - 'decidedContrlId';
  END IF;

  UPDATE public.outbound_requests$new$);
  EXECUTE replace(definition, body, wanted);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid = target AND p.prosrc = wanted AND to_jsonb(p)-'prosrc' = metadata) THEN
    RAISE EXCEPTION 'decided_contrl_function_changed' USING ERRCODE = '55000';
  END IF;
END $migration$;

COMMIT;
