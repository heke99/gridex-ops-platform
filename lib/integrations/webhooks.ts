import { createHash, createHmac } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { isSharedOutboundPause } from '@/lib/platform/sharedOutboundPause'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'
import { CUSTOMER_PROCESSING_RESTRICTED, isOutboundItemProcessingRestricted } from '@/lib/gdpr/restriction'
import {
  projectWebhookPayloadToAllowedFields, webhookEventClassification, webhookRecipientKind, webhookUnclassifiedReason,
} from '@/lib/integrations/webhookEventClassification'
import type { DomainEventRow } from '@/lib/events/domainEvents'
import { loadExternalTenantReference } from '@/lib/integrations/tenantContext'
import { WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { assertPublicResponsePayload, PublicPayloadSafetyError } from '@/lib/api/publicPayloadSafety'
import { postPublicWebhook } from '@/lib/integrations/publicWebhookTransport'
import { isPermanentWebhookTargetRejection } from '@/lib/integrations/webhookTargetRejection'
import { PARTNER_API_VERSION } from '@/lib/partner-api/openApi'
import { publicOrganizationReference } from '@/lib/integrations/publicReferences'
import { loadWebhookCredentialClients, webhookCredentialDecision } from '@/lib/integrations/webhookCredentialPolicy'
import { projectWebsiteWebhookResponse, supportedWebsiteWebhookRevisions, websiteWebhookResponseRevision } from '@/lib/integrations/apiResponseProfile'
import { readVaultWebhookSigningSecrets, type WebhookSigningSecrets } from '@/lib/integrations/webhookVaultSecrets'

type WebhookSubscriptionRow = {
  id: string
  company_id: string
  api_client_id?: string | null
  name: string
  endpoint_url: string
  event_types: string[]
  status: string
  custom_headers: Record<string, unknown>
  timeout_ms: number
  max_attempts: number
  signing_secret_ref: string | null
  failure_count?: number | null
  metadata?: Record<string, unknown> | null
}

type WebhookDeliveryRow = {
  next_attempt_at?: string | null
  manual_status?: string | null
  /** An earlier delivery about the same invoice to the same subscription (20270120670311). */
  waits_for?: string | null
  id: string
  company_id: string
  webhook_subscription_id: string
  domain_event_id: string
  event_type: string
  status: string
  attempts: number
  max_attempts: number
  payload: Record<string, unknown>
  target_url?: string | null
  locked_at?: string | null
  locked_by?: string | null
  delivery_uncertain_at?: string | null
  public_delivery_id?: string | null
  request_body_hash?: string | null
}

type EnqueueOptions = {
  /** When the event was due. Sorts it before later events in the same run. */
  dueAt?: string
  subscriptionIds?: string[]
  force?: boolean
  strict?: boolean
}

function missingSchema(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: unknown } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST205', 'PGRST204', '42P10'].includes(code) || /schema cache|does not exist|column .* does not exist|no unique or exclusion constraint/i.test(String(message))
}

function eventMatchesSubscription(eventType: string, subscriptionTypes: string[]): boolean {
  return subscriptionTypes.includes('*') || subscriptionTypes.includes(eventType)
}

/** 'unavailable' means the run-scoped Vault read failed; null means no secret is configured. */
function signingSecret(subscription: WebhookSubscriptionRow, vaultSecrets: WebhookSigningSecrets): string | null | 'unavailable' {
  const byRef = subscription.signing_secret_ref
    ? process.env[`WEBHOOK_SIGNING_SECRET_${subscription.signing_secret_ref}`]
    : null
  if (byRef) return byRef
  if (!vaultSecrets.has(subscription.id)) return null
  return vaultSecrets.get(subscription.id) ?? 'unavailable'
}

function eventEnvironment(data: Record<string, unknown>): 'test' | 'production' | null {
  const value = String(data.environment ?? '').trim().toLowerCase()
  return value === 'test' || value === 'production' ? value : null
}

const PUBLIC_EVENT_ID_PATTERN = /^event_[a-f0-9]{32}$/

function opaqueReference(
  prefix: string,
  tenantReference: string,
  internalId: string,
): string {
  const digest = createHash('sha256')
    .update(`${tenantReference}:${prefix}:${internalId}`)
    .digest('hex')
    .slice(0, 32)
  return `${prefix}_${digest}`
}

