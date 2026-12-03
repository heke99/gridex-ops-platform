/**
 * GDPR art. 18 purpose classification of every outgoing webhook, per event type
 * AND recipient kind (owner decision 2026-12-03, 20261203020087).
 *
 * Recipient kind follows the subscription, exactly as the dispatcher builds the
 * wire payload: metadata.source = 'partner_api' is an external partner
 * subscription (Partner API, WebhookNotification); every other subscription is
 * the tenant's website integration, the channel used to notify the customer
 * (website-integration-v1 webhooks).
 *
 * - communications: the purpose is to notify the CUSTOMER (applicant/quote
 *   requester) about an application or quote, via the website.
 * - partner_export: the purpose is to transfer data to an external receiving
 *   system (partner, or the tenant's website integration for master data) for
 *   further handling.
 *
 * allowedFields is the exact allow-list of the outgoing wire body (dot paths).
 * Before every send the body is projected to it; everything else is dropped.
 * A container path (data, aggregate, resource, customer) keeps only an empty
 * object unless deeper paths are listed. No classification for the
 * (event type, recipient kind) means the delivery is never sent.
 *
 * Mirrors public.webhook_event_processing_classifications; parity is asserted by
 * __tests__/gdpr-restriction-outbound-holds-sql.test.ts.
 */
export type WebhookEventProcessingOperation = 'partner_export' | 'communications'
export type WebhookRecipientKind = 'website' | 'partner'

export type WebhookEventClassification = Readonly<{
  operation: WebhookEventProcessingOperation
  purpose: string
  allowedFields: readonly string[]
}>

export const WEBHOOK_EVENT_TYPE_UNCLASSIFIED = 'webhook_event_type_unclassified'
export const WEBHOOK_EVENT_RECIPIENT_UNCLASSIFIED = 'webhook_event_recipient_unclassified'

const WEBSITE_ENVELOPE = ['event_id', 'delivery_id', 'event_type', 'created_at', 'organization_reference', 'environment',
  'aggregate', 'aggregate.type', 'aggregate.reference', 'data', 'contract_schema_version'] as const
const PARTNER_ENVELOPE = ['event_id', 'delivery_id', 'event_type', 'created_at', 'environment',
  'resource', 'resource.type', 'resource.reference', 'data', 'api_version'] as const
const CUSTOMER_BLOCK = ['customer', 'customer.customer_reference', 'customer.customer_number'] as const

const APPLICATION_DATA = ['application_number', 'status', 'workflow_state', 'next_step', 'reason_code', 'event_code', 'contract_number'] as const
const SWITCH_DATA = [...APPLICATION_DATA, 'supplier_switch_status'] as const

function fields(kind: WebhookRecipientKind, dataKeys: readonly string[], customer = true): readonly string[] {
  return Object.freeze([
    ...(kind === 'website' ? WEBSITE_ENVELOPE : PARTNER_ENVELOPE),
    ...(customer ? CUSTOMER_BLOCK : []),
    ...dataKeys.map((key) => `data.${key}`),
  ])
}

function row(operation: WebhookEventProcessingOperation, purpose: string, allowedFields: readonly string[]): WebhookEventClassification {
  return Object.freeze({ operation, purpose, allowedFields })
}

/** Same operation for both recipient kinds: a record exported for further handling. */
function exported(subject: string, dataKeys: readonly string[]) {
  return Object.freeze({
    website: row('partner_export', `${subject} exported to the tenant website integration.`, fields('website', dataKeys)),
    partner: row('partner_export', `${subject} exported to the partner system for further handling.`, fields('partner', dataKeys)),
  })
}

/** Customer notice via the website; data transfer to a partner. */
function noticeOrExport(notice: string, subject: string, dataKeys: readonly string[]) {
  return Object.freeze({
    website: row('communications', notice, fields('website', dataKeys)),
    partner: row('partner_export', `${subject} exported to the partner for further handling.`, fields('partner', dataKeys)),
  })
}

