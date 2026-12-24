'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { MANDATE_STEPS, productionSettingsErrorText, readCompensationSettings, readProductionSettings, type TermKind } from '@/lib/production/companySettings'
import { priceModelFromForm } from '@/lib/production/priceModel'
import { supabaseService } from '@/lib/supabase/service'

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

async function save(companyId: string, success: string, write: () => PromiseLike<{ error: unknown }>): Promise<never> {
  const error = await Promise.resolve().then(write).then(result => result.error, (reason: unknown) => reason ?? new Error('unknown'))
  if (!error) revalidatePath(`/admin/companies/${companyId}`)
  redirect(`/admin/companies/${companyId}?${error ? 'error' : 'success'}=${encodeURIComponent(error ? productionSettingsErrorText(error) : success)}#production`)
}

export async function setProductionOfferAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'company_id'), enabled = text(form, 'enabled')
  const from = text(form, 'valid_from')
  await save(companyId, enabled === 'on' ? `Beslutet är sparat. Nya produktionsavtal är på från ${from}.` : `Beslutet är sparat. Nya produktionsavtal är av från ${from}. Löpande avtal fortsätter.`, async () => {
    const invalid = { error: { message: 'production_settings_invalid' } }
    if (enabled !== 'on' && enabled !== 'off') return invalid
    let acknowledged: unknown = null
    if (enabled === 'off') {
      if (text(form, 'confirmed') !== 'yes') return invalid
      try { acknowledged = JSON.parse(text(form, 'acknowledged_counts')) } catch { return invalid }
    }
    return supabaseService.rpc('ediel_set_production_offer_v1' as never, {
      p_company_id: companyId, p_actor_user_id: admin.userId, p_enabled: enabled === 'on',
      p_valid_from: from || null, p_valid_to: text(form, 'valid_to') || null,
      p_reason: text(form, 'reason'), p_acknowledged: acknowledged,
    } as never)
  })
}

export async function saveProductionTermsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'company_id'), kind = text(form, 'kind') as TermKind
  await save(companyId, 'En ny version av villkoren är sparad.', async () => {
    if (kind !== 'receipt_terms' && kind !== 'production_contract') return { error: { message: 'production_settings_invalid' } }
    // Without any price field the new version keeps the saved price model.
    const price = priceModelFromForm(form)
    if (price.missing.length > 0) return { error: { message: 'production_price_model_incomplete', details: JSON.stringify(price.missing) } }
    const current = (await readProductionSettings(companyId, admin.userId)).terms[kind]
    const mandate = kind === 'receipt_terms' ? current?.mandate ?? null : text(form, 'agent') !== 'yes' ? null
      : Object.fromEntries(MANDATE_STEPS.map(([step]) => [step, text(form, `mandate_${step}`) === 'included'
        ? { included: true } : { included: false, responsible: text(form, `responsible_${step}`) }]))
    return supabaseService.rpc('ediel_save_production_terms_v1' as never, {
      p_company_id: companyId, p_actor_user_id: admin.userId, p_kind: kind,
      p_terms: {
        noticeScope: text(form, 'notice_scope') || null, notifiedOn: text(form, 'notified_on') || null,
        termsText: text(form, 'terms_text') || null, priceModel: price.model ?? current?.price_model ?? null,
        originGuaranteesIncluded: text(form, 'origin_guarantees') === 'yes', originGuaranteesTerms: text(form, 'origin_guarantees_terms') || null,
        selfBillingTerms: text(form, 'self_billing_terms') || null, mandate, validFrom: text(form, 'valid_from') || null,
      },
    } as never)
  })
}

export async function saveCompensationSettingsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(form, 'company_id'), decimal = (key: string) => text(form, key).replace(',', '.') || null
  const confirmedBy = text(form, 'fee_vat_confirmed_by'), confirmedOn = text(form, 'fee_vat_confirmed_on'), percent = decimal('fee_vat_percent')
  await save(companyId, 'Inställningarna för ersättning är sparade.', async () => {
    let vat: Record<string, string | null> = { feeVatPercent: confirmedBy ? percent : null, feeVatConfirmedBy: confirmedBy || null, feeVatConfirmedOn: confirmedOn || null }
    if (!confirmedBy && !confirmedOn) {
      // A saved confirmation is about one rate. Another rate needs a confirmation of its own.
      const saved = await readCompensationSettings(companyId, admin.userId)
      if (saved.feeVatConfirmedBy && percent !== null) {
        if (Number(percent) !== Number(saved.feeVatPercent)) return { error: { message: 'compensation_fee_vat_confirmation_required' } }
        vat = { feeVatPercent: saved.feeVatPercent, feeVatConfirmedBy: saved.feeVatConfirmedBy, feeVatConfirmedOn: saved.feeVatConfirmedOn }
      }
    }
    return supabaseService.rpc('ediel_save_compensation_settings_v1' as never, {
      p_company_id: companyId, p_actor_user_id: admin.userId,
      // The preselected VAT rate is only a proposal. It is saved together with the name of the person who confirmed it.
      p_settings: { exemptionWarningDistanceSek: decimal('exemption_warning_distance'), ...vat },
    } as never)
  })
}
