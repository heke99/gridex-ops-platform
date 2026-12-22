'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { CUSTOMER_REFUND_PERMISSION, CustomerRefundError, decideCustomerRefund, reopenCustomerRefund } from '@/lib/billing/customerRefunds'
import { formatSek } from '@/lib/format/money'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'

export type CustomerRefundActionState = { status: 'idle' | 'success' | 'error'; message: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const field = (formData: FormData, name: string) => {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Staff act in their selected company only; the database checks the right, the company and the customer again. */
export async function decideCustomerRefundAction(_previous: CustomerRefundActionState, formData: FormData): Promise<CustomerRefundActionState> {
  try {
    const customerId = field(formData, 'customer_id'), cardCompanyId = field(formData, 'company_id'), decision = field(formData, 'decision')
    if (!UUID.test(customerId) || !UUID.test(cardCompanyId) || (decision !== 'paid' && decision !== 'cancelled' && decision !== 'reopen')) {
      return { status: 'error', message: 'Återbetalningen hittades inte för kunden.' }
    }
    const scope = await resolveAdminTenantReadScope(await requireAdminActionAccess([CUSTOMER_REFUND_PERMISSION]))
    const companyId = scope.companyId ?? (scope.isPlatformAdmin ? cardCompanyId : null)
    if (!companyId || companyId.toLowerCase() !== cardCompanyId.toLowerCase()) return { status: 'error', message: 'Välj kundens bolag först.' }
    const { userId } = await requireCompanyOperationalActionAccess(companyId, [CUSTOMER_REFUND_PERMISSION])
    if (decision === 'reopen') {
      const { amountIncVat } = await reopenCustomerRefund({ companyId, customerId, refundId: field(formData, 'refund_id'), actorUserId: userId, note: field(formData, 'note') })
      revalidatePath(`/admin/customers/${customerId}`)
      return { status: 'success', message: `Återbetalningen är öppen igen: ${formatSek(amountIncVat)} ska betalas ut.` }
    }
    await decideCustomerRefund({ companyId, customerId, refundId: field(formData, 'refund_id'), actorUserId: userId, decision, note: field(formData, 'note'),
      paidOn: field(formData, 'paid_on'), paidAmount: field(formData, 'paid_amount') })
    revalidatePath(`/admin/customers/${customerId}`)
    return { status: 'success', message: decision === 'paid' ? 'Återbetalningen är registrerad som betald.' : 'Återbetalningen är avbruten.' }
  } catch (error) {
    if (error instanceof CustomerRefundError) return { status: 'error', message: error.message }
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return { status: 'error', message: 'Du saknar behörighet att besluta om återbetalningar i bolaget.' }
    }
    console.error('customer_refund_action_failed', { code: (error as { code?: unknown })?.code ?? null })
    return { status: 'error', message: 'Beslutet kunde inte sparas. Läs om kundkortet och försök igen.' }
  }
}
