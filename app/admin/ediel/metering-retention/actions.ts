'use server'

// SV.09. Bolaget är det valda bolaget. Databasen prövar behörigheten igen och skriver revisionsloggen.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { MeteringRetentionError, retentionErrorCode, setFiscalYearEnd } from '@/lib/gdpr/meteringRetention'

const PATH = '/admin/ediel/metering-retention'
const WRITE = { allOf: [BILLING_SETTINGS_PERMISSION] }

export async function saveFiscalYearEndAction(form: FormData): Promise<void> {
  let query = 'ok=1'
  try {
    const selected = await requireAdminActionAccess(WRITE)
    if (!selected.companyId) throw new MeteringRetentionError('company_fiscal_year_end_forbidden')
    const { userId } = await requireCompanyOperationalActionAccess(selected.companyId, WRITE)
    const value = form.get('fiscal_year_end')
    const remove = form.get('intent') === 'remove'
    if (!remove && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))) throw new MeteringRetentionError('company_fiscal_year_end_invalid')
    await setFiscalYearEnd({ companyId: selected.companyId, actorUserId: userId, fiscalYearEnd: remove ? null : String(value) })
    if (remove) query = 'ok=removed'
  } catch (error) {
    query = `error=${error instanceof Error && error.message === 'Forbidden' ? 'company_fiscal_year_end_forbidden' : retentionErrorCode(error)}`
  }
  revalidatePath(PATH)
  redirect(`${PATH}?${query}`)
}
