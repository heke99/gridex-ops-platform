import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import { ApiInputError, executeIdempotentPortalWrite, readJsonObject, requireIdempotencyKey } from '@/lib/api/strictRequest'
import { supabaseService } from '@/lib/supabase/service'
import {
  customerPortalJson,
  handleCustomerPortalRouteError,
  logCustomerPortalSuccess,
  requireCustomerPortalApiContext,
} from '@/lib/customer-portal/externalApi'
import { applyCustomerSiteAddressCandidate } from '@/lib/customer-sites/addressIntake'
import { enqueueCustomerDataRequestAutomation } from '@/lib/customer-operations/automation'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { missingIntegrationApiScopes } from '@/lib/integrations/apiAuth'
import {
  CustomerContactChangeError,
  changedFields,
  normalizeContactEmail,
  normalizeContactPhone,
  planPrimaryContactSync,
} from '@/lib/customer-service/contactChange'
import { ContactChangeTransactionError, applyCustomerContactChange } from '@/lib/customer-service/contactChangeTransaction'
import {
  parseCustomerProfileUpdateRequest,
  type CustomerProfileUpdateRequest,
} from '@/lib/customer-portal/profileUpdateContract'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type JsonRecord = Record<string, unknown>

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {}
}

function definedValues(value: JsonRecord): JsonRecord {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  )
}

function requiredScopes(payload: CustomerProfileUpdateRequest): string[] {
  return [
    ...(payload.profile ? ['customer_contact.write'] : []),
    ...(payload.facility_data ? ['customer_facility_data.write'] : []),
  ]
}

async function updateCanonicalCustomerProfile(input: {
  companyId: string
  customerId: string
  apiClientId: string
  portalIdentityId: string | null
  idempotencyKey: string
  profile: NonNullable<CustomerProfileUpdateRequest['profile']>
}) {
  const existing = await supabaseService
    .from('customers')
    .select('id,customer_type,first_name,last_name,full_name,company_name,email,phone,invoice_email,preferred_language,metadata,updated_at')
    .eq('company_id', input.companyId)
    .eq('id', input.customerId)
    .maybeSingle()
  if (existing.error) throw existing.error
  if (!existing.data) throw new ApiInputError('Kunden hittades inte för aktuell tenant.', 'resource_not_found', 404)
  const before = existing.data as JsonRecord

  let email: string | null | undefined
  let phone: string | null | undefined
  let invoiceEmail: string | null | undefined
  try {
    // Omitted fields stay untouched; this route never clears values it was not sent.
    email = normalizeContactEmail(input.profile.email ?? undefined) ?? undefined
    phone = normalizeContactPhone(input.profile.phone ?? undefined) ?? undefined
    invoiceEmail = normalizeContactEmail(input.profile.invoice_email ?? undefined) ?? undefined
  } catch (error) {
    if (error instanceof CustomerContactChangeError) {
      throw new ApiInputError(error.message, error.code, 422, 'profile')
    }
    throw error
  }

  const update = definedValues({
    first_name: input.profile.first_name,
    last_name: input.profile.last_name,
    full_name: input.profile.full_name,
    company_name: input.profile.company_name,
    email,
    phone,
    invoice_email: invoiceEmail,
    preferred_language: input.profile.language_code,
    metadata: input.profile.timezone
      ? { ...asRecord(before.metadata), portal_timezone: input.profile.timezone }
      : undefined,
  })
  if (Object.keys(changedFields(before, update)).length === 0) return true

  // Same primary-contact rule as the OPS customer card.
  const contactPatch = planPrimaryContactSync({
    customerType: String(before.customer_type ?? 'private'),
    contactName: null,
    email,
    phone,
  })

  // One transaction: version lock, customer, primary contact, fail-closed audit and outbox. The
  // actor is the linked portal account acting through the tenant API client, never an OPS user.
  try {
    await applyCustomerContactChange({
      companyId: input.companyId,
      customerId: input.customerId,
      actor: { kind: 'customer_portal', apiClientId: input.apiClientId, portalIdentityId: input.portalIdentityId },
      channel: 'customer_api',
      expectedUpdatedAt: String(before.updated_at),
      customerPatch: update,
      contactPatch,
      // Nyckeln sparas i samma transaktion som ändringen. Ett omförsök efter ett förlorat
      // kvitto skriver därför inte över en senare ändring.
      idempotencyKey: `profile-update:${input.apiClientId}:${input.customerId}:${input.idempotencyKey}`,
    })
  } catch (error) {
    if (error instanceof ContactChangeTransactionError) {
      if (error.code === 'version_conflict') throw new ApiInputError(error.message, 'profile_version_conflict', 409)
      if (error.code === 'not_found') throw new ApiInputError(error.message, 'resource_not_found', 404)
      if (error.code === 'customer_archived') throw new ApiInputError(error.message, 'customer_archived', 409)
    }
    throw error
  }
  return true
}

