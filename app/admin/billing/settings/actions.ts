'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { BillingSettingsSaveError, saveCompanyBillingSettings, type BillingSettingsSaveErrorCode } from '@/lib/billing/billingSettings'
import {
  BILLING_SETTINGS_PERMISSION,
  parseBillingSettingsForm,
  type BillingSettingsActionState,
} from '@/lib/billing/billingSettingsModel'

const FORBIDDEN = 'Du saknar behörighet att ändra faktureringsinställningar för bolaget.'

const SAVE_ERRORS: Record<BillingSettingsSaveErrorCode, string> = {
  billing_settings_permission_denied: FORBIDDEN,
  billing_settings_revision_conflict: 'Inställningarna har ändrats av någon annan sedan sidan visades. Ladda om sidan och gör ändringen igen.',
  billing_settings_invalid: 'Inställningarna kunde inte valideras. Kontrollera fälten och försök igen.',
  billing_settings_company_not_operational: 'Bolaget är inte i drift. Inställningarna kan inte ändras just nu.',
  billing_settings_save_failed: 'Faktureringsinställningarna kunde inte sparas. Försök igen.',
}

/**
 * Saves the selected company's payment terms and invoice profile. The company comes from the
 * server-validated selection only; the form's expected_company_id just proves the page showed the
 * same company. The native writer re-checks permission, validates, versions and audits.
 */
export async function saveBillingSettingsAction(
  _previous: BillingSettingsActionState,
  formData: FormData,
): Promise<BillingSettingsActionState> {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    actor = await requireAdminActionAccess([BILLING_SETTINGS_PERMISSION])
  } catch {
    return { status: 'error', message: FORBIDDEN }
  }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) return { status: 'error', message: 'Välj ett bolag innan du ändrar faktureringsinställningar.' }
  const shown = formData.getAll('expected_company_id')
  if (shown.length !== 1 || shown[0] !== companyId) {
    return { status: 'error', message: 'Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och kontrollera inställningarna igen.' }
  }
  try {
    await requireCompanyOperationalForWrites(companyId)
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : SAVE_ERRORS.billing_settings_company_not_operational }
  }

  const parsed = parseBillingSettingsForm(formData)
  if (!parsed.ok) return { status: 'error', message: 'Kontrollera de markerade fälten.', fieldErrors: parsed.fieldErrors }

  try {
    const receipt = await saveCompanyBillingSettings({
      companyId,
      actorUserId: actor.userId,
      expectedRevision: parsed.expectedRevision,
      values: parsed.values,
    })
    if (!receipt.changed) return { status: 'unchanged', revision: receipt.revision, message: 'Inga ändringar att spara.' }
    revalidatePath('/admin/billing/settings')
    revalidatePath('/admin/billing')
    return {
      status: 'saved',
      revision: receipt.revision,
      message: `Faktureringsinställningarna sparades (version ${receipt.revision}). De gäller fakturor som bereds från och med nu; redan beredda fakturor behåller sina värden.`,
    }
  } catch (error) {
    const code = error instanceof BillingSettingsSaveError ? error.code : 'billing_settings_save_failed'
    return { status: 'error', message: SAVE_ERRORS[code] }
  }
}
