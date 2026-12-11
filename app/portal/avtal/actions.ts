'use server'

// G2-ANGERFUNKTION: kunden ångrar avtalet i portalen och får ett kvitto.
import { redirect } from 'next/navigation'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
import { isUuid } from '@/lib/validation/uuid'

export async function submitPortalWithdrawalAction(formData: FormData): Promise<void> {
  const contractId = formData.get('contract_id')
  if (typeof contractId !== 'string' || !isUuid(contractId)) redirect('/portal/avtal?anger=fel')
  let target: string
  try {
    const context = await getCustomerPortalContext()
    const receipt = await submitPortalWithdrawal({ companyId: context.companyId, customerIds: context.customerIds, contractId })
    target = `/portal/avtal?anger=${receipt.withinDeadline ? 'mottagen' : 'sen'}&kvitto=${encodeURIComponent(receipt.reference)}`
  } catch {
    target = '/portal/avtal?anger=fel'
  }
  redirect(target)
}
