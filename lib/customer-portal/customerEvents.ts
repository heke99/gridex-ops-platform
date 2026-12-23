import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { missingIntegrationApiScopes, type IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { attemptWebhookFanoutFastPath } from '@/lib/events/domainEvents'
import { supabaseService } from '@/lib/supabase/service'
import { logUsageEvent } from '@/lib/audit/actionLogger'
import { resolvePortalCustomer } from '@/lib/customer-portal/customerResolver'
import { ApiInputError, executeIdempotentPortalWrite, requireIdempotencyKey } from '@/lib/api/strictRequest'
import { publicReference } from '@/lib/integrations/publicReferences'

const CustomerEventIdentitySchema = z.object({
  external_customer_id: z.string().trim().min(1).optional(),
  customer_number: z.string().trim().min(1).optional(),
  auth_user_id: z.string().uuid().optional(),
  customer_portal_user_id: z.string().uuid().optional(),
  email: z.string().email().optional(),
}).strict().superRefine((value, context) => {
  if (
    Boolean(value.auth_user_id) !== Boolean(value.customer_portal_user_id) ||
    (
      value.auth_user_id &&
      value.customer_portal_user_id &&
      value.auth_user_id !== value.customer_portal_user_id
    )
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['customer_portal_user_id'],
      message: 'auth_user_id and customer_portal_user_id must be the same UUID or both omitted',
    })
  }
})