async function resolveFacilitySite(input: {
  companyId: string
  customerId: string
  facilityReference: string
}) {
  const result = await supabaseService
    .from('customer_sites')
    .select('id,facility_reference')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .eq('facility_reference', input.facilityReference)
    .maybeSingle()
  if (result.error) throw result.error
  if (!result.data?.id) {
    throw new ApiInputError(
      'Anläggningsreferensen hittades inte för kunden.',
      'resource_not_found',
      404,
      'facility_data.facility_reference',
    )
  }
  return String(result.data.id)
}

const PROFILE_RECEIPT_SELECT = 'id,completion_reference,status,created_at,site_id,linked_case_id,result_payload'

type ProfileReceiptScope = { companyId: string; apiClientId: string; customerId: string; idempotencyKey: string }

// API-56: the receipt is keyed by the API idempotency key, so a retry after a
// saved change reuses it instead of repeating writes or answering 409.
async function readProfileReceipt(scope: ProfileReceiptScope): Promise<JsonRecord | null> {
  const { data, error } = await supabaseService
    .from('customer_portal_completions')
    .select(PROFILE_RECEIPT_SELECT)
    .eq('company_id', scope.companyId)
    .eq('api_client_id', scope.apiClientId)
    .eq('customer_id', scope.customerId)
    .eq('completion_type', 'profile_update')
    .eq('idempotency_key', scope.idempotencyKey)
    .maybeSingle()
  if (error) throw error
  return data ? data as JsonRecord : null
}

// OPS-1711-14: receipt, review case and their link are written by one database command.
// The same tenant/client/customer/key returns the stored receipt; a legacy submitted
// receipt without its case gets that case once, in the same transaction.
type ProfileReceiptRpc = {
  rpc(name: 'gridex_record_profile_update_receipt_v1', input: {
    p_company_id: string; p_api_client_id: string; p_customer_id: string; p_idempotency_key: string
    p_site_id: string | null; p_payload: JsonRecord; p_result: JsonRecord; p_needs_review: boolean
  }): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
}

async function recordProfileReceipt(scope: ProfileReceiptScope, input: {
  siteId: string | null
  payload: CustomerProfileUpdateRequest | JsonRecord
  result: JsonRecord
  needsReview: boolean
}): Promise<JsonRecord> {
  const { data, error } = await (supabaseService as unknown as ProfileReceiptRpc).rpc('gridex_record_profile_update_receipt_v1', {
    p_company_id: scope.companyId,
    p_api_client_id: scope.apiClientId,
    p_customer_id: scope.customerId,
    p_idempotency_key: scope.idempotencyKey,
    p_site_id: input.siteId,
    p_payload: input.payload as JsonRecord,
    p_result: input.result,
    p_needs_review: input.needsReview,
  })
  if (error) throw error
  const receipt = asRecord(data)
  if (!receipt.id || (receipt.status === 'submitted' && !receipt.linked_case_id)) {
    throw new Error('profile_update_receipt_unconfirmed')
  }
  return receipt
}

async function finishProfileReceipt(
  scope: ProfileReceiptScope,
  stored: JsonRecord,
  freshResult?: JsonRecord,
) {
  // A submitted receipt needs its review case; the command completes it if an earlier attempt stopped first.
  const receipt = stored.status === 'submitted' && !stored.linked_case_id
    ? await recordProfileReceipt(scope, {
        siteId: typeof stored.site_id === 'string' ? stored.site_id : null,
        payload: {},
        result: asRecord(stored.result_payload),
        needsReview: true,
      })
    : stored
  // A fresh write answers from its own result; a retry from the stored receipt.
  const result = freshResult ?? asRecord(receipt.result_payload)
  return {
    statusCode: 200,
    body: {
      data: {
        completion_reference: receipt.completion_reference,
        status: receipt.status,
        created_at: receipt.created_at,
        profile_updated: result.profile_updated === true,
        facility_updated: result.facility_updated === true,
        address_result: result.address_result ?? null,
      },
    },
  }
}

