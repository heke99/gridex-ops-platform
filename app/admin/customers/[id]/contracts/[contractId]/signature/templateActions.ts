'use server'

/**
 * Plan 20261219 avtalsmallar, step C: staff adjust the values the contract template prints before
 * the signing link is sent. Each change goes through the contract's own update path (see
 * lib/customer-contracts/contractTemplateStaff.ts); this action adds no write of its own except
 * revoking open signing links after the representative changed (their frozen document names the
 * earlier representative).
 */
import { randomUUID } from 'node:crypto'
import { redirect, unstable_rethrow } from 'next/navigation'
import { revalidatePath } from 'next/cache'

import { setContractBusinessRepresentativeAction } from '@/components/admin/customers/contracts/actions'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { getCustomerContractById } from '@/lib/customer-contracts/db'
import {
  CONTRACT_TEMPLATE_EDIT_SOURCES,
  contractTemplateEditable,
  contractTemplateEditForm,
  revokeOpenContractSigningLinks,
} from '@/lib/customer-contracts/contractTemplateStaff'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'
import { saveContractWithFeedbackAction } from './actions'
import { userFacingMessage } from '@/lib/http/userMessage'

function text(value: FormDataEntryValue | null) {
  return typeof value === 'string' ? value.trim() : ''
}

export async function saveContractTemplateFieldsAction(formData: FormData) {
  const customerId = text(formData.get('customer_id'))
  const contractId = text(formData.get('customer_contract_id'))
  if (!isUuid(customerId) || !isUuid(contractId)) throw new Error('Kund eller avtal saknas. Ladda om sidan och försök igen.')
  const base = `/admin/customers/${customerId}/contracts/${contractId}/signature`
  let notice = 'Inga ändringar att spara.'
  try {
    const guard = await requireAdminActionAccess(['contracts.write'])
    const { companyId } = await loadCustomerTenantContext(customerId, guard)
    await assertContractTenant({ companyId, customerId, contractId })
    if (!companyId) throw new Error('Bolag krävs för kundavtalet.')
    const before = await getCustomerContractById(contractId, { companyId })
    if (!before || before.customer_id !== customerId || before.company_id !== companyId) throw new Error('Kundavtalet kunde inte hittas.')
    if (!contractTemplateEditable(before)) throw new Error('Signerade avtal kan inte ändras. Använd avtalsåtgärder.')
    if (text(formData.get('expected_updated_at')) !== before.updated_at) {
      throw new Error('Avtalet har ändrats sedan sidan visades. Ladda om sidan och försök igen.')
    }
    const edits: Record<string, string> = {}
    for (const source of CONTRACT_TEMPLATE_EDIT_SOURCES) {
      if (formData.has(source.name)) edits[source.name] = text(formData.get(source.name))
    }
    const editRequestId = text(formData.get('edit_request_id'))
    const built = contractTemplateEditForm(before, edits, {
      customerId,
      editRequestId: isUuid(editRequestId) ? editRequestId : randomUUID(),
      overrideReason: text(formData.get('override_reason')),
      acknowledgeCurrentTerms: formData.get('acknowledge_current_terms') === 'on',
    })
    if (!built.ok) throw new Error(built.message)
    const saved: string[] = []
    let linksRevoked = false
    if (built.changed.length > 0) {
      const result = await saveContractWithFeedbackAction(built.form)
      if (result.status !== 'saved') throw new Error(result.message)
      linksRevoked = result.signingLinkNeedsRenewal === true
      saved.push(result.pricingRevised ? 'Avtalet har fått en ny prisversion.' : 'Avtalet är uppdaterat.')
    }
    if (formData.has('business_representative_name')) {
      const name = text(formData.get('business_representative_name'))
      const personalNumber = text(formData.get('business_representative_personal_number'))
      if (name !== (before.business_representative_name ?? '') || personalNumber !== (before.business_representative_personal_number ?? '')) {
        const representative = new FormData()
        representative.set('customer_id', customerId)
        representative.set('customer_contract_id', contractId)
        representative.set('business_representative_name', name)
        representative.set('business_representative_personal_number', personalNumber)
        const result = await setContractBusinessRepresentativeAction(representative)
        if (result.status !== 'saved') throw new Error(result.message)
        linksRevoked = (await revokeOpenContractSigningLinks({ companyId, customerId, contractId })) > 0 || linksRevoked
        saved.push('Företrädaren är uppdaterad.')
      }
    }
    if (saved.length > 0) {
      notice = [...saved, linksRevoked ? 'Öppna signeringslänkar har återkallats; skicka en ny länk.' : ''].filter(Boolean).join(' ')
    }
    revalidatePath(base)
  } catch (error) {
    unstable_rethrow(error)
    const message = userFacingMessage(error, { fallback: 'Ändringen kunde inte sparas. Försök igen.', context: 'contract-template-choices' })
    redirect(`${base}?error=${encodeURIComponent(message)}#avtalsmall`)
  }
  redirect(`${base}?notice=${encodeURIComponent(notice)}#avtalsmall`)
}
