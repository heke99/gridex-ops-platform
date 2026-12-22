import 'server-only'
import { isPaymentMethod } from '@/lib/billing/paymentMethods/catalog'
import {
  CustomerPaymentMethodError,
  readCustomerPaymentMethod,
  requestCustomerPaymentMethod,
  type CustomerPaymentMethodView,
  type PaymentMethodCommandResult,
} from '@/lib/billing/paymentMethods/customerPaymentMethod'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'
import { isUuid } from '@/lib/validation/uuid'

// The customer sees and changes the payment method in Mina sidor (ellagen 9 kap. 29 §). Only an active
// owner account of the customer reads and changes it; the database checks the account again.

type PortalScope = Pick<CustomerPortalContext, 'companyId' | 'customerIds' | 'requestResponseCustomerIds'>

function ownedCustomerIds(context: PortalScope): string[] {
  return (context.requestResponseCustomerIds ?? []).filter((id) => isUuid(id) && context.customerIds.includes(id))
}

export type PortalPaymentMethod = { customerId: string; view: CustomerPaymentMethodView }

export async function listPortalPaymentMethods(context: PortalScope): Promise<PortalPaymentMethod[]> {
  const companyId = context.companyId
  if (!companyId) return []
  return Promise.all(ownedCustomerIds(context).map(async (customerId) => ({ customerId, view: await readCustomerPaymentMethod(companyId, customerId) })))
}

export async function changePortalPaymentMethod(input: {
  context: PortalScope
  portalUserId: string
  customerId: unknown
  method: unknown
  expectedVersion: unknown
  requestId: unknown
}): Promise<PaymentMethodCommandResult> {
  const { context, customerId, method, requestId } = input
  const expectedVersion = typeof input.expectedVersion === 'string' && /^\d{1,9}$/.test(input.expectedVersion) ? Number(input.expectedVersion) : null
  // Another customer's id looks like a customer that does not exist.
  if (!context.companyId || typeof customerId !== 'string' || !ownedCustomerIds(context).includes(customerId)) {
    throw new CustomerPaymentMethodError('payment_method_customer_not_found')
  }
  if (!isPaymentMethod(method) || expectedVersion === null || typeof requestId !== 'string' || !isUuid(requestId)) {
    throw new CustomerPaymentMethodError('payment_method_input_invalid')
  }
  return requestCustomerPaymentMethod({
    companyId: context.companyId, customerId, method, expectedVersion,
    actor: { channel: 'portal', userId: input.portalUserId },
    idempotencyKey: `portal:${customerId}:${input.portalUserId}:${requestId}`,
  })
}
