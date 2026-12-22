'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { stockholmDayStart } from '@/lib/customers/poaReadiness'
import { applyCompanyLegalChoice, legalChoiceErrorMessage, saveCompanyLegalOriginal } from '@/lib/legal/tenantLegalChoices'

export type LegalChoiceState = { ok: boolean; message: string }

const text = (data: FormData, key: string) => String(data.get(key) ?? '').trim()

export async function applyLegalChoiceAction(companyId: string, _: LegalChoiceState, data: FormData): Promise<LegalChoiceState> {
  const admin = await requirePlatformAdminActionAccess()
  try {
    const validFrom = text(data, 'valid_from')
    const start = validFrom ? stockholmDayStart(validFrom) : null
    if (validFrom && !start) throw new Error('Ange ett giltigt startdatum.')
    const scope = text(data, 'scope')
    const productIds = data.getAll('product_ids').map(String).filter(Boolean)
    if (scope !== 'all' && scope !== 'selected') throw new Error('Välj om texten gäller alla produkter eller bara vissa.')
    if (scope === 'selected' && productIds.length === 0) throw new Error('Välj minst en produkt.')
    if (text(data, 'confirmed') !== 'on') throw new Error('Bekräfta att du har läst den färdiga texten och listan över erbjudanden.')
    const { message } = await applyCompanyLegalChoice({
      companyId,
      moduleKey: text(data, 'module_key'),
      choice: text(data, 'choice'),
      productIds: scope === 'selected' ? productIds : [],
      customerType: text(data, 'customer_type') || null,
      validFrom: start,
      version: text(data, 'version'),
      title: text(data, 'title'),
      body: String(data.get('body') ?? '').trim(),
      baseTemplateVersionId: text(data, 'base_template_version_id') || null,
      originalId: text(data, 'original_id') || null,
      actorUserId: admin.userId,
    })
    revalidatePath(`/admin/companies/${companyId}`, 'layout')
    return { ok: true, message }
  } catch (error) {
    return { ok: false, message: legalChoiceErrorMessage(error, 'Valet kunde inte sparas. Försök igen.') }
  }
}

export async function saveLegalOriginalAction(companyId: string, _: LegalChoiceState, data: FormData): Promise<LegalChoiceState> {
  const admin = await requirePlatformAdminActionAccess()
  try {
    const file = data.get('file')
    if (!(file instanceof File)) throw new Error('Välj en fil.')
    const { message } = await saveCompanyLegalOriginal({
      companyId, file,
      moduleKey: text(data, 'module_key'),
      sender: text(data, 'sender'),
      receivedOn: text(data, 'received_on'),
      mandate: text(data, 'mandate'),
      actorUserId: admin.userId,
    })
    revalidatePath(`/admin/companies/${companyId}/villkor`)
    return { ok: true, message }
  } catch (error) {
    return { ok: false, message: legalChoiceErrorMessage(error, 'Originalet kunde inte sparas. Försök igen.') }
  }
}
