-- Atomic positive ACK application for an exactly correlated outbound send.
--
-- Counterpart of gridex_apply_negative_ack_to_latest_send_v1 (20261201200010). A
-- positive CONTRL/APERAK that references an earlier send of a since-resent request
-- must not move the request's status. The request row is locked, the latest outbound
-- original (ACK families excluded; message_sent_at desc with unsent rows last, then
-- id desc) is compared with the correlated send, and the request is accepted only when
-- that send is still the latest and the request is neither business-responded nor
-- rejected. Those states are reported unchanged so the caller keeps its existing
-- late-ACK and outcome-conflict handling. Tenant scope is explicit on every read and
-- write. Only service_role may execute it.
CREATE OR REPLACE FUNCTION public.gridex_apply_positive_ack_to_latest_send_v1(
  p_company_id uuid,
  p_outbound_request_id uuid,
  p_outbound_message_id uuid,
  p_status text,
  p_response_payload jsonb,
  p_acknowledged_at timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_latest uuid;
BEGIN
  IF p_company_id IS NULL OR p_outbound_request_id IS NULL OR p_outbound_message_id IS NULL THEN
    RAISE EXCEPTION 'ack_positive_latest_send_scope_required' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('syntax_accepted', 'application_accepted') THEN
    RAISE EXCEPTION 'ack_positive_latest_send_status_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT r.status INTO v_status
  FROM public.outbound_requests r
  WHERE r.company_id = p_company_id AND r.id = p_outbound_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;

  SELECT m.id INTO v_latest
  FROM public.ediel_messages m
  WHERE m.company_id = p_company_id
    AND m.direction = 'outbound'
    AND m.outbound_request_id = p_outbound_request_id
    AND m.message_family NOT IN ('CONTRL', 'APERAK', 'UTILTS_ERR')
  ORDER BY m.message_sent_at DESC NULLS LAST, m.id DESC
  LIMIT 1;
  IF v_latest IS DISTINCT FROM p_outbound_message_id THEN
    RETURN 'superseded_send';
  END IF;

  IF v_status IN ('confirmed', 'business_response_received') THEN
    RETURN 'business_response';
  END IF;
  IF v_status IN ('syntax_rejected', 'application_rejected') THEN
    RETURN 'rejected';
  END IF;

  UPDATE public.outbound_requests
  SET status = p_status,
      response_payload = COALESCE(p_response_payload, '{}'::jsonb),
      failure_reason = NULL,
      acknowledged_at = p_acknowledged_at,
      failed_at = NULL,
      updated_at = now()
  WHERE company_id = p_company_id AND id = p_outbound_request_id;
  RETURN 'applied';
END
$$;

REVOKE ALL ON FUNCTION public.gridex_apply_positive_ack_to_latest_send_v1(uuid, uuid, uuid, text, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_apply_positive_ack_to_latest_send_v1(uuid, uuid, uuid, text, jsonb, timestamptz)
  TO service_role;
