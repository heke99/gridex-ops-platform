'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { isPlatformAdminContext, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { CompanyFTaxError, parseCompanyFTaxForm, saveCompanyFTax } from '@/lib/tenant/companyFTax'

export type CompanySenderTaxActionState = { ok: boolean; message: string }

const PAGE_PATH = '/admin/company-settings/avsandare-och-f-skatt'

function companyIdFrom(formData: FormData) {
  return String(formData.get('company_id') ?? '').trim()
}

/**
 * Company settings rights (the same requirement as /admin/company-settings): platform admin, or an
 * admin membership in this company with tenants.invite or users.write. F-1: a company user's
 * permissions were resolved for the selected company only, so the posted company must be that one.
 */
async function requireCompanySettingsWrite(companyId: string) {
  const admin = await requireCompanyScopedActionAccess(companyId, { anyOf: ['tenants.invite', 'users.write'] })
  if (!isPlatformAdminContext(admin) && admin.companyId !== companyId) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }
  return admin
}

function failure(error: unknown, fallback: string): CompanySenderTaxActionState {
  unstable_rethrow(error)
  if (error instanceof CompanyFTaxError) return { ok: false, message: error.message }
  if (error instanceof Error && /behörighet|Forbidden|Unauthorized|pausat/.test(error.message)) {
    return { ok: false, message: 'Du saknar behörighet att ändra bolagets inställningar.' }
  }
  return { ok: false, message: fallback }
}

export async function saveCompanyFTaxAction(
  _state: CompanySenderTaxActionState,
  formData: FormData,
): Promise<CompanySenderTaxActionState> {
  const companyId = companyIdFrom(formData)
  try {
    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    const admin = await requireCompanySettingsWrite(companyId)
    const input = parseCompanyFTaxForm(formData)
    const { before, after } = await saveCompanyFTax(companyId, input)
    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      entityType: 'company',
      entityId: companyId,
      action: 'company_f_tax_updated',
      label: 'F-skatt uppdaterad',
      oldValues: { f_tax_approved: before.approved, f_tax_approved_on: before.approvedOn, f_tax_verification_note: before.note },
      newValues: { f_tax_approved: after.approved, f_tax_approved_on: after.approvedOn, f_tax_verification_note: after.note },
      source: 'company_settings',
    }).catch(() => undefined)
    revalidatePath(PAGE_PATH)
    return {
      ok: true,
      message: after.approved === true ? 'Bolaget är markerat som godkänt för F-skatt.'
        : after.approved === false ? 'Bolaget är markerat som inte godkänt för F-skatt.'
          : 'F-skatt är inte angiven. Capway-anslutningens tidigare inställning används tills vidare.',
    }
  } catch (error) {
    return failure(error, 'F-skatteuppgiften kunde inte sparas.')
  }
}
