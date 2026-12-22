import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { ApiInputError, executeIdempotentPortalWrite, readJsonObject, requireIdempotencyKey } from '@/lib/api/strictRequest'
import { isPaymentMethod, PAYMENT_METHOD_LABELS } from '@/lib/billing/paymentMethods/catalog'
import {
  CustomerPaymentMethodError,
  readCustomerPaymentMethod,
  requestCustomerPaymentMethod,
  type CustomerPaymentMethodChange,
} from '@/lib/billing/paymentMethods/customerPaymentMethod'
import { publicReference } from '@/lib/integrations/publicReferences'
import { findStaffCustomer, rejectUnknownFields } from '@/lib/staff-api/customers'
import { staffApiJson, withStaffApi } from '@/lib/staff-api/http'

// Customer service reads and changes a customer's payment method (ellagen 9 kap. 29 §). Same scopes and
// staff permissions as the customer's other master data: the API scope alone is never enough. Consent to
// autogiro and the provider acknowledgement are recorded on the customer card, not here.

type Params = { params: Promise<{ ref: string }> }

function mapError(error: unknown): never {
  if (error instanceof CustomerPaymentMethodError) throw new ApiInputError(error.message, error.code, error.status)
  throw error
}

function publicChange(companyId: string, change: CustomerPaymentMethodChange) {
  return {
    change_reference: publicReference('payment_method', companyId, change.id),
    method: change.method,
    method_label: PAYMENT_METHOD_LABELS[change.method],
    status: change.status,
    requested_at: change.requestedAt,
    valid_from: change.validFrom,
    valid_to: change.validTo,
    changed_by: change.changedBy,
    channel: change.channel,
    consent_status: change.consentStatus,
    // waiting_provider_field: staff change it at the invoice provider by hand; never "synced" without acknowledgement.
    provider_status: change.sync?.status ?? null,
  }
}

export async function getStaffCustomerPaymentMethod(request: NextRequest, input: Params): Promise<Response> {
  return withStaffApi(request, { scopes: ['staff_customers.read'], permission: 'customers.read' }, async ctx => {
    const { ref } = await input.params
    const customer = await findStaffCustomer(ctx.companyId, ref)
    try {
      const view = await readCustomerPaymentMethod(ctx.companyId, customer.id)
      return staffApiJson({ data: {
        customer_reference: publicReference('customer', ctx.companyId, customer.id),
        version: view.version,
        offered_methods: view.offered.map(method => ({ method, method_label: PAYMENT_METHOD_LABELS[method] })),
        current: view.active ? publicChange(ctx.companyId, view.active) : null,
        pending: view.open ? publicChange(ctx.companyId, view.open) : null,
        history: view.history.map(change => publicChange(ctx.companyId, change)),
      } })
    } catch (error) { mapError(error) }
  })
}

export async function patchStaffCustomerPaymentMethod(request: NextRequest, input: Params): Promise<Response> {
  return withStaffApi(request, { scopes: ['staff_customers.write'], permission: 'masterdata.write' }, async ctx => {
    const { ref } = await input.params
    const body = await readJsonObject(request)
    rejectUnknownFields(body, ['method', 'expected_version'])
    const { method, expected_version: expectedVersion } = body
    if (!isPaymentMethod(method)) throw new ApiInputError('Okänt betalsätt.', 'invalid_field', 422, 'method')
    if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion > 2147483647) {
      throw new ApiInputError('expected_version måste vara versionen från senaste läsningen.', 'invalid_field', 422, 'expected_version')
    }
    const idempotencyKey = requireIdempotencyKey(request)
    const customer = await findStaffCustomer(ctx.companyId, ref)
    try {
      const result = await executeIdempotentPortalWrite({
        request, companyId: ctx.companyId, clientId: ctx.apiClientId, customerId: customer.id,
        operation: '/api/v1/staff/customers/[ref]/payment-method',
        payload: { ...body, ref, actor_user_id: ctx.actorUserId },
        execute: async () => {
          const changed = await requestCustomerPaymentMethod({
            companyId: ctx.companyId, customerId: customer.id, method, expectedVersion,
            actor: { channel: 'staff_api', userId: ctx.actorUserId, apiClientId: ctx.apiClientId },
            // The database key is company-wide: bind it to the staff member, API client and customer too.
            idempotencyKey: `staff_api:${ctx.apiClientId}:${ctx.actorUserId}:${customer.id}:${createHash('sha256').update(idempotencyKey).digest('hex')}`,
          })
          return { statusCode: 200, body: { data: {
            customer_reference: publicReference('customer', ctx.companyId, customer.id),
            change_reference: publicReference('payment_method', ctx.companyId, changed.changeId),
            method: changed.method, method_label: PAYMENT_METHOD_LABELS[changed.method], status: changed.status,
            valid_from: changed.validFrom, version: changed.version, unchanged: changed.unchanged,
          } } }
        },
      })
      return staffApiJson(result.body, { status: result.statusCode, headers: { 'Idempotency-Replayed': String(result.replayed) } })
    } catch (error) { mapError(error) }
  })
}
