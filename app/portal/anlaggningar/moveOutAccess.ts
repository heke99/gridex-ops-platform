import type { CustomerPortalContext } from '@/lib/customer-portal/types'

export function getPortalMoveOutBlockReason(
  context: Pick<CustomerPortalContext, 'customerIds' | 'companyId' | 'requestResponseCustomerIds'>,
  companyId: string | null,
  customerId: string,
): 'invalid' | 'permission' | null {
  if (!companyId || companyId !== context.companyId || !context.customerIds.includes(customerId)) {
    return 'invalid'
  }

  // The portal context projects active owner accounts for individual customers in this company.
  return context.requestResponseCustomerIds?.includes(customerId) ? null : 'permission'
}