export const WEBHOOK_EVENT_CLASSIFICATIONS: Readonly<Record<string, Readonly<Partial<Record<WebhookRecipientKind, WebhookEventClassification>>>>> = Object.freeze({
  'contract.application_received': exported('Contract application record', ['application_number', 'status', 'offer_reference']),
  'contract.closed': exported('Contract record', ['contract_reference', 'offer_reference', 'reason']),
  'contract.created': exported('Contract record', ['contract_reference', 'application_number', 'offer_reference', 'status']),
  'contract.status_changed': exported('Contract record', ['contract_reference', 'status', 'previous_status', 'offer_reference']),
  'customer.created': exported('Customer master data', ['customer_reference', 'customer_number', 'status']),
  'customer.updated': exported('Customer master data', ['customer_reference', 'customer_number', 'status']),
  'site.created': exported('Site master data', ['site_reference', 'status', 'data_quality_status']),
  'site.updated': exported('Site master data', ['site_reference', 'status', 'data_quality_status']),
  'power_of_attorney.created': exported('Power of attorney record', ['power_of_attorney_reference', 'status', 'scope']),
  'invoice.created': exported('Invoice record', ['invoice_reference', 'invoice_number', 'status', 'due_date']),
  'invoice.updated': exported('Invoice record', ['invoice_reference', 'invoice_number', 'status', 'due_date']),
  'invoice.sent': exported('Invoice record', ['invoice_reference', 'invoice_number', 'status']),
  'metering_values.updated': exported('Metering data', ['facility_reference', 'period_start', 'period_end', 'resolution']),
  'supply.started': exported('Supply period record', []),
  'customer_application.accepted': noticeOrExport('Status message to the applicant via the website.', 'Application status', APPLICATION_DATA),
  'customer_application.needs_information': noticeOrExport('Request for information to the applicant via the website.', 'Application status', APPLICATION_DATA),
  'customer_application.status_changed': noticeOrExport('Status message to the applicant via the website.', 'Application status', APPLICATION_DATA),
  'quote.created': noticeOrExport('Quote reply to the requesting party via the website.', 'Quote data', ['quote_reference', 'offer_reference', 'price_area', 'expires_at']),
  'quote.validated': noticeOrExport('Quote reply to the requesting party via the website.', 'Quote data', ['quote_reference', 'offer_reference', 'valid']),
  'supplier_switch.status_changed': noticeOrExport('Supplier switch status message to the applicant via the website.', 'Supplier switch record', SWITCH_DATA),
  'supplier_switch.updated': noticeOrExport('Supplier switch status message to the applicant via the website.', 'Supplier switch record', SWITCH_DATA),
  'contracts.publication.changed': Object.freeze({
    website: row('communications', 'Publication notice to the website; carries no customer data.',
      fields('website', ['channel', 'publication_revision', 'revision_token', 'reason', 'timestamp'], false)),
    partner: row('partner_export', 'Publication notice exported to the partner system; carries no customer data.',
      fields('partner', ['channel', 'publication_revision', 'reason', 'timestamp'], false)),
  }),
  'webhook.test': Object.freeze({
    website: row('communications', 'Operator test message; carries no customer data.', fields('website', ['message', 'test_reference'], false)),
    partner: row('communications', 'Operator test message; carries no customer data.', fields('partner', ['message', 'test_reference'], false)),
  }),
})

/** Same derivation as the dispatcher and gridex_outbound_item_restriction_target_v1. */
export function webhookRecipientKind(metadata: Record<string, unknown> | null | undefined): WebhookRecipientKind {
  return String(metadata?.source ?? '').toLowerCase() === 'partner_api' ? 'partner' : 'website'
}

export function webhookEventClassification(eventType: string, kind: WebhookRecipientKind): WebhookEventClassification | null {
  if (!Object.hasOwn(WEBHOOK_EVENT_CLASSIFICATIONS, eventType)) return null
  const byKind = WEBHOOK_EVENT_CLASSIFICATIONS[eventType]
  return Object.hasOwn(byKind, kind) ? byKind[kind] ?? null : null
}

/** Null when the event type has no classification at all, else the per-kind reason. */
export function webhookUnclassifiedReason(eventType: string, kind: WebhookRecipientKind): string | null {
  if (!Object.hasOwn(WEBHOOK_EVENT_CLASSIFICATIONS, eventType)) return WEBHOOK_EVENT_TYPE_UNCLASSIFIED
  return webhookEventClassification(eventType, kind) ? null : WEBHOOK_EVENT_RECIPIENT_UNCLASSIFIED
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isScalar(value: unknown): boolean {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value)
}

/**
 * Allow-list projection of an outgoing body, keeping the source key order (the
 * request-body hash of a retry stays stable). Scalars (and arrays of scalars)
 * at a listed path are copied; an object at a listed path becomes a container
 * that only receives deeper listed paths. Nothing outside the list survives.
 */
export function projectWebhookPayloadToAllowedFields(payload: Record<string, unknown>, allowedFields: readonly string[]): Record<string, unknown> {
  const allowed = new Set(allowedFields)
  const containers = new Set(allowedFields.flatMap((path) =>
    path.split('.').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('.'))))
  const project = (source: Record<string, unknown>, prefix: string): Record<string, unknown> => {
    const result: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(source)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (isPlainObject(value)) {
        if (allowed.has(path) || containers.has(path)) result[key] = project(value, path)
      } else if (allowed.has(path) && (isScalar(value) || (Array.isArray(value) && value.every(isScalar)))) {
        result[key] = value
      }
    }
    return result
  }
  return project(payload, '')
}
