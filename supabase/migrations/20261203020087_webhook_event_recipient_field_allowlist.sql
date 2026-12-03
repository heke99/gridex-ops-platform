-- GDPR art. 18 and data minimisation for outgoing webhooks, per event type AND
-- recipient kind (owner decision 2026-12-03). 20261203020085 classified each
-- event type once. The owner decided that the purpose depends on the recipient:
-- an application/quote event to the customer-notification channel (the tenant's
-- website integration) is communications; the same event to an external
-- partner subscription is partner_export. Every row also lists the exact wire
-- fields that may leave the platform; the dispatcher projects the body to this
-- allow-list before every send. A delivery without a row for its
-- (event type, recipient kind) is never sent (fail closed).
--
-- Recipient kind is derived from the subscription exactly as the dispatcher
-- builds the wire payload: metadata.source = 'partner_api' (Partner API
-- subscription) = 'partner', every other subscription = 'website'.
--
-- WEBHOOK_EVENT_CLASSIFICATIONS in lib/integrations/webhookEventClassification.ts
-- is the application side; __tests__/gdpr-restriction-outbound-holds-sql.test.ts
-- asserts parity, and __tests__/webhook-event-recipient-field-allowlist.test.ts
-- checks the lists against the documented webhook schemas.

ALTER TABLE public.webhook_event_processing_classifications
  ADD COLUMN recipient_kind text,
  ADD COLUMN allowed_fields text[];

DELETE FROM public.webhook_event_processing_classifications;

ALTER TABLE public.webhook_event_processing_classifications
  DROP CONSTRAINT webhook_event_processing_classifications_pkey,
  ALTER COLUMN recipient_kind SET NOT NULL,
  ALTER COLUMN allowed_fields SET NOT NULL,
  ADD CONSTRAINT webhook_event_processing_classifications_recipient_kind_check
    CHECK (recipient_kind IN ('website', 'partner')),
  ADD CONSTRAINT webhook_event_processing_classifications_allowed_fields_check
    CHECK (cardinality(allowed_fields) > 0 AND array_position(allowed_fields, NULL) IS NULL
      AND 'event_id' = ANY (allowed_fields) AND 'event_type' = ANY (allowed_fields)),
  ADD CONSTRAINT webhook_event_processing_classifications_pkey PRIMARY KEY (event_type, recipient_kind);

COMMENT ON COLUMN public.webhook_event_processing_classifications.recipient_kind IS
  'partner = subscription metadata.source partner_api; website = every other subscription (customer-notification channel).';
COMMENT ON COLUMN public.webhook_event_processing_classifications.allowed_fields IS
  'Allow-list of wire body dot paths; the dispatcher drops every other field before sending.';

