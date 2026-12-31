'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyScopedActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { changeZ03Automation, confirmFirstZ03 } from '@/lib/ediel/production/firstZ03Consent'
import { isUuid } from '@/lib/validation/uuid'

async function ownerPage(companyId: string) {
  if (!isUuid(companyId)) throw Error('first_z03_company_required')
  const scope = await requireCompanyScopedActionAccess(companyId, { allOf: ['switching.read','switching.write'] })
  if (scope.companyId !== companyId) throw Error('first_z03_access_denied')
  if (scope.isPlatformAdmin) {
    await requirePlatformAdminActionAccess()
    return '/admin/platform/go-live/' + companyId
  }
  return '/admin/operations/switches'
}

export async function approveFirstZ03Action(companyId: string, bindingId: string, form: FormData) {
  const path = await ownerPage(companyId)
  let saved = false
  try {
    const choices = form.getAll('first_z03')
    // Ett val i listan bär både kunden och avtalet. Databasen prövar att de hör ihop i bolaget.
    const picked = form.getAll('contract_choice').map(String)
    const [customerId = '', contractId = ''] = picked.length === 1 ? picked[0].split('/') : []
    await confirmFirstZ03(companyId, bindingId, customerId, contractId, choices.length === 1 && choices[0] === 'approve')
    saved = true
  } catch {
    // Svaret kan ha försvunnit efter att beslutet sparades. Visa omläst status.
  }
  revalidatePath(path)
  redirect(path + '?beslut=' + (saved ? 'anmalan-godkand' : 'anmalan-oklar') + '#forsta-anmalan')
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
  redirect(path + '?beslut=' + (saved ? 'automatik-sparad' : 'automatik-oklar') + '#forsta-anmalan')
}
