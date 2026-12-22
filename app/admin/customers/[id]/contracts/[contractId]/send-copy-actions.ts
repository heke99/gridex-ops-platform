'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { sendSignedContractCopy } from '@/lib/customer-contracts/signedContractCopy'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

// QB23 (avtalsmallar-plan avsnitt 7): "Skicka kopia till kunden" on the
// customer card. The permission is checked in the contract's company
// (contracts.write and an operational membership there); the archived bytes are
// verified and mailed by lib/customer-contracts/signedContractCopy.ts, which
// logs the mail and the audit event. The request key is rendered with the
// button: a double click is one mail, a later click a new one. While the
// company's sender domain is unverified the copy is held and shown as waiting,
// never as sent.

export type SendSignedContractCopyState =
  | { status: 'idle' }
  | { status: 'sent' | 'duplicate' | 'held' | 'refused'; message: string }

const PERMISSION = ['contracts.write']
const FORBIDDEN = 'Du saknar behörighet att skicka en kopia av avtalet.'
const INVALID = 'Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.'
const UNAVAILABLE = 'Kopian kunde inte skickas just nu. Ingen kopia har skickats. Försök igen om en stund.'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

export async function sendSignedContractCopyAction(
  _previous: SendSignedContractCopyState,
  formData: FormData,
): Promise<SendSignedContractCopyState> {
  const customerId = field(formData, 'customer_id')
  const contractId = field(formData, 'customer_contract_id')
  const requestKey = field(formData, 'request_key')
  if (!isUuid(customerId) || !isUuid(contractId) || !isUuid(requestKey)) return { status: 'refused', message: INVALID }

  let companyId: string
  let actorUserId: string
  try {
    const guard = await requireAdminActionAccess(PERMISSION)
    ;({ companyId } = await loadCustomerTenantContext(customerId, guard))
    // Re-resolved in the contract's company: a permission held elsewhere never counts here.
    const scoped = await requireCompanyOperationalActionAccess(companyId, PERMISSION)
    actorUserId = scoped.userId
  } catch (error) {
    unstable_rethrow(error)
    return { status: 'refused', message: FORBIDDEN }
  }

  try {
    // R19. The answer names the customer's address, and the mail carries the agreement.
    if (await protectedCustomerAccess({ companyId, actorUserId, customerId, subject: 'document' }) === 'denied') {
      return { status: 'refused', message: RESTRICTED_CUSTOMER_MESSAGE }
    }
    const result = await sendSignedContractCopy({ companyId, contractId, customerId, source: 'staff_resend', requestKey, actorUserId })
    if (!result.ok) return { status: result.code === 'sender_unverified' ? 'held' : 'refused', message: result.message }
    revalidatePath(`/admin/customers/${customerId}`)
    return result.status === 'duplicate'
      ? { status: 'duplicate', message: `Kopian har redan skickats eller köats till ${result.recipient}. Inget nytt mejl skickades.` }
      : { status: 'sent', message: `En kopia av det signerade avtalet har köats till ${result.recipient}.` }
  } catch (error) {
    unstable_rethrow(error)
    console.error('[signed-contract-copy] staff resend failed', { contractId, error: error instanceof Error ? error.message : String(error) })
    return { status: 'refused', message: UNAVAILABLE }
  }
}
