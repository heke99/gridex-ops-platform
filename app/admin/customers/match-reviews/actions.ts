'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  CUSTOMER_MATCH_REVIEW_DECISION_ACCESS,
  CustomerMatchReviewError,
  decideCustomerMatchReviewCase,
} from '@/lib/customers/matchReviewCases'

const PAGE_PATH = '/admin/customers/match-reviews'

function field(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

/**
 * One form action for all three decisions. The company is the one the page was
 * rendered for; the guard refuses it unless it is the actor's selected company
 * with an operational membership and the decision permission, so a page left
 * open across a company switch cannot act on the other company.
 */
export async function decideCustomerMatchReviewAction(formData: FormData) {
  const companyId = field(formData, 'companyId')
  const caseId = field(formData, 'caseId')
  if (!companyId || !caseId) throw new Error('Ärendet saknar bolag eller ärendenummer. Ladda om sidan.')

  const admin = await requireCompanyOperationalActionAccess(companyId, CUSTOMER_MATCH_REVIEW_DECISION_ACCESS)
  // Platform admins pass the membership check; they still act only in the company they selected.
  if (admin.companyId !== companyId) throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')

  // Only a fixed code goes into the address; the page turns it into plain text.
  let notice: string
  try {
    const outcome = await decideCustomerMatchReviewCase({
      companyId,
      caseId,
      decision: field(formData, 'decision'),
      selectedCustomerId: field(formData, 'selectedCustomerId') || null,
      actorUserId: admin.userId,
      reason: field(formData, 'reason'),
      identityVerified: formData.get('identityVerified') === 'yes',
    })
    notice = `klart=${outcome.decision}`
    if (outcome.customerId) revalidatePath(`/admin/customers/${outcome.customerId}`)
  } catch (error) {
    if (!(error instanceof CustomerMatchReviewError)) throw error
    notice = `fel=${error.code}`
  }

  revalidatePath(PAGE_PATH)
  revalidatePath('/admin/website-applications')
  redirect(`${PAGE_PATH}?${notice}`)
}
