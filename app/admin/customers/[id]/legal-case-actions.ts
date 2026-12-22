'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { parseEstateDetails, parseEstateNotifiedOn, parseSocialServicesMeasure, parseSocialServicesNotice, StaffLegalCaseError } from '@/lib/customer-legal/staffLegalCaseForm'
import { manageStaffLegalCase, registerEstateCase, registerSocialServicesNotice, socialServicesWarning } from '@/lib/customer-legal/staffLegalCases'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

// J6: staff register and update dödsbo/konkursbo and the notice to the socialnämnd on the customer card.
export type LegalCaseActionState = { status: 'idle' | 'success' | 'error'; message: string }

const PERMISSION = 'masterdata.write'
const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Staff act in their selected company only; a platform admin in the company the card was rendered for. */
async function authorize(form: FormData) {
  const customerId = field(form, 'customer_id'), cardCompanyId = field(form, 'company_id')
  if (!isUuid(customerId) || !isUuid(cardCompanyId)) throw new StaffLegalCaseError('Kunden hittades inte.')
  const scope = await resolveAdminTenantReadScope(await requireAdminActionAccess([PERMISSION]))
  const companyId = scope.companyId ?? (scope.isPlatformAdmin ? cardCompanyId : null)
  if (!companyId || companyId.toLowerCase() !== cardCompanyId.toLowerCase()) throw new StaffLegalCaseError('Kunden hittades inte.')
  const guard = await requireCompanyOperationalActionAccess(companyId, [PERMISSION])
  return { companyId, customerId, actorUserId: guard.userId }
}

async function run(form: FormData, work: (scope: Awaited<ReturnType<typeof authorize>>) => Promise<string>): Promise<LegalCaseActionState> {
  try {
    const scope = await authorize(form)
    const message = await work(scope)
    revalidatePath(`/admin/customers/${scope.customerId}`)
    return { status: 'success', message }
  } catch (error) {
    if (error instanceof StaffLegalCaseError) return { status: 'error', message: error.message }
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return { status: 'error', message: 'Du saknar behörighet att registrera det här.' }
    }
    console.error('customer_legal_case_action_failed', { code: (error as { code?: unknown })?.code ?? null })
    return { status: 'error', message: 'Uppgifterna kunde inte sparas. Läs om kundkortet och försök igen.' }
  }
}

export async function registerEstateCaseAction(_previous: LegalCaseActionState, form: FormData): Promise<LegalCaseActionState> {
  return run(form, async (scope) => {
    await registerEstateCase({ ...scope, notifiedOn: parseEstateNotifiedOn(form), details: parseEstateDetails(form) })
    return 'Ärendet är registrerat. Nya avtal för kunden stoppas tills företrädaren är verifierad och någon annan tar över anläggningen, eller tills ärendet avslutas.'
  })
}

export async function registerSocialServicesNoticeAction(_previous: LegalCaseActionState, form: FormData): Promise<LegalCaseActionState> {
  return run(form, async (scope) => {
    const notice = parseSocialServicesNotice(form)
    await registerSocialServicesNotice({ ...scope, contractId: field(form, 'contract_id'), notice })
    const warning = socialServicesWarning(notice)
    return warning ? `Underrättelsen är registrerad. ${warning}` : 'Underrättelsen är registrerad.'
  })
}

export async function manageLegalCaseAction(_previous: LegalCaseActionState, form: FormData): Promise<LegalCaseActionState> {
  return run(form, async (scope) => {
    const action = field(form, 'case_action'), kind = field(form, 'case_kind'), recordId = field(form, 'record_id')
    if (action === 'close' || action === 'reopen') {
      await manageStaffLegalCase({ ...scope, recordId, change: { action } })
      return action === 'close' ? 'Ärendet är avslutat.' : 'Ärendet är öppet igen.'
    }
    if (action !== 'update' || (kind !== 'estate_case' && kind !== 'social_services_notice')) throw new StaffLegalCaseError('Välj vad du vill göra med ärendet.')
    const changed = await manageStaffLegalCase({ ...scope, recordId,
      change: { action, kind, details: kind === 'estate_case' ? parseEstateDetails(form) : parseSocialServicesMeasure(form) } })
    return changed ? 'Ärendet är uppdaterat.' : 'Inget ändrades.'
  })
}