INSERT INTO public.webhook_event_processing_classifications (event_type, recipient_kind, operation, purpose, allowed_fields) VALUES
  ('contract.application_received', 'website', 'partner_export', 'Contract application record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.offer_reference']),
  ('contract.application_received', 'partner', 'partner_export', 'Contract application record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.offer_reference']),
  ('contract.closed', 'website', 'partner_export', 'Contract record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.offer_reference', 'data.reason']),
  ('contract.closed', 'partner', 'partner_export', 'Contract record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.offer_reference', 'data.reason']),
  ('contract.created', 'website', 'partner_export', 'Contract record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.application_number', 'data.offer_reference', 'data.status']),
  ('contract.created', 'partner', 'partner_export', 'Contract record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.application_number', 'data.offer_reference', 'data.status']),
  ('contract.status_changed', 'website', 'partner_export', 'Contract record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.status', 'data.previous_status', 'data.offer_reference']),
  ('contract.status_changed', 'partner', 'partner_export', 'Contract record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.contract_reference', 'data.status', 'data.previous_status', 'data.offer_reference']),
  ('customer.created', 'website', 'partner_export', 'Customer master data exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.customer_reference', 'data.customer_number', 'data.status']),
  ('customer.created', 'partner', 'partner_export', 'Customer master data exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.customer_reference', 'data.customer_number', 'data.status']),
  ('customer.updated', 'website', 'partner_export', 'Customer master data exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.customer_reference', 'data.customer_number', 'data.status']),
  ('customer.updated', 'partner', 'partner_export', 'Customer master data exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.customer_reference', 'data.customer_number', 'data.status']),
  ('site.created', 'website', 'partner_export', 'Site master data exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.site_reference', 'data.status', 'data.data_quality_status']),
  ('site.created', 'partner', 'partner_export', 'Site master data exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.site_reference', 'data.status', 'data.data_quality_status']),
  ('site.updated', 'website', 'partner_export', 'Site master data exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.site_reference', 'data.status', 'data.data_quality_status']),
  ('site.updated', 'partner', 'partner_export', 'Site master data exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.site_reference', 'data.status', 'data.data_quality_status']),
  ('power_of_attorney.created', 'website', 'partner_export', 'Power of attorney record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.power_of_attorney_reference', 'data.status', 'data.scope']),
  ('power_of_attorney.created', 'partner', 'partner_export', 'Power of attorney record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.power_of_attorney_reference', 'data.status', 'data.scope']),
  ('invoice.created', 'website', 'partner_export', 'Invoice record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status', 'data.due_date']),
  ('invoice.created', 'partner', 'partner_export', 'Invoice record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status', 'data.due_date']),
  ('invoice.updated', 'website', 'partner_export', 'Invoice record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status', 'data.due_date']),
  ('invoice.updated', 'partner', 'partner_export', 'Invoice record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status', 'data.due_date']),
  ('invoice.sent', 'website', 'partner_export', 'Invoice record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status']),
  ('invoice.sent', 'partner', 'partner_export', 'Invoice record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.invoice_reference', 'data.invoice_number', 'data.status']),
  ('metering_values.updated', 'website', 'partner_export', 'Metering data exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.facility_reference', 'data.period_start', 'data.period_end', 'data.resolution']),
  ('metering_values.updated', 'partner', 'partner_export', 'Metering data exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.facility_reference', 'data.period_start', 'data.period_end', 'data.resolution']),
  ('supply.started', 'website', 'partner_export', 'Supply period record exported to the tenant website integration.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number']),
  ('supply.started', 'partner', 'partner_export', 'Supply period record exported to the partner system for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number']),
  ('customer_application.accepted', 'website', 'communications', 'Status message to the applicant via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('customer_application.accepted', 'partner', 'partner_export', 'Application status exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('customer_application.needs_information', 'website', 'communications', 'Request for information to the applicant via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('customer_application.needs_information', 'partner', 'partner_export', 'Application status exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('customer_application.status_changed', 'website', 'communications', 'Status message to the applicant via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('customer_application.status_changed', 'partner', 'partner_export', 'Application status exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number']),
  ('quote.created', 'website', 'communications', 'Quote reply to the requesting party via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.quote_reference', 'data.offer_reference', 'data.price_area', 'data.expires_at']),
  ('quote.created', 'partner', 'partner_export', 'Quote data exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.quote_reference', 'data.offer_reference', 'data.price_area', 'data.expires_at']),
  ('quote.validated', 'website', 'communications', 'Quote reply to the requesting party via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.quote_reference', 'data.offer_reference', 'data.valid']),
  ('quote.validated', 'partner', 'partner_export', 'Quote data exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.quote_reference', 'data.offer_reference', 'data.valid']),
  ('supplier_switch.status_changed', 'website', 'communications', 'Supplier switch status message to the applicant via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number', 'data.supplier_switch_status']),
  ('supplier_switch.status_changed', 'partner', 'partner_export', 'Supplier switch record exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number', 'data.supplier_switch_status']),
  ('supplier_switch.updated', 'website', 'communications', 'Supplier switch status message to the applicant via the website.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number', 'data.supplier_switch_status']),
  ('supplier_switch.updated', 'partner', 'partner_export', 'Supplier switch record exported to the partner for further handling.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'customer', 'customer.customer_reference', 'customer.customer_number', 'data.application_number', 'data.status', 'data.workflow_state', 'data.next_step', 'data.reason_code', 'data.event_code', 'data.contract_number', 'data.supplier_switch_status']),
  ('contracts.publication.changed', 'website', 'communications', 'Publication notice to the website; carries no customer data.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'data.channel', 'data.publication_revision', 'data.revision_token', 'data.reason', 'data.timestamp']),
  ('contracts.publication.changed', 'partner', 'partner_export', 'Publication notice exported to the partner system; carries no customer data.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'data.channel', 'data.publication_revision', 'data.reason', 'data.timestamp']),
  ('webhook.test', 'website', 'communications', 'Operator test message; carries no customer data.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment', 'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version', 'data.message', 'data.test_reference']),
  ('webhook.test', 'partner', 'communications', 'Operator test message; carries no customer data.',
   ARRAY['event_id', 'delivery_id', 'event_type', 'created_at', 'environment', 'resource', 'resource.type', 'resource.reference', 'data', 'api_version', 'data.message', 'data.test_reference']);

CREATE OR REPLACE FUNCTION public.gridex_outbound_item_restriction_target_v1(p_company_id uuid, p_channel text, p_item_id uuid,
  OUT customer_id uuid, OUT operation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_event_type text; v_type_known boolean;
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
    LEFT JOIN public.webhook_subscriptions s ON s.id = d.webhook_subscription_id AND s.company_id = p_company_id
    LEFT JOIN public.webhook_event_processing_classifications c ON c.event_type = d.event_type
      AND c.recipient_kind = CASE WHEN lower(coalesce(s.metadata ->> 'source', '')) = 'partner_api' THEN 'partner' ELSE 'website' END
    WHERE d.id = p_item_id AND d.company_id = p_company_id;
    IF FOUND AND operation IS NULL THEN
      SELECT EXISTS (SELECT 1 FROM public.webhook_event_processing_classifications k WHERE k.event_type = v_event_type)
      INTO v_type_known;
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = CASE WHEN v_type_known
        THEN 'webhook_event_recipient_unclassified' ELSE 'webhook_event_type_unclassified' END;
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_channel_unknown';
  END IF;
  IF operation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'outbound_restriction_item_not_found';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_restriction_target_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
