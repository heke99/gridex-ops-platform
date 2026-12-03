-- GDPR art. 18 for outgoing webhooks, per event type (owner decision 2026-12-03).
-- 20261203020080 mapped a delivery to a restriction operation per subscription
-- (partner_api = partner_export, else communications). The owner decided that
-- every webhook event type is classified explicitly by purpose, using existing
-- processing types: partner_export for events that export data to a partner,
-- communications for events whose purpose is communication. An event type
-- without a classification is never sent (fail closed).
--
-- The reviewed table below is the DB-side source; WEBHOOK_EVENT_PROCESSING_OPERATION
-- in lib/integrations/webhookEventClassification.ts is the application side, and
-- __tests__/webhook-event-processing-classification.test.ts asserts parity.
-- gridex_outbound_item_restriction_target_v1 now reads the operation from the
-- delivery's event_type and raises webhook_event_type_unclassified otherwise.

CREATE TABLE public.webhook_event_processing_classifications (
  event_type text PRIMARY KEY CHECK (event_type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  operation text NOT NULL CHECK (operation IN ('partner_export', 'communications')),
  purpose text NOT NULL CHECK (length(btrim(purpose)) > 0)
);
ALTER TABLE public.webhook_event_processing_classifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_event_processing_classifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.webhook_event_processing_classifications TO service_role;

INSERT INTO public.webhook_event_processing_classifications (event_type, operation, purpose) VALUES
  ('contract.application_received', 'partner_export', 'Contract application record exported to the partner system.'),
  ('contract.closed', 'partner_export', 'Contract record exported to the partner system.'),
  ('contract.created', 'partner_export', 'Contract record exported to the partner system.'),
  ('contract.status_changed', 'partner_export', 'Contract record exported to the partner system.'),
  ('customer.created', 'partner_export', 'Customer master data exported to the partner system.'),
  ('customer.updated', 'partner_export', 'Customer master data exported to the partner system.'),
  ('site.created', 'partner_export', 'Site master data exported to the partner system.'),
  ('site.updated', 'partner_export', 'Site master data exported to the partner system.'),
  ('power_of_attorney.created', 'partner_export', 'Power of attorney record exported to the partner system.'),
  ('invoice.created', 'partner_export', 'Invoice record exported to the partner system.'),
  ('invoice.updated', 'partner_export', 'Invoice record exported to the partner system.'),
  ('invoice.sent', 'partner_export', 'Invoice record exported to the partner system.'),
  ('metering_values.updated', 'partner_export', 'Metering data exported to the partner system.'),
  ('supplier_switch.status_changed', 'partner_export', 'Supplier switch record exported to the partner system.'),
  ('supplier_switch.updated', 'partner_export', 'Supplier switch record exported to the partner system.'),
  ('supply.started', 'partner_export', 'Supply period record exported to the partner system (gridex_activate_customer_supply).'),
  ('customer_application.accepted', 'communications', 'Status message to the applicant via the website.'),
  ('customer_application.needs_information', 'communications', 'Request for information to the applicant via the website.'),
  ('customer_application.status_changed', 'communications', 'Status message to the applicant via the website.'),
  ('quote.created', 'communications', 'Quote reply to the requesting party via the website.'),
  ('quote.validated', 'communications', 'Quote reply to the requesting party via the website.'),
  ('contracts.publication.changed', 'communications', 'Publication notice to the website; carries no customer data.'),
  ('webhook.test', 'communications', 'Operator test message; carries no customer data.');

CREATE OR REPLACE FUNCTION public.gridex_outbound_item_restriction_target_v1(p_company_id uuid, p_channel text, p_item_id uuid,
  OUT customer_id uuid, OUT operation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_event_type text;
BEGIN
  IF p_company_id IS NULL OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_item_invalid';
  END IF;
  IF p_channel = 'ediel_outbox' THEN
    SELECT m.customer_id, 'ediel_outbound' INTO customer_id, operation
    FROM public.ediel_outbox o
    LEFT JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = p_company_id
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'manual_email_outbox' THEN
    SELECT r.customer_id, 'communications' INTO customer_id, operation
    FROM public.manual_email_outbox o
    LEFT JOIN public.grid_owner_information_requests r ON r.id = o.request_id AND r.company_id = p_company_id
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'webhook_deliveries' THEN
    SELECT e.subject_customer_id, d.event_type, c.operation
    INTO customer_id, v_event_type, operation
    FROM public.webhook_deliveries d
    LEFT JOIN public.domain_events e ON e.id = d.domain_event_id AND e.company_id = p_company_id
    LEFT JOIN public.webhook_event_processing_classifications c ON c.event_type = d.event_type
    WHERE d.id = p_item_id AND d.company_id = p_company_id;
    IF FOUND AND operation IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'webhook_event_type_unclassified';
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_channel_unknown';
  END IF;
  IF operation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'outbound_restriction_item_not_found';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_restriction_target_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
