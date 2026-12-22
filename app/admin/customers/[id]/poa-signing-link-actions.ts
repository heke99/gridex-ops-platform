'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { createAndSendPoaSigningLink, revokePoaSigningLink } from '@/lib/customers/poaSigningLink'
import { POA_SIGNING_LINK_PERMISSIONS } from '@/lib/customers/poaSigningLinkAdmin'
import { PoaSigningLinkInputError } from '@/lib/customers/poaSigningLinkModel'
import { poaValidityInputFromForm } from '@/lib/customers/poaValidity'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'

export type PoaSigningLinkActionState = { status: 'idle' | 'success' | 'error'; message: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** The acting user, authorised for poa.write and customers.read in the
 * company the customer belongs to. Another company's customer is refused. */
async function authorize(customerId: string) {
  if (!UUID.test(customerId)) throw new PoaSigningLinkInputError('Kunden hittades inte.')
  const base = await requireAdminActionAccess(POA_SIGNING_LINK_PERMISSIONS)
  const scope = await resolveAdminTenantReadScope(base)
  if (!scope.companyId) throw new PoaSigningLinkInputError('Välj ett bolag innan du skickar en fullmaktslänk.')
  const guard = await requireCompanyOperationalActionAccess(scope.companyId, POA_SIGNING_LINK_PERMISSIONS)
  const customer = await tenantSelect(scope.companyId, 'customers', 'id').eq('id', customerId).maybeSingle()
  if (customer.error) throw customer.error
  if (!customer.data) throw new PoaSigningLinkInputError('Kunden hittades inte.')
  // R19. The link and the answer carry the customer's name and address.
  if (await protectedCustomerAccess({ companyId: scope.companyId, actorUserId: guard.userId, customerId, subject: 'power_of_attorney' }) === 'denied') {
    throw new PoaSigningLinkInputError(RESTRICTED_CUSTOMER_MESSAGE)
  }
  return { companyId: scope.companyId, userId: guard.userId }
}

function errorState(error: unknown): PoaSigningLinkActionState {
  if (error instanceof PoaSigningLinkInputError) return { status: 'error', message: error.message }
  if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
    return { status: 'error', message: 'Du saknar behörighet att skicka fullmaktslänkar.' }
  }
  return { status: 'error', message: 'Fullmaktslänken kunde inte skapas. Läs om kundkortet och försök igen.' }
}

export async function startPoaSigningLinkAction(
  _previous: PoaSigningLinkActionState,
  formData: FormData,
): Promise<PoaSigningLinkActionState> {
  const customerId = field(formData, 'customer_id')
  try {
    const { companyId, userId } = await authorize(customerId)
    const contractId = field(formData, 'contract_id')
    if (!UUID.test(contractId)) throw new PoaSigningLinkInputError('Välj avtalet fullmakten gäller.')
    const representativeName = field(formData, 'representative_name')
    const result = await createAndSendPoaSigningLink({
      companyId, customerId, contractId, actorUserId: userId,
      recipientEmail: field(formData, 'recipient_email') || null,
      representative: representativeName ? {
        name: representativeName,
        role: field(formData, 'representative_role'),
        email: field(formData, 'representative_email'),
        personalNumber: field(formData, 'representative_personal_number') || null,
      } : null,
      // Validated and frozen in the link terms by the server and the database.
      validity: poaValidityInputFromForm(formData),
    })
    revalidatePath(`/admin/customers/${customerId}`)
    return result.delivery === 'sent'
      ? { status: 'success', message: `Fullmaktslänken är skickad till ${result.recipientEmail}.` }
      : { status: 'error', message: `Länken skapades men e-postmeddelandet kunde inte köas till ${result.recipientEmail}. Kontrollera utskicksinställningarna och skicka en ny länk.` }
  } catch (error) {
    return errorState(error)
  }
}

export async function revokePoaSigningLinkAction(
  _previous: PoaSigningLinkActionState,
  formData: FormData,
): Promise<PoaSigningLinkActionState> {
  const customerId = field(formData, 'customer_id')
  try {
    const { companyId, userId } = await authorize(customerId)
    const linkId = field(formData, 'link_id')
    if (!UUID.test(linkId)) throw new PoaSigningLinkInputError('Länken hittades inte.')
    await revokePoaSigningLink({ companyId, linkId, actorUserId: userId, reason: field(formData, 'reason') || 'Återkallad av handläggare' })
    revalidatePath(`/admin/customers/${customerId}`)
    return { status: 'success', message: 'Länken är återkallad och kan inte längre användas.' }
  } catch (error) {
    return errorState(error)
  }
}
