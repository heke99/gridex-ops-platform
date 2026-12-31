-- PROD-245: ett nytt kundsynligt meddelande flyttar upp ärendet i listan, i samma transaktion.
CREATE FUNCTION public.gridex_touch_support_case_activity_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  UPDATE public.customer_cases SET updated_at = NEW.created_at
  WHERE id = NEW.customer_case_id AND company_id = NEW.company_id AND updated_at < NEW.created_at;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_touch_support_case_activity_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gridex_touch_support_case_activity AFTER INSERT ON public.customer_case_events FOR EACH ROW
  WHEN (NEW.event_type IN ('support_customer_message', 'support_staff_reply') AND NEW.payload->>'visibility' = 'customer')
  EXECUTE FUNCTION public.gridex_touch_support_case_activity_v1();

-- PROD-256: meddelande och kvitto sparas tillsammans. Samma kund och nyckel ger samma meddelande.
CREATE TABLE gridex_private.customer_support_message_receipts (
  company_id uuid NOT NULL,
  api_client_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  request_key_hash text NOT NULL,
  event_id uuid NOT NULL REFERENCES public.customer_case_events(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, api_client_id, customer_id, request_key_hash),
  CONSTRAINT customer_support_message_receipts_client_fkey FOREIGN KEY (company_id, api_client_id)
    REFERENCES public.integration_api_clients(company_id, id) ON DELETE CASCADE
);
CREATE INDEX customer_support_message_receipts_event_idx ON gridex_private.customer_support_message_receipts (event_id);
REVOKE ALL ON TABLE gridex_private.customer_support_message_receipts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.gridex_add_customer_support_message_v2(
  p_company_id uuid, p_customer_id uuid, p_case_id uuid, p_api_client_id uuid, p_portal_identity_id uuid,
  p_message text, p_idempotency_key text
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
  SET lock_timeout TO '2s' SET statement_timeout TO '5s' AS $$
DECLARE v_hash text; v_event public.customer_case_events%rowtype; v_saved jsonb;
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_api_client_id IS NULL OR length(btrim(coalesce(p_idempotency_key, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'support_customer_command_invalid' USING ERRCODE = '22023';
  END IF;
  v_hash := encode(sha256(convert_to(p_idempotency_key, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('support-message', p_company_id, p_api_client_id, p_customer_id, v_hash)::text, 0));
  SELECT e.* INTO v_event FROM gridex_private.customer_support_message_receipts r
  JOIN public.customer_case_events e ON e.id = r.event_id
  WHERE r.company_id = p_company_id AND r.api_client_id = p_api_client_id
    AND r.customer_id = p_customer_id AND r.request_key_hash = v_hash;
  IF FOUND THEN
    IF v_event.company_id IS DISTINCT FROM p_company_id OR v_event.customer_id IS DISTINCT FROM p_customer_id
      OR v_event.customer_case_id IS DISTINCT FROM p_case_id OR v_event.message IS DISTINCT FROM btrim(p_message) THEN
      RAISE EXCEPTION 'support_message_idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN to_jsonb(v_event);
  END IF;
  v_saved := public.gridex_add_customer_support_message_v1(p_company_id, p_customer_id, p_case_id,
    p_api_client_id, p_portal_identity_id, p_message);
  INSERT INTO gridex_private.customer_support_message_receipts(company_id, api_client_id, customer_id, request_key_hash, event_id)
  VALUES (p_company_id, p_api_client_id, p_customer_id, v_hash, (v_saved->>'id')::uuid);
  RETURN v_saved;
END $$;
REVOKE ALL ON FUNCTION public.gridex_add_customer_support_message_v2(uuid, uuid, uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_add_customer_support_message_v2(uuid, uuid, uuid, uuid, uuid, text, text) TO service_role;
