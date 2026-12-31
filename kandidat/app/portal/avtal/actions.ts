'use server'

// G2-ANGERFUNKTION: kunden ångrar avtalet i portalen och får ett kvitto.
import { redirect } from 'next/navigation'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
import { isUuid } from '@/lib/validation/uuid'

export async function submitPortalWithdrawalAction(formData: FormData): Promise<void> {
  const contractId = formData.get('contract_id')
  if (typeof contractId !== 'string' || !isUuid(contractId)) redirect('/portal/avtal?anger=fel')
  let target: string
  const client = await createSupabaseServerClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (!user || userError) redirect('/login?next=%2Fportal%2Favtal')
  try {
    const context = await getCustomerPortalContext()
    // Withdrawing is a legal act for the customer: only an active owner
    // account may do it, as for move-out and other requests (F005).
    const receipt = await submitPortalWithdrawal({
      companyId: context.companyId, customerIds: context.withdrawalCustomerIds ?? context.requestResponseCustomerIds ?? [], contractId, actorUserId: user.id,
    })
    target = `/portal/avtal?anger=${receipt.withinDeadline === false ? 'sen' : 'mottagen'}&kvitto=${encodeURIComponent(receipt.reference)}`
  } catch (error) {
    target = error instanceof Error && error.message === 'portal_withdrawal_already_registered'
      ? '/portal/avtal?anger=finns'
      : '/portal/avtal?anger=fel'
  }
  redirect(target)
}