function publicText(
  data: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = data[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

type WebhookEventProjection = {
  dataKeys: readonly string[]
}

const CUSTOMER_APPLICATION_LIFECYCLE_KEYS = [
  'application_number',
  'status',
  'workflow_state',
  'next_step',
  'reason_code',
  'event_code',
  'contract_number',
] as const

const SUPPLIER_SWITCH_LIFECYCLE_KEYS = [
  ...CUSTOMER_APPLICATION_LIFECYCLE_KEYS,
  'supplier_switch_status',
] as const

export const WEBHOOK_EVENT_REGISTRY: Readonly<Record<string, WebhookEventProjection>> = Object.freeze({
  'contracts.publication.changed': { dataKeys: ['channel', 'publication_revision', 'revision_token', 'reason', 'timestamp'] },
  'contract.closed': { dataKeys: ['contract_reference', 'offer_reference', 'reason'] },
  'contract.application_received': { dataKeys: ['application_number', 'status', 'offer_reference'] },
  'contract.created': { dataKeys: ['contract_reference', 'application_number', 'offer_reference', 'status'] },
  'contract.status_changed': { dataKeys: ['contract_reference', 'status', 'previous_status', 'offer_reference'] },
  'customer.created': { dataKeys: ['customer_reference', 'customer_number', 'status'] },
  'customer.updated': { dataKeys: ['customer_reference', 'customer_number', 'status'] },
  'site.created': { dataKeys: ['site_reference', 'status', 'data_quality_status'] },
  'site.updated': { dataKeys: ['site_reference', 'status', 'data_quality_status'] },
  'power_of_attorney.created': { dataKeys: ['power_of_attorney_reference', 'status', 'scope'] },
  'customer_application.accepted': { dataKeys: CUSTOMER_APPLICATION_LIFECYCLE_KEYS },
  'customer_application.needs_information': { dataKeys: CUSTOMER_APPLICATION_LIFECYCLE_KEYS },
  'customer_application.status_changed': { dataKeys: CUSTOMER_APPLICATION_LIFECYCLE_KEYS },
  'invoice.created': { dataKeys: ['invoice_reference', 'invoice_number', 'status', 'due_date'] },
  'invoice.updated': { dataKeys: ['invoice_reference', 'invoice_number', 'status', 'due_date'] },
  'invoice.sent': { dataKeys: ['invoice_reference', 'invoice_number', 'status'] },
  'metering_values.updated': { dataKeys: ['facility_reference', 'period_start', 'period_end', 'resolution'] },
  'quote.created': { dataKeys: ['quote_reference', 'offer_reference', 'price_area', 'expires_at'] },
  'quote.validated': { dataKeys: ['quote_reference', 'offer_reference', 'valid'] },
  'supplier_switch.status_changed': { dataKeys: SUPPLIER_SWITCH_LIFECYCLE_KEYS },
  'supplier_switch.updated': { dataKeys: SUPPLIER_SWITCH_LIFECYCLE_KEYS },
  'webhook.test': { dataKeys: ['message', 'test_reference'] },
})

function projectWebhookData(eventType: string, source: Record<string, unknown>, surface: 'website' | 'partner' | 'events'): Record<string, unknown> {
  const projection = WEBHOOK_EVENT_REGISTRY[eventType]
  if (!projection) throw new Error(`webhook_event_type_not_registered:${eventType}`)
  const data = Object.fromEntries(
    projection.dataKeys
      .filter((key) => source[key] !== undefined
        && !(surface !== 'website' && eventType === 'contracts.publication.changed' && key === 'revision_token'))
      .map((key) => [key, source[key]]),
  )
  if (surface === 'website' && eventType === 'contracts.publication.changed') {
    const token = data.revision_token
    if (typeof token !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) {
      throw new Error('webhook_publication_original_revision_token_missing')
    }
    const { revision_token: _publishedRevisionToken, ...otherData } = data
    assertPublicResponsePayload(otherData)
  } else {
    assertPublicResponsePayload(data)
  }
  return data
}

function aggregateReference(
  event: DomainEventRow,
  data: Record<string, unknown>,
  tenantReference: string,
): string {
  return (
    publicText(
      data,
      `${event.aggregate_type}_reference`,
      'contract_reference',
      'application_number',
      'offer_reference',
      'quote_reference',
      'site_reference',
      'invoice_reference',
      'document_reference',
      'event_reference',
    ) ??
    opaqueReference(
      event.aggregate_type.replace(/[^a-z0-9]+/gi, '_').toLowerCase(),
      tenantReference,
      event.aggregate_id,
    )
  )
}

export function buildPublicWebhookPayload(
  event: DomainEventRow,
  tenantReference: string,
  surface: 'website' | 'partner' | 'events' = 'website',
) {
  const organizationReference = publicOrganizationReference(tenantReference)
  if (!organizationReference) throw new Error('webhook_public_organization_reference_unavailable')
  const sourceData = event.payload ?? {}
  const data = projectWebhookData(event.event_type, sourceData, surface)
  const customerNumber = publicText(sourceData, 'customer_number')
  const externalCustomerReference = publicText(
    sourceData,
    'customer_reference',
    'external_customer_id',
  )
  const customerReference =
    externalCustomerReference ??
    (event.subject_customer_id
      ? opaqueReference(
          'customer',
          tenantReference,
          event.subject_customer_id,
        )
      : null)

  // The database assigns every new event a random opaque reference
  // (domain_events.public_event_id, 20261202060600). Events created before that
  // keep the reference they were already delivered and listed with.
  const storedEventId = (event as DomainEventRow & { public_event_id?: string | null }).public_event_id
  return {
    event_id: storedEventId && PUBLIC_EVENT_ID_PATTERN.test(storedEventId)
      ? storedEventId
      : opaqueReference('event', tenantReference, event.id),
    event_type: event.event_type,
    created_at: event.occurred_at,
    organization_reference: organizationReference,
    environment: eventEnvironment(sourceData),
    aggregate: {
      type: event.aggregate_type,
      reference: aggregateReference(event, sourceData, tenantReference),
    },
    ...(customerReference || customerNumber
      ? {
          customer: {
            customer_reference: customerReference,
            customer_number: customerNumber,
          },
        }
      : {}),
    data,
    contract_schema_version: WEBSITE_INTEGRATION_CONTRACT_VERSION,
  }
}

function signedHeaders(
  subscription: WebhookSubscriptionRow,
  delivery: WebhookDeliveryRow,
  publicPayload: Record<string, unknown>,
  publicDeliveryId: string,
  body: string,
  secret: string,
) {
  const headers = new Headers({
    'content-type': 'application/json',
    'user-agent': 'Gridex-Webhooks/1.0',
    'x-gridex-event-id': String(publicPayload.event_id),
    'x-gridex-event-type': delivery.event_type,
    'x-gridex-delivery-id': publicDeliveryId,
  })

  const deliveryEnvironment = publicPayload.environment
  if (deliveryEnvironment === 'test' || deliveryEnvironment === 'production') {
    headers.set('x-gridex-environment', deliveryEnvironment)
  }

  for (const [key, value] of Object.entries(subscription.custom_headers ?? {})) {
    if (typeof value === 'string' && key.toLowerCase() !== 'authorization') headers.set(key, value)
  }

  if (!isPartnerSubscription(subscription)) {
    headers.set('X-Gridex-Contract-Version', String(publicPayload.contract_schema_version))
    headers.set('x-gridex-event-id', String(publicPayload.event_id))
    headers.set('x-gridex-event-type', String(publicPayload.event_type))
    headers.set('x-gridex-delivery-id', publicDeliveryId)
    if (deliveryEnvironment === 'test' || deliveryEnvironment === 'production') {
      headers.set('x-gridex-environment', deliveryEnvironment)
    } else {
      headers.delete('x-gridex-environment')
    }
  }

  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
  headers.set('x-gridex-timestamp', timestamp)
  headers.set('x-gridex-signature', `sha256=${signature}`)
  // Legacy headers are kept during transition for already connected receivers.
  headers.set('x-gridex-webhook-timestamp', timestamp)
  headers.set('x-gridex-webhook-signature', `sha256=${signature}`)

  return headers
}

function isCanonicalStoredPayload(
  payload: Record<string, unknown>,
): boolean {
  const aggregate =
    payload.aggregate &&
    typeof payload.aggregate === 'object' &&
    !Array.isArray(payload.aggregate)
      ? (payload.aggregate as Record<string, unknown>)
      : null
  return (
    typeof payload.event_id === 'string' &&
    payload.event_id.startsWith('event_') &&
    typeof payload.event_type === 'string' &&
    typeof payload.organization_reference === 'string' &&
    typeof payload.contract_schema_version === 'string' &&
    typeof aggregate?.reference === 'string' &&
    payload.id === undefined &&
    payload.type === undefined
  )
}

function publicationRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

function samePublicationTimestamp(left: unknown, right: unknown): boolean {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  const leftTime = Date.parse(left)
  const rightTime = Date.parse(right)
  return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime === rightTime
}

/** Recover only an omitted wire field from the exact immutable originating event. */
async function restoreOriginalPublicationToken(delivery: WebhookDeliveryRow): Promise<Record<string, unknown>> {
  const queued = delivery.payload
  if (queued.event_type !== 'contracts.publication.changed' && delivery.event_type !== 'contracts.publication.changed') return queued
  if (queued.event_type !== delivery.event_type || delivery.event_type !== 'contracts.publication.changed') {
    throw new Error('webhook_publication_original_source_identity_mismatch')
  }
  const queuedData = publicationRecord(queued.data)
  if (typeof queuedData?.revision_token === 'string' && queuedData.revision_token.trim()) return queued
  const { data, error } = await supabaseService.from('domain_events').select('*')
    .eq('id', delivery.domain_event_id).eq('company_id', delivery.company_id)
    .eq('event_type', 'contracts.publication.changed').maybeSingle()
  if (error) throw error
  if (!data) throw new Error('webhook_publication_original_source_missing')
  const event = data as DomainEventRow
  const sourceData = publicationRecord(event.payload)
  const historicalTenantReference = sourceData?.tenant_reference
  const token = sourceData?.revision_token
  if (event.id !== delivery.domain_event_id || event.company_id !== delivery.company_id
    || event.event_type !== delivery.event_type || event.aggregate_type !== 'contract_publication'
    || typeof historicalTenantReference !== 'string' || !historicalTenantReference.trim()) {
    throw new Error('webhook_publication_original_source_identity_mismatch')
  }
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('webhook_publication_original_revision_token_missing')
  }
  const original = buildPublicWebhookPayload(event, historicalTenantReference)
  const originalAggregate = publicationRecord(original.aggregate)
  const queuedAggregate = publicationRecord(queued.aggregate)
  if (!queuedData || !sourceData || queued.event_id !== original.event_id
    || queued.event_type !== original.event_type
    || queued.organization_reference !== original.organization_reference
    || queued.environment !== original.environment
    || queuedAggregate?.type !== originalAggregate?.type
    || queuedAggregate?.reference !== originalAggregate?.reference
    || !samePublicationTimestamp(queued.created_at, event.occurred_at)
    || queuedData.channel !== sourceData.channel
    || queuedData.publication_revision !== sourceData.publication_revision
    || queuedData.reason !== sourceData.reason
    || !samePublicationTimestamp(queuedData.timestamp, sourceData.timestamp)) {
    throw new Error('webhook_publication_original_source_identity_mismatch')
  }
  // Keep the queue and source event unchanged; no current publication row is read.
  return { ...queued, data: { ...queuedData, revision_token: token } }
}

async function publicPayloadForDelivery(
  delivery: WebhookDeliveryRow,
  surface: 'website' | 'partner' | 'events',
): Promise<Record<string, unknown>> {
  if (isCanonicalStoredPayload(delivery.payload)) {
    return surface === 'website' ? restoreOriginalPublicationToken(delivery) : delivery.payload
  }

  const { data, error } = await supabaseService
    .from('domain_events')
    .select('*')
    .eq('id', delivery.domain_event_id)
    .eq('company_id', delivery.company_id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('webhook_domain_event_missing')

  const tenantReference = await loadExternalTenantReference(delivery.company_id)
  return buildPublicWebhookPayload(
    data as DomainEventRow,
    tenantReference,
    surface,
  ) as Record<string, unknown>
}

function isPartnerSubscription(subscription: WebhookSubscriptionRow): boolean {
  return webhookRecipientKind(subscription.metadata) === 'partner'
}

function partnerWebhookPayload(publicPayload: Record<string, unknown>): Record<string, unknown> {
  const aggregate = publicPayload.aggregate && typeof publicPayload.aggregate === 'object' && !Array.isArray(publicPayload.aggregate)
    ? publicPayload.aggregate as Record<string, unknown>
    : null
  const payload = {
    event_id: publicPayload.event_id,
    event_type: publicPayload.event_type,
    created_at: publicPayload.created_at,
    ...(publicPayload.environment ? { environment: publicPayload.environment } : {}),
    resource: aggregate
      ? {
          type: aggregate.type,
          reference: aggregate.reference,
        }
      : undefined,
    ...(publicPayload.customer ? { customer: publicPayload.customer } : {}),
    // This newly explicit Website publication field was never part of the
    // Partner legacy wire payload; keep its safety and retry body unchanged.
    data: publicPayload.event_type === 'contracts.publication.changed'
      ? Object.fromEntries(Object.entries(publicationRecord(publicPayload.data) ?? {})
        .filter(([key]) => key !== 'revision_token'))
      : publicPayload.data ?? {},
    api_version: PARTNER_API_VERSION,
  }
  // Partner webhooks document this exact opaque root field. Keep its exception
  // local to this publisher; every other projected field retains public safety.
  const { event_id: eventId, ...publicFields } = payload
  if (typeof eventId !== 'string' || !/^event_[a-f0-9]{32}$/.test(eventId)) {
    throw new PublicPayloadSafetyError('$.event_id')
  }
  assertPublicResponsePayload(publicFields)
  return payload
}

function nextAttempt(attempts: number): string {
  const retrySeconds = [0, 300, 1800, 7200, 21600]
  const delaySeconds = retrySeconds[Math.min(Math.max(attempts, 1), retrySeconds.length - 1)] ?? 21600
  return new Date(Date.now() + delaySeconds * 1000).toISOString()
}

function providerAcceptedWebhook(status: number | null): boolean {
  return status !== null && status >= 200 && status < 300
}

async function updateSubscriptionSuccess(subscriptionId: string) {
  await supabaseService
    .from('webhook_subscriptions')
    .update({
      last_success_at: new Date().toISOString(),
      failure_count: 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', subscriptionId)
    .then((result: { error: unknown | null }) => {
      if (result.error && !missingSchema(result.error)) throw result.error
    })
}

async function readSubscriptionState(subscriptionId: string, companyId: string) {
  const { data, error } = await supabaseService.from('webhook_subscriptions')
    .select('status,failure_count').eq('id', subscriptionId).eq('company_id', companyId).maybeSingle()
  if (error && !missingSchema(error)) throw error
  return data
}

async function updateSubscriptionFailure(subscription: WebhookSubscriptionRow, deadLetter: boolean) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readSubscriptionState(subscription.id, subscription.company_id)
    if (!current) return
    const failureCount = current.failure_count + 1
    const pause = current.status === 'active' && deadLetter && failureCount >= 10
    const now = new Date().toISOString()
    const { data, error } = await supabaseService.from('webhook_subscriptions')
      .update({
        last_failure_at: now,
        failure_count: failureCount,
        ...(pause ? { status: 'paused' } : {}),
        updated_at: now,
      })
      .eq('id', subscription.id).eq('company_id', subscription.company_id)
      .eq('status', current.status).eq('failure_count', current.failure_count)
      .select('id').maybeSingle()
    if (error && !missingSchema(error)) throw error
    if (data || error) return
  }
  throw new Error('webhook_subscription_feedback_changed_concurrently')
}

export type WebhookFanoutCounts = { matched: number; created: number; reused: number }

/** Matched subscriptions. Use the detailed variant for created/reused delivery rows. */
export async function enqueueWebhookDeliveriesForEvent(event: DomainEventRow, options: EnqueueOptions = {}): Promise<number> {
  return (await enqueueWebhookDeliveriesForEventDetailed(event, options)).matched
}

export async function enqueueWebhookDeliveriesForEventDetailed(event: DomainEventRow, options: EnqueueOptions = {}): Promise<WebhookFanoutCounts> {
  const none = { matched: 0, created: 0, reused: 0 }
  if (!event.company_id) return none

  let query = supabaseService
    .from('webhook_subscriptions')
    .select('*')
    .eq('company_id', event.company_id)
    .eq('status', 'active')

  if (options.subscriptionIds?.length) query = query.in('id', options.subscriptionIds)

  const { data, error } = await query

  if (error) {
    if (missingSchema(error) && !options.strict) return none
    if (missingSchema(error)) throw new Error('webhook_schema_not_ready')
    throw error
  }

  const subscriptions = ((data ?? []) as WebhookSubscriptionRow[])
    .filter((subscription) => options.force || eventMatchesSubscription(event.event_type, subscription.event_types ?? []))

  if (subscriptions.length === 0) return none
  // Only needed to build a delivery payload; an event without a receiver completes without it (API-130).
  const tenantReference = await loadExternalTenantReference(event.company_id)

  const rows = subscriptions.map((subscription) => ({
    company_id: event.company_id,
    webhook_subscription_id: subscription.id,
    domain_event_id: event.id,
    event_type: event.event_type,
    max_attempts: subscription.max_attempts,
    target_url: subscription.endpoint_url,
    idempotency_key: `webhook:${subscription.id}:${event.id}`,
    ...(options.dueAt ? { next_attempt_at: options.dueAt } : {}),
    payload: buildPublicWebhookPayload(event, tenantReference, isPartnerSubscription(subscription) ? 'partner' : 'website'),
  }))

  // ignoreDuplicates returns only the rows this call inserted.
  const { data: inserted, error: insertError } = await supabaseService
    .from('webhook_deliveries')
    .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    .select('id')

  if (insertError) {
    if (missingSchema(insertError) && !options.strict) {
      console.warn('[webhooks] webhook delivery enqueue skipped because live schema is incomplete', insertError)
      return none
    }
    if (missingSchema(insertError)) throw new Error('webhook_schema_not_ready')
    throw insertError
  }
  const created = Array.isArray(inserted) ? inserted.length : 0
  if (created > rows.length) throw new Error('webhook_fanout_receipt_invalid')
  return { matched: rows.length, created, reused: rows.length - created }
}

async function recoverStaleDeliveries() {
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString()
  const now = new Date().toISOString()
  const { error } = await supabaseService
    .from('webhook_deliveries')
    .update({
      status: 'delivery_uncertain',
      failure_reason: 'delivery_uncertain_after_stale_processing_lock',
      delivery_uncertain_at: now,
      next_attempt_at: now,
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('status', 'processing')
    .lt('locked_at', staleBefore)
  if (error && !missingSchema(error)) throw error
}

async function finalizeClaimedDelivery(delivery: WebhookDeliveryRow, patch: Record<string, unknown>) {
  const { data, error } = await supabaseService
    .from('webhook_deliveries')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', delivery.id)
    .eq('status', 'processing')
    .eq('locked_by', delivery.locked_by ?? '')
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data?.id) throw new Error('webhook_delivery_lock_lost')
}

async function markDeliveryUncertain(input: {
  delivery: WebhookDeliveryRow
  publicDeliveryId: string | null
  requestBodyHash: string | null
  responseStatus: number | null
  responseBody: string | null
  reason: string
}) {
  const now = new Date().toISOString()
  const { data, error } = await supabaseService
    .from('webhook_deliveries')
    .update({
      status: 'delivery_uncertain',
      delivery_uncertain_at: now,
      public_delivery_id: input.publicDeliveryId,
      request_body_hash: input.requestBodyHash,
      response_status: input.responseStatus,
      response_body: input.responseBody?.slice(0, 4000) ?? null,
      failure_reason: input.reason.slice(0, 1000),
      locked_at: null,
      locked_by: null,
      updated_at: now,
    })
    .eq('id', input.delivery.id)
    .eq('company_id', input.delivery.company_id)
    .in('status', ['processing', 'failed'])
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data?.id) throw new Error('webhook_delivery_uncertain_status_not_persisted')
}

/**
 * Return claimed jobs that never reached transport to the queue (API-122, API-126).
 * Only rows still locked by this batch are touched; attempts are unchanged, so the
 * job is not counted as a delivery attempt and is due again immediately.
 */
async function releaseUnstartedDeliveries(deliveries: WebhookDeliveryRow[]) {
  const now = new Date().toISOString()
  for (const [status, rows] of [
    ['queued', deliveries.filter(delivery => delivery.attempts === 0)],
    ['failed', deliveries.filter(delivery => delivery.attempts > 0)],
  ] as const) {
    if (rows.length === 0) continue
    const { error } = await supabaseService
      .from('webhook_deliveries')
      .update({ status, locked_at: null, locked_by: null, updated_at: now })
      .in('id', rows.map(delivery => delivery.id))
      .eq('status', 'processing')
      .eq('locked_by', rows[0].locked_by ?? '')
    if (error) throw error
  }
}

type EarlierDelivery = { status: string; next_attempt_at: string | null; waits_for: string | null }
const stoppedOrDelivered = new Set(['sent', 'dead_letter', 'skipped', 'delivery_uncertain'])
const pendingDeliveryStates = ['queued', 'failed', 'processing', 'blocked_tenant_state']

function invoiceDeliveries(delivery: WebhookDeliveryRow, invoice: string) {
  return supabaseService.from('webhook_deliveries')
    .select('id,status,next_attempt_at,waits_for,domain_events!inner(id)')
    .eq('company_id', delivery.company_id).eq('webhook_subscription_id', delivery.webhook_subscription_id)
    .eq('domain_events.company_id', delivery.company_id).eq('domain_events.aggregate_type', 'invoice')
    .eq('domain_events.aggregate_id', invoice)
}

/** A customer restriction can be lifted after this read, re-queuing the earlier delivery.
 * The four pending states must match keep_partner_order_tg_v1 (20270120676201). */
async function heldUntil(delivery: WebhookDeliveryRow): Promise<string | null> {
  const first = delivery.waits_for
  if (!first) return null
  let id = first
  const aggregate = publicationRecord(delivery.payload?.aggregate)
  const invoice = aggregate?.type === 'invoice' && typeof aggregate.reference === 'string' ? aggregate.reference : null
  const seen = new Set([delivery.id])
  const previous = new Map<string, EarlierDelivery>()
  const retry = (earlier = 0) => new Date(Math.max(earlier + 1_000, Date.now() + 60_000)).toISOString()
  const waitFor = (row: EarlierDelivery) => retry(row.status === 'processing' ? 0 : Date.parse(row.next_attempt_at ?? '') || 0)
  let after: string | undefined
  // query-loop-budget: bounded-chain max=50 (including the final resend check)
  for (let reads = 0; id && reads < 50; reads++) {
    if (reads === 0 || !invoice) {
      const { data, error } = await supabaseService.from('webhook_deliveries').select('status,next_attempt_at,waits_for')
        .eq('id', id).eq('company_id', delivery.company_id).eq('webhook_subscription_id', delivery.webhook_subscription_id)
        .maybeSingle<EarlierDelivery>()
      if (error) throw error
      if (!data) return retry()
      // For a longer chain check this id again in the invoice snapshot, including any manual resend.
      if (invoice && data.waits_for && stoppedOrDelivered.has(data.status)) continue
      previous.set(id, data)
    } else {
      // An ignored delivery may itself have waited for an earlier event. Read the invoice in pages
      // and follow only its actual links. Never shorten the chain: a manual resend reuses the same id.
      const query = invoiceDeliveries(delivery, invoice).order('id').limit(500)
      if (after) query.gt('id', after)
      const { data, error } = await query
      if (error) throw error
      if (!data?.length) return retry()
      for (const row of data) previous.set(row.id, row)
      after = data[data.length - 1].id
    }
    while (id) {
      const row = previous.get(id)
      if (!row) break
      if (seen.has(id)) return retry()
      seen.add(id)
      if (pendingDeliveryStates.includes(row.status)) return waitFor(row)
      if (!stoppedOrDelivered.has(row.status)) return retry()
      if (row.waits_for === null) {
        if (!invoice || delivery.manual_status === 'resend_requested') return null
        // A live waiter prevents any new link to its predecessor (20270120676201).
        // This uninterrupted waiter must therefore follow a reactivated sibling.
        // Two manual resends have no such order and must not wait on one another.
        if (reads + 1 >= 50) return retry()
        const { data, error } = await invoiceDeliveries(delivery, invoice)
          .eq('waits_for', first).eq('manual_status', 'resend_requested').in('status', pendingDeliveryStates).limit(1)
        if (error) throw error
        if (!data) return retry()
        return data[0] ? waitFor(data[0]) : null
      }
      if (!row.waits_for) return retry()
      id = row.waits_for
    }
  }
  return retry()
}

async function claimDueDeliveries(limit: number) {
  await recoverStaleDeliveries()
  const now = new Date().toISOString()
  const batchId = randomUUID()
  const due = await supabaseService
    .from('webhook_deliveries')
    .select('id')
    .in('status', ['queued', 'failed'])
    .lte('next_attempt_at', now)
    .order('next_attempt_at', { ascending: true })
    .limit(Math.min(Math.max(limit, 1), 100))

  if (due.error) throw due.error
  const ids = (due.data ?? []).map((row: { id?: string | null }) => row.id).filter((id: string | null | undefined): id is string => Boolean(id))
  if (ids.length === 0) return { deliveries: [] as WebhookDeliveryRow[], released: 0 }

  const claimed = await supabaseService
    .from('webhook_deliveries')
    .update({
      status: 'processing',
      locked_at: now,
      locked_by: batchId,
      updated_at: now,
    })
    .in('id', ids)
    .in('status', ['queued', 'failed'])
    .lte('next_attempt_at', now)
    .select('*')

  if (claimed.error) throw claimed.error
  // The update returns the rows in any order. A receiver gets an earlier event first, for example sent before paid.
  const claimedRows = ((claimed.data ?? []) as WebhookDeliveryRow[]).sort((a, b) => Date.parse(a.next_attempt_at ?? '') - Date.parse(b.next_attempt_at ?? '') || 0)
  const allowed: WebhookDeliveryRow[] = []
  // One decision per company right after the claim (API-125); the transport step
  // still asks again immediately before each network call.
  const decisions = new Map<string, Awaited<ReturnType<typeof getTenantOperationDecision>>>()
  try {
    // query-loop-budget: bounded-claimed-batch max=100 (one decision per distinct company)
    for (const [index, delivery] of claimedRows.entries()) {
      const decision = decisions.get(delivery.company_id)
        ?? await getTenantOperationDecision(delivery.company_id, 'webhook.deliver')
      decisions.set(delivery.company_id, decision)
      if (!decision.allowed) {
        if (isSharedOutboundPause(decision.reason_code)) {
          // A shared pause applies to the whole batch. Previously blocked rows
          // have lost this batch's lock and must retain their company blockers.
          await releaseUnstartedDeliveries(claimedRows)
          return { deliveries: [], released: allowed.length + claimedRows.length - index }
        }
        await finalizeClaimedDelivery(delivery, {
          status: 'blocked_tenant_state',
          blocked_reason: decision.reason_code,
          blocked_at: new Date().toISOString(),
          company_status_snapshot: decision.company_status,
          operation_decision_snapshot: decision,
          locked_at: null, locked_by: null,
        })
        continue
      }
      allowed.push(delivery)
    }
  } catch (error) {
    // Nothing in this batch reached transport (JOBS-01). Rows already moved to
    // blocked_tenant_state no longer match the batch lock and stay untouched.
    await releaseAfterBatchFailure(claimedRows, error)
    throw error
  }
  return { deliveries: allowed, released: 0 }
}

/** JOBS-01: return unstarted rows to their queue state, logging (not masking) a release failure. */
async function releaseAfterBatchFailure(unstarted: WebhookDeliveryRow[], cause: unknown) {
  try {
    await releaseUnstartedDeliveries(unstarted)
  } catch (releaseError) {
    console.error('[webhooks] could not release unstarted deliveries after batch failure', {
      event: 'webhook_dispatch_release_failed',
      deliveryIds: unstarted.map(delivery => delivery.id),
      cause: cause instanceof Error ? cause.message : String(cause),
      error: releaseError,
    })
  }
}

async function loadDispatchContext(deliveries: WebhookDeliveryRow[]) {
  const subscriptionIds = Array.from(new Set(deliveries.map((delivery) => delivery.webhook_subscription_id)))
  const { data: subscriptionRows, error: subscriptionError } = await supabaseService
    .from('webhook_subscriptions')
    .select('*')
    .in('id', subscriptionIds)

  if (subscriptionError) throw subscriptionError

  const subscriptions = new Map(
    ((subscriptionRows ?? []) as WebhookSubscriptionRow[]).map((subscription) => [subscription.id, subscription])
  )
  // F45: credential policy is read after the claim, so a revocation that
  // committed before this batch also stops already-queued deliveries.
  const credentialClients = await loadWebhookCredentialClients([...subscriptions.values()])
  const representationClients = new Map(credentialClients)
  const independentClientIds = Array.from(new Set([...subscriptions.values()]
    .filter(subscription => !isPartnerSubscription(subscription)
      && subscription.api_client_id && !representationClients.has(subscription.api_client_id))
    .map(subscription => subscription.api_client_id!)))
  if (independentClientIds.length > 0) {
    const { data, error } = await supabaseService.from('integration_api_clients')
      .select('id,company_id,status,revoke_reason,metadata').in('id', independentClientIds)
    if (error) throw error
    for (const client of data ?? []) representationClients.set(client.id, client)
  }
  const vaultSecrets = await readVaultWebhookSigningSecrets(
    [...subscriptions.values()].filter(subscription => subscription.status === 'active'),
  )
  return { subscriptions, credentialClients, representationClients, vaultSecrets }
}

/** Default wall-clock budget for starting transports in one dispatch run (API-126). */
const DEFAULT_DISPATCH_BUDGET_MS = 240_000

export async function dispatchDueWebhookDeliveries(limit = 25, options: { budgetMs?: number } = {}) {
  const startedAt = Date.now()
  const budgetMs = options.budgetMs ?? DEFAULT_DISPATCH_BUDGET_MS
  const { deliveries, released } = await claimDueDeliveries(limit)
  if (deliveries.length === 0) return { processed: 0, sent: 0, failed: 0, deliveryUncertain: 0, released }

  let context: Awaited<ReturnType<typeof loadDispatchContext>>
  try {
    context = await loadDispatchContext(deliveries)
  } catch (error) {
    // Nothing was sent: return the batch to the queue instead of leaving it to
    // the stale-lock recovery, which would mark it delivery_uncertain (API-122).
    await releaseUnstartedDeliveries(deliveries)
    throw error
  }
  const { subscriptions, credentialClients, representationClients, vaultSecrets } = context
  let sent = 0
  let failed = 0
  let deliveryUncertain = 0
  let held = 0

  // JOBS-01: an unexpected failure outside the per-delivery outcome handling
  // (tenant read, lost lock while finalizing) must not strand the rest of the
  // claimed batch in processing, where stale recovery would misreport it as
  // delivery_uncertain. A job whose transport started is never released.
  let cursor = 0
  let transportStarted = false
  try {
    for (; cursor < deliveries.length; cursor++) {
      const delivery = deliveries[cursor]
      transportStarted = false
      const subscription = subscriptions.get(delivery.webhook_subscription_id)
      if (Date.now() - startedAt + (subscription?.timeout_ms ?? 0) > budgetMs) {
        // A slow receiver must not keep later jobs locked past the worker budget (API-126).
        break
      }
      const waitUntil = await heldUntil(delivery)
      if (waitUntil) {
        await finalizeClaimedDelivery(delivery, { status: delivery.attempts > 0 ? 'failed' : 'queued', next_attempt_at: waitUntil, locked_at: null, locked_by: null })
        held += 1
        continue
      }
      const attempts = delivery.attempts + 1
      const targetUrl = delivery.target_url || subscription?.endpoint_url || null
      // Delivery boundary: a tenant paused or closed after the claim gets no delivery
      // and no counted attempt. The transport boundary below checks again.
      const tenantDecision = await getTenantOperationDecision(delivery.company_id, 'webhook.deliver')
      if (!tenantDecision.allowed) {
        if (isSharedOutboundPause(tenantDecision.reason_code)) break
        await finalizeClaimedDelivery(delivery, {
          status: 'blocked_tenant_state', blocked_reason: tenantDecision.reason_code,
          blocked_at: new Date().toISOString(), company_status_snapshot: tenantDecision.company_status,
          operation_decision_snapshot: tenantDecision,
          locked_at: null, locked_by: null,
        })
        failed += 1
        continue
      }

      if (!subscription || subscription.status !== 'active' || !targetUrl) {
        await finalizeClaimedDelivery(delivery, {
          status: 'skipped',
          attempts,
          last_attempt_at: new Date().toISOString(),
          failure_reason: !subscription ? 'Webhook subscription was not found.' : 'Webhook subscription is not active or target URL is missing.',
          locked_at: null,
          locked_by: null,
        })
        failed += 1
        continue
      }

      // GDPR art. 18: every (event type, recipient kind) is classified by purpose
      // and carries an allow-list of wire fields (20261203020087). Without a
      // classification for this subscription's recipient kind nothing is sent; the
      // row is held visibly for operators, without a counted attempt.
      const classification = webhookEventClassification(delivery.event_type, webhookRecipientKind(subscription.metadata))
      if (!classification) {
        const reason = webhookUnclassifiedReason(delivery.event_type, webhookRecipientKind(subscription.metadata))
        console.warn('[webhooks] unclassified event type or recipient held', { deliveryId: delivery.id, eventType: delivery.event_type, reason })
        await finalizeClaimedDelivery(delivery, {
          status: 'blocked_tenant_state', blocked_reason: reason,
          blocked_at: new Date().toISOString(), locked_at: null, locked_by: null,
        })
        failed += 1
        continue
      }

      const credentialDecision = webhookCredentialDecision(
        subscription,
        subscription.api_client_id ? credentialClients.get(subscription.api_client_id) ?? null : null,
      )
      if (!credentialDecision.allowed) {
        await finalizeClaimedDelivery(delivery, {
          status: 'skipped',
          attempts,
          last_attempt_at: new Date().toISOString(),
          failure_reason: credentialDecision.reason,
          locked_at: null,
          locked_by: null,
        })
        failed += 1
        continue
      }

      const secret = signingSecret(subscription, vaultSecrets)
      if (!secret || secret === 'unavailable') {
        const deadLetter = attempts >= delivery.max_attempts
        await finalizeClaimedDelivery(delivery, {
          status: deadLetter ? 'dead_letter' : 'failed',
          attempts,
          last_attempt_at: new Date().toISOString(),
          failed_at: new Date().toISOString(),
          next_attempt_at: deadLetter ? new Date().toISOString() : nextAttempt(attempts),
          failure_reason: secret === 'unavailable' ? 'webhook_signing_secret_unavailable' : 'webhook_signing_secret_missing',
          locked_at: null,
          locked_by: null,
          target_url: targetUrl,
        })
        try {
          await updateSubscriptionFailure(subscription, deadLetter)
        } catch (subscriptionError) {
          console.error('[webhooks] missing-secret failure persisted but subscription projection failed', {
            deliveryId: delivery.id,
            subscriptionId: subscription.id,
            error: subscriptionError,
          })
        }
        failed += 1
        continue
      }

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), subscription.timeout_ms)
      let providerResponded = false
      // Existing attempt identity/hashes survive representation or configuration failures.
      let publicDeliveryId: string | null = delivery.public_delivery_id ?? null
      let requestBodyHash: string | null = delivery.request_body_hash ?? null
      let responseStatus: number | null = null
      let responseBody: string | null = null

      try {
        const storedPayload = await publicPayloadForDelivery(delivery, isPartnerSubscription(subscription) ? 'partner' : 'website')
        const organizationReference = String(storedPayload.organization_reference ?? '')
        if (!organizationReference) throw new Error('webhook_organization_reference_missing')
        const computedDeliveryId = opaqueReference('delivery', organizationReference, delivery.id)
        if (publicDeliveryId !== null && publicDeliveryId !== computedDeliveryId) {
          throw new Error('webhook_delivery_identity_reconciliation_required')
        }
        const representationClient = !isPartnerSubscription(subscription) && subscription.api_client_id
          ? representationClients.get(subscription.api_client_id) ?? null
          : null
        if (representationClient && representationClient.company_id !== subscription.company_id) {
          throw new Error('webhook_api_contract_credential_tenant_mismatch')
        }
        // Data minimisation: only the classified fields of this recipient kind leave
        // the platform, whatever the stored payload carries.
        const represent = (revision: string | null) => {
          const payload = projectWebhookPayloadToAllowedFields(revision === null
            ? { ...partnerWebhookPayload(storedPayload), delivery_id: computedDeliveryId }
            : projectWebsiteWebhookResponse({ ...storedPayload, delivery_id: computedDeliveryId }, revision),
          classification.allowedFields)
          const body = JSON.stringify(payload)
          return { payload, body, hash: createHash('sha256').update(body, 'utf8').digest('hex') }
        }
        const partner = isPartnerSubscription(subscription)
        let wire = represent(partner ? null : websiteWebhookResponseRevision(representationClient?.metadata))
        // PROD-161: a delivery that has been attempted keeps the representation of its first
        // attempt. When the client has since approved another API version, the version whose
        // exact body matches the stored hash is the one that was sent.
        if (!partner && requestBodyHash !== null && requestBodyHash !== wire.hash) {
          for (const revision of supportedWebsiteWebhookRevisions()) {
            const earlier = represent(revision)
            if (earlier.hash === requestBodyHash) {
              wire = earlier
              break
            }
          }
        }
        // Projection precedes the exact UTF8 request-body hash and HMAC. A retry
        // with prior attempt evidence never silently sends a different body.
        const { payload: publicPayload, body, hash: computedRequestBodyHash } = wire
        if (requestBodyHash !== null && requestBodyHash !== computedRequestBodyHash) {
          throw new Error('webhook_representation_reconciliation_required')
        }
        publicDeliveryId = computedDeliveryId
        requestBodyHash = computedRequestBodyHash

        // The batch snapshot may predate a pause committed by the operator or by
        // the failure projection of an earlier delivery in this very batch.
        const [restricted, subscriptionState] = await Promise.all([
          isOutboundItemProcessingRestricted({ companyId: delivery.company_id, channel: 'webhook_deliveries', itemId: delivery.id }),
          readSubscriptionState(subscription.id, delivery.company_id),
        ])
        const transportDecision = await getTenantOperationDecision(delivery.company_id, 'webhook.deliver')
        if (!transportDecision.allowed) {
          if (isSharedOutboundPause(transportDecision.reason_code)) break
          await finalizeClaimedDelivery(delivery, {
            status: 'blocked_tenant_state',
            blocked_reason: transportDecision.reason_code,
            blocked_at: new Date().toISOString(),
            company_status_snapshot: transportDecision.company_status,
            operation_decision_snapshot: transportDecision,
            public_delivery_id: publicDeliveryId,
            request_body_hash: requestBodyHash,
            locked_at: null,
            locked_by: null,
          })
          failed += 1
          continue
        }

        // GDPR art. 18: a delivery carrying a restricted customer's data is held
        // right before the network call on every attempt (first try and retries),
        // without a counted attempt; lifting the restriction re-queues it
        // (20261203020080). The operation follows the event type's classification
        // (20261203020085). A failed check throws.
        if (restricted) {
          await finalizeClaimedDelivery(delivery, {
            status: 'blocked_tenant_state',
            blocked_reason: CUSTOMER_PROCESSING_RESTRICTED,
            blocked_at: new Date().toISOString(),
            public_delivery_id: publicDeliveryId,
            request_body_hash: requestBodyHash,
            locked_at: null,
            locked_by: null,
          })
          failed += 1
          continue
        }

        if (subscriptionState?.status !== 'active') {
          await finalizeClaimedDelivery(delivery, {
            status: 'skipped', attempts, last_attempt_at: new Date().toISOString(),
            failure_reason: 'Webhook subscription is not active at dispatch.',
            locked_at: null, locked_by: null,
          })
          failed += 1
          continue
        }

        // Preparation can exhaust the budget even after a pause has been lifted.
        if (Date.now() - startedAt + subscription.timeout_ms > budgetMs || controller.signal.aborted) break
        transportStarted = true
        const response = await postPublicWebhook({
          url: targetUrl,
          headers: signedHeaders(
            subscription,
            delivery,
            publicPayload,
            publicDeliveryId,
            body,
            secret,
          ),
          body,
          signal: controller.signal,
        })
        providerResponded = true
        responseStatus = response.status
        responseBody = response.body
        // Kept so an incomplete/oversized response body can be followed up; there is no dedicated column.
        const bodyReadError = response.bodyReadError ?? null

        if (response.ok) {
          await finalizeClaimedDelivery(delivery, {
            status: 'sent',
            attempts,
            last_attempt_at: new Date().toISOString(),
            delivered_at: new Date().toISOString(),
            response_status: responseStatus,
            response_body: responseBody.slice(0, 4000),
            public_delivery_id: publicDeliveryId,
            request_body_hash: requestBodyHash,
            delivery_uncertain_at: null,
            failure_reason: bodyReadError,
            locked_at: null,
            locked_by: null,
            target_url: targetUrl,
          })
          sent += 1
          try {
            await updateSubscriptionSuccess(subscription.id)
          } catch (subscriptionError) {
            console.error('[webhooks] delivery sent but subscription success projection failed', {
              deliveryId: delivery.id,
              subscriptionId: subscription.id,
              error: subscriptionError,
            })
          }
        } else {
          const deadLetter = attempts >= delivery.max_attempts
          await finalizeClaimedDelivery(delivery, {
            status: deadLetter ? 'dead_letter' : 'failed',
            attempts,
            last_attempt_at: new Date().toISOString(),
            failed_at: new Date().toISOString(),
            next_attempt_at: deadLetter ? new Date().toISOString() : nextAttempt(attempts),
            response_status: responseStatus,
            response_body: responseBody.slice(0, 4000),
            public_delivery_id: publicDeliveryId,
            request_body_hash: requestBodyHash,
            failure_reason: bodyReadError ? `HTTP ${responseStatus}: ${bodyReadError}` : `HTTP ${responseStatus}`,
            locked_at: null,
            locked_by: null,
            target_url: targetUrl,
          })
          failed += 1
          try {
            await updateSubscriptionFailure(subscription, deadLetter)
          } catch (subscriptionError) {
            console.error('[webhooks] rejected delivery persisted but subscription failure projection failed', {
              deliveryId: delivery.id,
              subscriptionId: subscription.id,
              error: subscriptionError,
            })
          }
        }
      } catch (error) {
        if (!transportStarted && isSharedOutboundPause(error)) break
        const errorMessage = error instanceof Error ? error.message : String(error)
        if (providerResponded && providerAcceptedWebhook(responseStatus)) {
          await markDeliveryUncertain({
            delivery,
            publicDeliveryId,
            requestBodyHash,
            responseStatus,
            responseBody,
            reason: `delivery_uncertain_after_provider_acceptance: ${errorMessage}`,
          })
          deliveryUncertain += 1
        } else {
          // A target the public-target guard rejects permanently (non-HTTPS,
          // localhost/.local/.internal, private or loopback address) cannot succeed
          // on retry: one counted attempt, straight to dead_letter. DNS lookup
          // failures stay retryable.
          const permanentTargetRejection = !providerResponded && isPermanentWebhookTargetRejection(error)
          const deadLetter = permanentTargetRejection || attempts >= delivery.max_attempts
          await finalizeClaimedDelivery(delivery, {
            status: deadLetter ? 'dead_letter' : 'failed',
            attempts,
            last_attempt_at: new Date().toISOString(),
            failed_at: new Date().toISOString(),
            next_attempt_at: deadLetter ? new Date().toISOString() : nextAttempt(attempts),
            response_status: responseStatus,
            response_body: responseBody?.slice(0, 4000) ?? null,
            public_delivery_id: publicDeliveryId,
            request_body_hash: requestBodyHash,
            failure_reason: permanentTargetRejection ? `target_not_public: ${errorMessage}` : errorMessage,
            locked_at: null,
            locked_by: null,
            target_url: targetUrl,
          })
          failed += 1
          try {
            await updateSubscriptionFailure(subscription, deadLetter)
          } catch (subscriptionError) {
            console.error('[webhooks] failure persisted but subscription projection failed', {
              deliveryId: delivery.id,
              subscriptionId: subscription.id,
              error: subscriptionError,
            })
          }
        }
      } finally {
        clearTimeout(timeout)
      }
    }
    // A break occurs only before transport. Keep each due date, attempt count
    // and delivery identity unchanged. Never release an earlier accepted item.
    if (cursor < deliveries.length) await releaseUnstartedDeliveries(deliveries.slice(cursor))
  } catch (error) {
    const unstarted = deliveries.slice(transportStarted ? cursor + 1 : cursor)
    console.error('[webhooks] dispatch batch interrupted', {
      event: 'webhook_dispatch_batch_interrupted',
      deliveryId: deliveries[cursor]?.id ?? null,
      transportStarted,
      released: unstarted.length,
      error: error instanceof Error ? error.message : String(error),
    })
    await releaseAfterBatchFailure(unstarted, error)
    throw error
  }

  return { processed: cursor - held, sent, failed, deliveryUncertain, released: held + deliveries.length - cursor }
}
