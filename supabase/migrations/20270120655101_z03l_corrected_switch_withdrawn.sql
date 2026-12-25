-- T25: en rättad Z03 vars byte har återtagits ska inte larma. Läsningen följde bara den första Z03:an till bytet.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $guard$ BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid='public.gridex_z03l_reception_v1(uuid,uuid)'::regprocedure)
    IS DISTINCT FROM '935a56fd2238ce6bbdf71167ca45c1fa1b649a749799d9c67a1545793e5718f1' THEN
    RAISE EXCEPTION 'z03l_reception_prerequisite_changed' USING ERRCODE='55000';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.gridex_z03l_reception_v1(p_company_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  WITH request AS (
    SELECT r.id, r.company_id, r.sent_at, r.metering_point_id, r.status, r.receiver_ediel_id,
           EXISTS (SELECT FROM public.supplier_switch_requests s
             WHERE s.company_id = r.company_id
               AND (r.source_type = 'supplier_switch_request' AND s.id = r.source_id
                 -- En rättad Z03 har sin egen utskicksrad. Meddelandet visar vilket byte den gäller.
                 OR EXISTS (SELECT FROM public.ediel_messages o WHERE o.company_id = r.company_id AND o.outbound_request_id = r.id
                   AND o.direction = 'outbound' AND o.message_code = 'Z03' AND o.switch_request_id = s.id))
               AND s.status IN ('cancellation_requested','cancellation_sent','cancelled','cancelled_before_start')) AS withdrawn
      FROM public.outbound_requests r
     WHERE r.company_id = p_company_id AND r.id = p_request_id AND r.message_code = 'Z03'
       AND r.request_type = 'supplier_switch'
  ), original AS (
    SELECT o.id, o.environment, o.transaction_reference, o.message_sent_at, o.receiver_ediel_id
      FROM request JOIN public.ediel_messages o
        ON o.company_id = request.company_id AND o.outbound_request_id = request.id
       AND o.direction = 'outbound' AND o.message_code = 'Z03'
     ORDER BY o.message_sent_at DESC NULLS LAST, o.id LIMIT 1
  ), inbound AS (
    SELECT m.id, m.message_family, m.message_code, m.ack_outcome, m.message_received_at, m.raw_payload,
           m.transaction_reference, m.sender_ediel_id
      FROM request JOIN public.ediel_messages m
        ON m.company_id = request.company_id AND m.direction = 'inbound'
       AND (m.outbound_request_id = request.id OR m.related_message_id = (SELECT original.id FROM original))
     WHERE m.message_received_at IS NOT NULL
       AND (m.message_family IN ('CONTRL', 'APERAK') OR (m.message_family = 'PRODAT' AND m.message_code = 'Z04'))
       AND m.environment = (SELECT original.environment FROM original)
  )
  SELECT jsonb_build_object('sentAt', request.sent_at, 'status', request.status, 'withdrawn', request.withdrawn,
           'meteringPointId', request.metering_point_id, 'environment', original.environment,
           'originalMessageId', original.id, 'transactionReference', original.transaction_reference,
           'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'family', i.message_family, 'outcome', i.ack_outcome,
               'receivedAt', i.message_received_at, 'rawPayload', i.raw_payload) ORDER BY i.message_received_at, i.id)
             FROM inbound i WHERE i.message_family <> 'PRODAT'), '[]'::jsonb),
           -- Bara Z04 med samma ärendereferens (LI) som Z03L hör till ärendet.
           'confirmations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'receivedAt', i.message_received_at,
               'rawPayload', i.raw_payload) ORDER BY i.message_received_at, i.id)
             FROM inbound i WHERE i.message_family = 'PRODAT' AND original.transaction_reference IS NOT NULL
               AND i.transaction_reference = original.transaction_reference), '[]'::jsonb))
    FROM request LEFT JOIN original ON true
$$;

REVOKE ALL ON FUNCTION public.gridex_z03l_reception_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_z03l_reception_v1(uuid, uuid) TO service_role;
COMMIT;
