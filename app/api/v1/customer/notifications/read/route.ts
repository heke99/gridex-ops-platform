import { deprecatedLegacyFeature } from '@/lib/integrations/legacyCompatibilityStatus'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import {
  ApiInputError,
  executeIdempotentPortalWrite,
  IdempotentWriteNotStartedError,
  readJsonObject,
} from '@/lib/api/strictRequest'
import { supabaseService } from '@/lib/supabase/service'
import { isPublicReference } from '@/lib/integrations/publicReferences'
import {
  customerPortalJson,
  handleCustomerPortalRouteError,
  logCustomerPortalSuccess,
  requireCustomerPortalApiContext,
} from '@/lib/customer-portal/externalApi'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function notificationReferences(payload: Record<string, unknown>): string[] {
  // Same rules as the published CustomerNotificationReadRequest (API-178):
  // no extra top-level fields, at most 100 raw elements and no duplicates.
  const unknownField = Object.keys(payload).find((key) => key !== 'notification_references')
  if (unknownField) {
    throw new ApiInputError('Okänt fält i begäran.', 'unknown_field', 422, unknownField)
  }
  const canonical = Array.isArray(payload.notification_references)
    ? payload.notification_references
    : []
  if (canonical.length > 100) {
    throw new ApiInputError(
      'Högst 100 notiser kan markeras per anrop.',
      'notification_references_limit_exceeded',
      422,
      'notification_references',
    )
  }
  const trimmed = canonical
    .map((value) => String(value).trim())
    .filter(Boolean)
  const references = Array.from(new Set(trimmed))
  if (references.length === 0) {
    throw new ApiInputError(
      'notification_references måste innehålla minst en notis.',
      'notification_references_required',
      422,
      'notification_references',
    )
  }
  if (references.length !== trimmed.length) {
    throw new ApiInputError(
      'notification_references får inte innehålla dubbletter.',
      'notification_references_duplicate',
      422,
      'notification_references',
    )
  }
  const invalid = references.find((reference) => !isPublicReference(reference) || !reference.startsWith('notification_'))
  if (invalid) {
    throw new ApiInputError(
      'notification_references måste innehålla giltiga publika notisreferenser.',
      'notification_reference_invalid',
      422,
      'notification_references',
    )
  }
  return references
}

async function resolveNotificationIds(input: {
  companyId: string
  customerId: string
  references: string[]
}): Promise<string[]> {
  const { data, error } = await supabaseService.rpc('gridex_resolve_customer_notification_references_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_references: input.references,
  })
  if (error) throw error
  const resolved = new Map<string, string>()
  for (const row of data ?? []) {
    if (resolved.has(row.notification_reference)) throw new Error('Ambiguous customer notification reference.')
    resolved.set(row.notification_reference, row.id)
  }
  if (resolved.size !== input.references.length) {
    throw new ApiInputError(
      'En eller flera notisreferenser hittades inte för kunden.',
      'notification_reference_not_found',
      404,
      'notification_references',
    )
  }
  return [...resolved.values()]
}

function notificationReadReceipt(value: unknown): { statusCode: number; body: Record<string, unknown> } {
  const receipt = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const body = receipt.body && typeof receipt.body === 'object' && !Array.isArray(receipt.body)
    ? receipt.body as Record<string, unknown>
    : null
  const data = body?.data as Record<string, unknown> | undefined
  if (
    !body || typeof receipt.status !== 'number' || !data ||
    typeof data.updated_count !== 'number' || typeof data.read_at !== 'string' ||
    !Array.isArray(data.notification_references)
  ) {
    throw new Error('Unable to confirm persisted notification read state.')
  }
  return { statusCode: receipt.status, body }
}

async function profiledPOST(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request, ['customer_notifications.write'])
  if (!context.ok) return context.response

  try {
    const payload = await readJsonObject(request) as Record<string, unknown>
    const references = notificationReferences(payload)
    // API-65: the batch is a set; hash it sorted so a reordered retry replays.
    const sortedReferences = [...references].sort()
    const result = await executeIdempotentPortalWrite<Record<string, unknown>>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: context.identity.customer_id,
      operation: '/api/v1/customer/notifications/read',
      payload: { notification_references: sortedReferences },
      legacyPayload: {
        request: { notification_references: references },
        fromCompletedResponse: (response) => {
          const previous = (response as { data?: { notification_references?: unknown } } | null)?.data?.notification_references
          if (!Array.isArray(previous) || previous.length !== sortedReferences.length ||
            !previous.every((reference) => typeof reference === 'string')) return undefined
          if (![...previous].sort().every((reference, index) => reference === sortedReferences[index])) return undefined
          return { notification_references: previous }
        },
      },
      execute: async (claim) => {
        const ids = await resolveNotificationIds({
          companyId: context.client.company_id,
          customerId: context.identity.customer_id,
          references,
        }).catch((error) => {
          throw new IdempotentWriteNotStartedError(error)
        })
        // API-177: the read update and the replayable receipt (this claim's ledger
        // row) commit in one transaction. A completed row returns its original receipt.
        const { data, error } = await supabaseService.rpc('gridex_mark_customer_notifications_read_v1', {
          p_company_id: context.client.company_id,
          p_customer_id: context.identity.customer_id,
          p_api_client_id: context.client.id,
          p_idempotency_record_id: claim.recordId,
          p_notification_ids: ids,
          p_references: references,
        })
        if (error) throw error
        return notificationReadReceipt(data)
      },
    })

    await logCustomerPortalSuccess({
      request,
      client: context.client,
      startedAt: context.startedAt,
      resultCount: Number((result.body.data as { updated_count?: unknown } | undefined)?.updated_count ?? 0),
      metadata: { idempotency_replay: result.replayed },
    })
    return customerPortalJson(result.body, { status: result.statusCode })
  } catch (error) {
    return handleCustomerPortalRouteError({ request, client: context.client, startedAt: context.startedAt, error })
  }
}

export const POST = deprecatedLegacyFeature('customerNotifications', withApiContractRepresentation('customer', profiledPOST))
