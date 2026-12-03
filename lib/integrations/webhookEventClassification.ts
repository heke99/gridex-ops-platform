/**
 * GDPR art. 18 purpose classification of every outgoing webhook event type
 * (owner decision 2026-12-03). partner_export: the event exports data to a
 * partner system. communications: the event's purpose is communication.
 * Mirrors public.webhook_event_processing_classifications
 * (20261203020085); parity is asserted by a test. An event type missing here
 * is never sent.
 */
export type WebhookEventProcessingOperation = 'partner_export' | 'communications'

export const WEBHOOK_EVENT_TYPE_UNCLASSIFIED = 'webhook_event_type_unclassified'

export const WEBHOOK_EVENT_PROCESSING_OPERATION: Readonly<Record<string, WebhookEventProcessingOperation>> = Object.freeze({
  'contract.application_received': 'partner_export',
  'contract.closed': 'partner_export',
  'contract.created': 'partner_export',
  'contract.status_changed': 'partner_export',
  'customer.created': 'partner_export',
  'customer.updated': 'partner_export',
  'site.created': 'partner_export',
  'site.updated': 'partner_export',
  'power_of_attorney.created': 'partner_export',
  'invoice.created': 'partner_export',
  'invoice.updated': 'partner_export',
  'invoice.sent': 'partner_export',
  'metering_values.updated': 'partner_export',
  'supplier_switch.status_changed': 'partner_export',
  'supplier_switch.updated': 'partner_export',
  'supply.started': 'partner_export',
  'customer_application.accepted': 'communications',
  'customer_application.needs_information': 'communications',
  'customer_application.status_changed': 'communications',
  'quote.created': 'communications',
  'quote.validated': 'communications',
  'contracts.publication.changed': 'communications',
  'webhook.test': 'communications',
})

export function webhookEventProcessingOperation(eventType: string): WebhookEventProcessingOperation | null {
  return Object.hasOwn(WEBHOOK_EVENT_PROCESSING_OPERATION, eventType) ? WEBHOOK_EVENT_PROCESSING_OPERATION[eventType] : null
}
