-- Atomic negative ACK application for an exactly correlated outbound send.
--
-- A negative CONTRL/APERAK that references an earlier send of a request must not
-- reject a request that has since been resent. The request row is locked, the
-- latest outbound original (ACK families excluded; ordered by message_sent_at desc
-- with unsent rows last, then id desc) is compared with the correlated send, and the
-- request is updated only when that send is still the latest and, when given, the
-- current status is one of p_allowed_statuses. Tenant scope is explicit on every read
-- and write. Only service_role may execute it.
CREATE OR REPLACE FUNCTION public.gridex_apply_negative_ack_to_latest_send_v1(
  p_company_id uuid,
  p_outbound_request_id uuid,
  p_outbound_message_id uuid,
  p_status text,
  p_allowed_statuses text[],
  p_response_payload jsonb,
  p_failure_reason text,
  p_failed_at timestamptz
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
    RAISE EXCEPTION 'ack_negative_latest_send_scope_required' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('syntax_rejected', 'application_rejected') THEN
    RAISE EXCEPTION 'ack_negative_latest_send_status_invalid' USING ERRCODE = '22023';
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

  IF p_allowed_statuses IS NOT NULL AND NOT (v_status = ANY (p_allowed_statuses)) THEN
    RETURN 'status_mismatch';
  END IF;

  UPDATE public.outbound_requests
  SET status = p_status,
      response_payload = COALESCE(p_response_payload, '{}'::jsonb),
      failure_reason = p_failure_reason,
      acknowledged_at = NULL,
      failed_at = p_failed_at,
      updated_at = now()
  WHERE company_id = p_company_id AND id = p_outbound_request_id;
  RETURN 'applied';
END
$$;

REVOKE ALL ON FUNCTION public.gridex_apply_negative_ack_to_latest_send_v1(uuid, uuid, uuid, text, text[], jsonb, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_apply_negative_ack_to_latest_send_v1(uuid, uuid, uuid, text, text[], jsonb, text, timestamptz)
  TO service_role;
