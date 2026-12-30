'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { changeZ03Automation, confirmFirstZ03 } from '@/lib/ediel/production/firstZ03Consent'
import { isUuid } from '@/lib/validation/uuid'

async function ownerPage(companyId: string) {
  if (!isUuid(companyId)) throw Error('first_z03_company_required')
  const scope = await requireCompanyScopedActionAccess(companyId, { allOf: ['switching.read','switching.write'] })
  if (scope.isPlatformAdmin) {
    await requirePlatformAdminActionAccess()
    return '/admin/platform/go-live/' + companyId
  }
  if (scope.companyId !== companyId) throw Error('first_z03_access_denied')
  return '/admin/operations/switches'
}

export async function approveFirstZ03Action(companyId: string, bindingId: string, form: FormData) {
  const path = await ownerPage(companyId)
  let saved = false
  try {
    const choices = form.getAll('first_z03')
    const customers = form.getAll('customer_id'), contracts = form.getAll('contract_id')
    await confirmFirstZ03(companyId, bindingId, String(customers[0] ?? '').trim(), String(contracts[0] ?? '').trim(),
      customers.length === 1 && contracts.length === 1 && choices.length === 1 && choices[0] === 'approve')
    saved = true
  } catch {
    // Svaret kan ha försvunnit efter att beslutet sparades. Visa omläst status.
  }
  revalidatePath(path)
  const notice = new URLSearchParams(saved
    ? { status: 'ok', message: 'Ditt beslut om första Z03 är sparat. Inget skickades vid godkännandet.' }
    : { status: 'blocked', message: 'Beslutet kunde inte bekräftas. Kontrollera bolagets aktuella status nedan.' })
  redirect(path + '?' + notice.toString() + '#forsta-z03')
}

export async function changeZ03AutomationAction(companyId: string, bindingId: string, version: string, enable: boolean, form: FormData) {
  const path = await ownerPage(companyId)
  let saved = false
  try {
    const choices = form.getAll('automation')
    if (choices.length === 1 && choices[0] === (enable ? 'on' : 'off')) {
      await changeZ03Automation(companyId, bindingId, version, enable)
      saved = true
    }
  } catch {
    // Read the company setting again. Never retry a write with an uncertain result.
  }
  revalidatePath(path)
  const notice = new URLSearchParams(saved
    ? { status: 'ok', message: 'Inställningen sparades för bolaget. Inga meddelanden skickades av ändringen.' }
    : { status: 'blocked', message: 'Ändringen kunde inte bekräftas. Kontrollera bolagets inställning på nytt.' })
  redirect(path + '?' + notice.toString() + '#forsta-z03')
}