async function profiledPOST(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request, {
    anyOf: ['customer_contact.write', 'customer_facility_data.write'],
  })
  if (!context.ok) return context.response

  try {
    const payload = parseCustomerProfileUpdateRequest(await readJsonObject(request))
    const missingScopes = missingIntegrationApiScopes(
      context.client.scopes ?? [],
      requiredScopes(payload),
    )
    if (missingScopes.length > 0) {
      throw new ApiInputError(
        `API-klienten saknar scope: ${missingScopes.join(', ')}.`,
        'api_scope_missing',
        403,
      )
    }

    const result = await executeIdempotentPortalWrite<Record<string, unknown>>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: context.identity.customer_id,
      operation: '/api/v1/customer/profile-update',
      payload,
      execute: async () => {
        const receiptScope: ProfileReceiptScope = {
          companyId: context.client.company_id,
          apiClientId: context.client.id,
          customerId: context.identity.customer_id,
          idempotencyKey: requireIdempotencyKey(request),
        }
        const storedReceipt = await readProfileReceipt(receiptScope)
        if (storedReceipt) return finishProfileReceipt(receiptScope, storedReceipt)

        // F22: validate every referenced resource before the first mutation so a
        // missing/foreign facility reference can never leave a partial profile change.
        const siteId: string | null = payload.facility_data
          ? await resolveFacilitySite({
              companyId: context.client.company_id,
              customerId: context.identity.customer_id,
              facilityReference: payload.facility_data.facility_reference,
            })
          : null

        const profileUpdated = payload.profile
          ? await updateCanonicalCustomerProfile({
              companyId: context.client.company_id,
              customerId: context.identity.customer_id,
              apiClientId: context.client.id,
              portalIdentityId: context.identity.id,
              idempotencyKey: receiptScope.idempotencyKey,
              profile: payload.profile,
            })
          : false

        let addressResult: unknown = null
        if (payload.facility_data && siteId) {
          const address = payload.facility_data.address
          const applied = await applyCustomerSiteAddressCandidate({
            portalRequest: { apiClientId: receiptScope.apiClientId, key: receiptScope.idempotencyKey },
            companyId: context.client.company_id,
            customerId: context.identity.customer_id,
            siteId,
            address: {
              street: address.street,
              postalCode: address.postal_code,
              city: address.city,
              country: address.country ?? 'SE',
              careOf: address.care_of,
              apartmentNumber: address.apartment_number,
              source: 'customer_portal',
              sourceReference: clean(payload.facility_data.external_request_id),
              metadata: { payload_type: 'profile_update', ...(payload.metadata ?? {}) },
            },
          })
          // Internal address results carry siteId for OPS orchestration. Project
          // the customer response before persisting its replay receipt.
          addressResult = {
            status: applied.status,
            address_hash: applied.addressHash,
            normalized: applied.normalized,
            ...(applied.reason ? { reason: applied.reason } : {}),
          }
          if (applied.status === 'updated' || applied.status === 'unchanged') {
            // Awaited (F13): a fire-and-forget promise can be dropped when the serverless
            // function is frozen after the response. A failure never undoes the saved change,
            // but it must leave a staff task: the receipt below ends every later retry. If the
            // task cannot be saved either, no receipt is stored and the same key may retry.
            try {
              await enqueueCustomerDataRequestAutomation({
                companyId: context.client.company_id,
                customerId: context.identity.customer_id,
                siteId,
              })
            } catch (error) {
              console.error('[customer-portal] profile automation enqueue failed', error)
              await createCustomerDataTask({
                companyId: context.client.company_id,
                customerId: context.identity.customer_id,
                customerSiteId: siteId,
                taskType: 'grid_owner_review_required',
                priority: 'high',
                matchDescription: true,
                requirePersisted: true,
                description: 'Kunden har ändrat anläggningens adress, men den automatiska uppföljningen startade inte. Kontrollera nätägaren och begär nya uppgifter vid behov.',
              })
            }
          }
        }

        const facilityAccepted = !payload.facility_data || Boolean(
          addressResult && typeof addressResult === 'object' &&
          ['updated', 'unchanged'].includes(String((addressResult as { status?: unknown }).status ?? '')),
        )
        const accepted = facilityAccepted && (profileUpdated || Boolean(payload.facility_data))

        const resultPayload = {
          profile_updated: profileUpdated,
          facility_updated: facilityAccepted && Boolean(payload.facility_data),
          address_result: addressResult,
        }
        // A concurrent resumed attempt that stored the receipt first is returned as a replay.
        const receipt = await recordProfileReceipt(receiptScope, {
          siteId,
          payload,
          result: resultPayload,
          needsReview: !accepted,
        })
        return finishProfileReceipt(receiptScope, receipt, receipt.replayed === true ? undefined : resultPayload)
      },
    })

    await logCustomerPortalSuccess({
      request,
      client: context.client,
      startedAt: context.startedAt,
      resultCount: 1,
      metadata: { idempotency_replay: result.replayed },
    })
    return customerPortalJson(result.body, { status: result.statusCode })
  } catch (error) {
    return handleCustomerPortalRouteError({ request, client: context.client, startedAt: context.startedAt, error })
  }
}

export const POST = withApiContractRepresentation('customer', profiledPOST)
