'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { productionSettingsErrorText } from '@/lib/production/companySettings'
import { saveCompensationSettings, saveProductionTerms } from '@/lib/production/settingsCommands'
import { supabaseService } from '@/lib/supabase/service'

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

/** write svarar med en text när något inte sparades, annars null. */
async function save(companyId: string, success: string, write: () => Promise<string | null>): Promise<never> {
  const problem = await write().catch((error: unknown) => productionSettingsErrorText(error))
  if (!problem) revalidatePath(`/admin/companies/${companyId}`)
  redirect(`/admin/companies/${companyId}?${problem ? 'error' : 'success'}=${encodeURIComponent(problem ?? success)}#production`)
}

export async function setProductionOfferAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'company_id'), enabled = text(form, 'enabled')
  const from = text(form, 'valid_from')
  await save(companyId, enabled === 'on' ? `Beslutet är sparat. Nya produktionsavtal är på från ${from}.` : `Beslutet är sparat. Nya produktionsavtal är av från ${from}. Löpande avtal fortsätter.`, async () => {
    const invalid = productionSettingsErrorText({ message: 'production_settings_invalid' })
    if (enabled !== 'on' && enabled !== 'off') return invalid
    let acknowledged: unknown = null
    if (enabled === 'off') {
      if (text(form, 'confirmed') !== 'yes') return invalid
      try { acknowledged = JSON.parse(text(form, 'acknowledged_counts')) } catch { return invalid }
    }
    const { error } = await supabaseService.rpc('ediel_set_production_offer_v1' as never, {
      p_company_id: companyId, p_actor_user_id: admin.userId, p_enabled: enabled === 'on',
      p_valid_from: from || null, p_valid_to: text(form, 'valid_to') || null,
      p_reason: text(form, 'reason'), p_acknowledged: acknowledged,
    } as never)
    return error ? productionSettingsErrorText(error) : null
  })
}

export async function saveProductionTermsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess(), companyId = text(form, 'company_id')
  await save(companyId, 'En ny version av villkoren är sparad.', () => saveProductionTerms({ companyId, actorUserId: admin.userId }, form, true))
}

export async function saveCompensationSettingsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess(), companyId = text(form, 'company_id')
  await save(companyId, 'Inställningarna för ersättning är sparade.', () => saveCompensationSettings({ companyId, actorUserId: admin.userId }, form))
}
