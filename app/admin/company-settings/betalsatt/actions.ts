'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { isPlatformAdminContext, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import {
  CompanyPaymentMethodsError,
  parseCompanyPaymentMethodsForm,
  saveCompanyPaymentMethods,
} from '@/lib/billing/paymentMethods/companySettings'
import { isUuid } from '@/lib/validation/uuid'

export type CompanyPaymentMethodsActionState = { ok: boolean; message: string }

/**
 * Saves the payment methods of the selected company. Same right as the company settings
 * (tenants.invite or users.write, or platform admin); the database checks it again and writes the
 * audit row.
 */
export async function saveCompanyPaymentMethodsAction(
  _state: CompanyPaymentMethodsActionState,
  formData: FormData,
): Promise<CompanyPaymentMethodsActionState> {
  const companyId = String(formData.get('company_id') ?? '').trim()
  try {
    if (!isUuid(companyId)) return { ok: false, message: 'Bolag saknas.' }
    const admin = await requireCompanyScopedActionAccess(companyId, { anyOf: ['tenants.invite', 'users.write'] })
    // F-1: a company user's permissions were resolved for the selected company only.
    if (!isPlatformAdminContext(admin) && admin.companyId !== companyId) {
      return { ok: false, message: 'Du saknar behörighet att ändra bolagets betalsätt.' }
    }
    const input = parseCompanyPaymentMethodsForm(formData)
    const saved = await saveCompanyPaymentMethods({ companyId, actorUserId: admin.userId, ...input })
    revalidatePath('/admin/company-settings/betalsatt')
    revalidatePath('/admin/company-settings/avtalsmallar')
    if (saved.unchanged) return { ok: true, message: 'Betalsätten är oförändrade.' }
    return {
      ok: true,
      message: saved.contractText
        ? `Betalsätten är sparade. Nya avtal skriver: ”${saved.contractText}”.`
        : 'Betalsätten är sparade. Välj minst två innan bolaget tas i drift.',
    }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof CompanyPaymentMethodsError) return { ok: false, message: error.message }
    if (error instanceof Error && /behörighet|Forbidden|Unauthorized|pausat/.test(error.message)) {
      return { ok: false, message: 'Du saknar behörighet att ändra bolagets betalsätt.' }
    }
    return { ok: false, message: 'Betalsätten kunde inte sparas. Försök igen.' }
  }
}
