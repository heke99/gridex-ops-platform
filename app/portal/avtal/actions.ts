'use server'

// G2-ANGERFUNKTION: kunden ångrar avtalet i portalen och får ett kvitto.
import { redirect } from 'next/navigation'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resendPortalWithdrawalRequestReceipt, submitPortalWithdrawalRequest } from '@/lib/customer-legal/withdrawalRequests'
import { isUuid } from '@/lib/validation/uuid'

function outcomeForError(error: unknown, contractId: string): string {
  // The page reads the stored notice for this contract and day; the link
  // alone never makes it say an e-mail was sent.
  const message = error instanceof Error ? error.message : ''
  // PortalWithdrawalPeriodPassedError: refused after the last day.
  const attemptDay = (error as { attemptDay?: unknown } | null)?.attemptDay
  if (message === 'portal_withdrawal_period_passed' && typeof attemptDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(attemptDay)) {
    return `forsent&avtal=${encodeURIComponent(contractId)}&dag=${attemptDay}`
  }
  if (message === 'portal_withdrawal_period_passed') return 'forsent'
  if (message === 'portal_withdrawal_already_registered') return 'finns'
  if (message === 'portal_withdrawal_no_withdrawal_right') return 'saknas'
  if (message === 'portal_withdrawal_contract_ended') return 'avslutat'
  return 'fel'
}

export async function submitPortalWithdrawalAction(formData: FormData): Promise<void> {
  const contractId = formData.get('contract_id')
  if (typeof contractId !== 'string' || !isUuid(contractId)) redirect('/portal/avtal?anger=fel')
  // AVT-046: the customer confirms the withdrawal explicitly before it is sent.
  if (formData.get('confirm') !== 'ja') redirect('/portal/avtal?anger=bekrafta')
  let target: string
  const client = await createSupabaseServerClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (!user || userError) redirect('/login?next=%2Fportal%2Favtal')
  try {
    const context = await getCustomerPortalContext()
    // Withdrawing is a legal act for the customer: only an active owner
    // account may do it, as for move-out and other requests (F005).
    const receipt = await submitPortalWithdrawalRequest({
      companyId: context.companyId, customerIds: context.requestResponseCustomerIds ?? [], contractId, actorUserId: user.id,
    })
    // The page reads the stored receipt; the outcome in the link decides nothing.
    target = `/portal/avtal?anger=${receipt.withinDeadline === false ? 'sen' : 'mottagen'}&kvitto=${encodeURIComponent(receipt.reference)}`
  } catch (error) {
    target = `/portal/avtal?anger=${outcomeForError(error, contractId)}`
  }
  redirect(target)
}

/** Sends the receipt e-mail again; it never registers a withdrawal. */
export async function resendPortalWithdrawalReceiptAction(formData: FormData): Promise<void> {
  const contractId = formData.get('contract_id')
  if (typeof contractId !== 'string' || !isUuid(contractId)) redirect('/portal/avtal?anger=fel')
  let target: string
  const client = await createSupabaseServerClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (!user || userError) redirect('/login?next=%2Fportal%2Favtal')
  try {
    const context = await getCustomerPortalContext()
    const receipt = await resendPortalWithdrawalRequestReceipt({
      companyId: context.companyId, customerIds: context.requestResponseCustomerIds ?? [], contractId, actorUserId: user.id,
    })
    target = `/portal/avtal?anger=mottagen&kvitto=${encodeURIComponent(receipt.reference)}`
  } catch {
    target = '/portal/avtal?anger=fel'
  }
  redirect(target)
}