export const CustomerEventSchema = z.object({
  event_type: z.string().min(3).regex(/^customer\.[a-z0-9_]+$/),
  event_reference: z.string().trim().min(1).max(200),
  occurred_at: z.string().datetime({ offset: true }),
  customer: CustomerEventIdentitySchema,
  subject: z.object({
    type: z.string().trim().min(1).max(100),
    reference: z.string().trim().min(1).max(200).optional(),
  }).strict(),
  data: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict()

export type CustomerEventInput = z.infer<typeof CustomerEventSchema>

export type CustomerEventResponseData = {
  event_reference: string
  event_resource_reference: string | null
  event_type: string
  customer_reference: string | null
  status: 'accepted'
  occurred_at: string
}

export type RecordedWebsiteCustomerEvent = CustomerEventResponseData & {
  replayed: boolean
  _internal_customer_id: string
}

export function parseCustomerEventPayload(body: unknown) {
  return CustomerEventSchema.safeParse(body)
}

export function isSupportEvent(eventType: string): boolean {
  return /^customer\.(support|case)(?:_|$)/i.test(eventType)
}

/** Scope that support events need besides website_events.write. */
export const SUPPORT_EVENT_REQUIRED_SCOPE = 'customer_support.write'

/**
 * Support cases belong to the customer support module. A credential configured
 * for that module (it holds any customer_support.* scope) must hold
 * customer_support.write to send support events; with only customer_support.read
 * it is refused before any write. Website event credentials without any
 * customer_support.* scope predate the module and have always created support
 * cases through these routes with website_events.write; they keep doing so.
 * The tenant still comes only from the credential, and the routes' own
 * website_events.write requirement is unchanged.
 */
export function supportEventScopeMissing(client: Pick<IntegrationApiClient, 'scopes'>, eventType: string): boolean {
  if (!isSupportEvent(eventType)) return false
  const scopes = client.scopes ?? []
  const configuredForSupportModule = scopes.some((scope) => scope.startsWith('customer_support.'))
  if (!configuredForSupportModule) return false
  return missingIntegrationApiScopes(scopes, [SUPPORT_EVENT_REQUIRED_SCOPE]).length > 0
}

async function resolveCustomerIdentity(client: IntegrationApiClient, payload: CustomerEventInput) {
  const resolution = await resolvePortalCustomer({
    client,
    identifiers: {
      externalCustomerId: payload.customer.external_customer_id ?? null,
      customerNumber: payload.customer.customer_number ?? null,
      email: payload.customer.email ?? null,
      authUserId: payload.customer.auth_user_id ?? null,
      customerPortalUserId: payload.customer.customer_portal_user_id ?? null,
    },
  })

  if (!resolution.ok) {
    throw new ApiInputError(
      'Kundevent kräver en verifierad kundlänk.',
      resolution.code || 'customer_identity_required',
      resolution.status || 422,
      'customer',
    )
  }

  return {
    customerId: resolution.customer.customer_id,
    portalIdentityId: resolution.customer.id,
    externalCustomerId: resolution.customer.external_customer_id ?? payload.customer.external_customer_id ?? null,
  }
}

// API-42: the durable event key has the same customer boundary as the API
// idempotency ledger. The legacy company-scoped key is only read so that an
// event written before the change is reused for the same customer on retry.
function eventIdempotencyKey(input: {
  companyId: string
  clientId: string
  customerId: string
  operation: string
  idempotencyKey: string
}) {
  return createHash('sha256')
    .update([input.companyId, input.clientId, input.customerId, input.operation, input.idempotencyKey].join('|'))
    .digest('hex')
}

function legacyEventIdempotencyKey(input: {
  companyId: string
  clientId: string
  operation: string
  idempotencyKey: string
}) {
  return createHash('sha256')
    .update([input.companyId, input.clientId, input.operation, input.idempotencyKey].join('|'))
    .digest('hex')
}

type RecordedEventRows = { customer_event_id: string; domain_event_id: string; replayed: boolean }

function recordedEventRows(value: unknown): RecordedEventRows {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  if (typeof row.customer_event_id !== 'string' || typeof row.domain_event_id !== 'string' || typeof row.replayed !== 'boolean') {
    throw new Error('Customer event write receipt was invalid.')
  }
  return { customer_event_id: row.customer_event_id, domain_event_id: row.domain_event_id, replayed: row.replayed }
}

export async function recordWebsiteCustomerEvent(input: {
  request: NextRequest
  client: IntegrationApiClient
  payload: CustomerEventInput
  operation: '/api/v1/events' | '/api/v1/website/customer-events'
  source?: string
}): Promise<RecordedWebsiteCustomerEvent> {
  const identity = await resolveCustomerIdentity(input.client, input.payload)
  const customerId = identity.customerId

  const result = await executeIdempotentPortalWrite<{ data: CustomerEventResponseData }>({
    request: input.request,
    companyId: input.client.company_id,
    clientId: input.client.id,
    customerId,
    operation: input.operation,
    payload: input.payload,
    execute: async () => {
      const occurredAt = input.payload.occurred_at
      const aggregateId = input.payload.subject.reference ?? input.payload.event_reference
      const requestKey = requireIdempotencyKey(input.request)
      const keyInput = {
        companyId: input.client.company_id,
        clientId: input.client.id,
        operation: input.operation,
        idempotencyKey: requestKey,
      }
      const externalCustomerId = identity.externalCustomerId ?? input.payload.customer.external_customer_id ?? null

      // API-43: customer event, domain event and webhook job commit together.
      // Re-running with the same keys returns the same rows and repairs a
      // missing job, so a failed attempt is safely retryable with its key.
      const { data: written, error: writeError } = await supabaseService.rpc('gridex_record_website_customer_event_v1', {
        p_command: {
          company_id: input.client.company_id,
          api_client_id: input.client.id,
          customer_id: customerId,
          portal_identity_id: identity.portalIdentityId,
          external_customer_id: externalCustomerId,
          event_type: input.payload.event_type,
          source: input.source ?? 'website',
          idempotency_key: eventIdempotencyKey({ ...keyInput, customerId }),
          legacy_idempotency_key: legacyEventIdempotencyKey(keyInput),
          payload: input.payload.data,
          metadata: {
            ...(input.payload.metadata ?? {}),
            event_reference: input.payload.event_reference,
            subject: input.payload.subject,
            public_operation: input.operation,
          },
          occurred_at: occurredAt,
          aggregate_id: aggregateId,
          domain_source: 'website_customer_events',
          domain_payload: {
            external_customer_id: externalCustomerId,
            customer_id: customerId,
            event_reference: input.payload.event_reference,
            subject: input.payload.subject,
            occurred_at: occurredAt,
            api_client_id: input.client.id,
            data: input.payload.data,
            metadata: input.payload.metadata ?? {},
          },
        },
      })
      if (writeError) throw writeError
      const rows = recordedEventRows(written)
      const customerEventId = rows.customer_event_id
      const event = { id: rows.domain_event_id }
      await attemptWebhookFanoutFastPath(event.id)

      const metadata = {
        event_id: event?.id ?? null,
        customer_event_id: customerEventId,
        event_type: input.payload.event_type,
        customer_id: customerId,
      }
      if (!rows.replayed) await logUsageEvent({
        companyId: input.client.company_id,
        apiClientId: input.client.id,
        customerId,
        entityType: 'customer_event',
        entityId: typeof customerEventId === 'string' ? customerEventId : null,
        eventKey: 'api.customer_event.received',
        actionLabel: 'Tog emot kundevent från hemsida',
        source: 'website_api',
        billable: true,
        billingUnit: 'customer_event',
        metadata,
      })

      return {
        statusCode: 200,
        body: {
          data: {
            event_reference: input.payload.event_reference,
            event_resource_reference: event?.id
              ? publicReference('event', input.client.company_id, event.id)
              : null,
            event_type: input.payload.event_type,
            customer_reference: publicReference('customer', input.client.company_id, customerId),
            status: 'accepted',
            occurred_at: occurredAt,
          },
        },
      }
    },
  })

  return {
    ...result.body.data,
    replayed: result.replayed,
    _internal_customer_id: customerId,
  }
}
