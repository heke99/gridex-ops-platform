import { supabaseService } from '@/lib/supabase/service'
import { MANDATE_STEPS, productionSettingsErrorText, readCompensationSettings, readProductionSettings, type TermKind } from './companySettings'
import { oreFromKronor } from './oreText'
import { priceModelFromForm } from './priceModel'
import { positiveInteger, selfBillingError } from './selfBilling'

/** Bolagets egna val för produktion. Den som anropar har redan prövat vem som är inloggad och vilket bolag som gäller.
 * Databasen prövar båda en gång till. Svaret är null när allt är sparat, annars en text för sidan. */
export type SettingsActor = { companyId: string; actorUserId: string }
const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const refused = (message: string, details?: string) => productionSettingsErrorText({ message, details })
const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

async function write(name: string, args: Record<string, unknown>, explain: (error: unknown) => string = productionSettingsErrorText): Promise<string | null> {
  const { error } = await supabaseService.rpc(name as never, args as never)
  return error ? explain(error) : null
}

/** Ombudets uppdrag ändras bara av plattformen. Bolaget behåller det som redan är sparat. */
export async function saveProductionTerms({ companyId, actorUserId }: SettingsActor, form: FormData, mandateFromForm: boolean): Promise<string | null> {
  const kind = text(form, 'kind') as TermKind
  if (kind !== 'receipt_terms' && kind !== 'production_contract') return refused('production_settings_invalid')
  // Without any price field the new version keeps the saved price model.
  const price = priceModelFromForm(form)
  if (price.missing.length > 0) return refused('production_price_model_incomplete', JSON.stringify(price.missing))
  const current = (await readProductionSettings(companyId, actorUserId)).terms[kind]
  const priceModel = price.model ?? current?.price_model ?? null
  // Keep old agreements readable, but never copy their unsupported tariff to a new receipt version.
  if (kind === 'receipt_terms' && priceModel?.negativePrice === 'pay_negative') {
    return 'Välj ett nytt villkor för negativt pris. Äldre avtal behåller sina villkor.'
  }
  const mandate = kind === 'receipt_terms' || !mandateFromForm ? current?.mandate ?? null : text(form, 'agent') !== 'yes' ? null
    : Object.fromEntries(MANDATE_STEPS.map(([step]) => [step, text(form, `mandate_${step}`) === 'included'
      ? { included: true } : { included: false, responsible: text(form, `responsible_${step}`) }]))
  return write('ediel_save_production_terms_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_kind: kind,
    p_terms: {
      noticeScope: text(form, 'notice_scope') || null, notifiedOn: text(form, 'notified_on') || null,
      termsText: text(form, 'terms_text') || null, priceModel,
      originGuaranteesIncluded: text(form, 'origin_guarantees') === 'yes', originGuaranteesTerms: text(form, 'origin_guarantees_terms') || null,
      // F4: databasen tar alltid texten från villkoren för självfakturering när de finns.
      selfBillingTerms: text(form, 'self_billing_terms') || (current?.self_billing_terms ?? null), mandate, validFrom: text(form, 'valid_from') || null,
    } })
}

export async function saveCompensationSettings({ companyId, actorUserId }: SettingsActor, form: FormData): Promise<string | null> {
  const decimal = (key: string) => text(form, key).replace(',', '.') || null
  const confirmedBy = text(form, 'fee_vat_confirmed_by'), confirmedOn = text(form, 'fee_vat_confirmed_on'), percent = decimal('fee_vat_percent')
  let vat: Record<string, string | null> = { feeVatPercent: confirmedBy ? percent : null, feeVatConfirmedBy: confirmedBy || null, feeVatConfirmedOn: confirmedOn || null }
  if (!confirmedBy && !confirmedOn) {
    // A saved confirmation is about one rate. Another rate needs a confirmation of its own.
    const saved = await readCompensationSettings(companyId, actorUserId)
    if (saved.feeVatConfirmedBy && percent !== null) {
      if (Number(percent) !== Number(saved.feeVatPercent)) return refused('compensation_fee_vat_confirmation_required')
      vat = { feeVatPercent: saved.feeVatPercent, feeVatConfirmedBy: saved.feeVatConfirmedBy, feeVatConfirmedOn: saved.feeVatConfirmedOn }
    }
  }
  // The preselected VAT rate is only a proposal. It is saved together with the name of the person who confirmed it.
  return write('ediel_save_compensation_settings_v1', { p_company_id: companyId, p_actor_user_id: actorUserId,
    p_settings: { exemptionWarningDistanceSek: decimal('exemption_warning_distance'), ...vat } })
}

/** F4: samma text sparas i villkoren för självfakturering och i prismodellerna, i en och samma transaktion. */
export async function saveSelfBillingTerms({ companyId, actorUserId }: SettingsActor, form: FormData): Promise<string | null> {
  const termsText = text(form, 'termsText'), approvalMethod = text(form, 'approvalMethod'), approvalInstructions = text(form, 'approvalInstructions')
  const objectionDays = positiveInteger(text(form, 'objectionDays')), objectionInstructions = text(form, 'objectionInstructions')
  if (!companyId || !termsText || !approvalInstructions || !['silent', 'explicit'].includes(approvalMethod) ||
    (approvalMethod === 'silent' && (!objectionDays || !objectionInstructions || text(form, 'objectionFrom') !== 'issuedOn'))) return selfBillingError(new Error('self_billing_settings_invalid'))
  const change = { noticeScope: text(form, 'notice_scope') || null, notifiedOn: text(form, 'notified_on') || null, validFrom: text(form, 'valid_from') || null }
  return write('ediel_save_self_billing_terms_v1', { p_company_id: companyId, p_actor_user_id: actorUserId,
    p_settings: { termsText, approvalMethod, approvalInstructions, ...(approvalMethod === 'silent' ? { objectionDays, objectionInstructions, objectionFrom: 'issuedOn' } : {}) },
    p_change: change.noticeScope || change.notifiedOn || change.validFrom ? change : null,
  }, error => {
    const message = (error as { message?: string }).message ?? ''
    return message.startsWith('production_notice_') ? refused(message) : selfBillingError(new Error(message))
  })
}

export async function saveSettlementSettings({ companyId, actorUserId }: SettingsActor, form: FormData): Promise<string | null> {
  const mode = text(form, 'mode'), surplus = text(form, 'surplus'), validFrom = text(form, 'valid_from')
  const payOut = mode === 'pay_out' || surplus === 'pay_out'
  if (!['deduct', 'pay_out'].includes(mode) || (mode === 'deduct' && !['next_invoice', 'pay_out'].includes(surplus)) || !day(validFrom)) return refused('production_settings_invalid')
  const minimum = payOut ? oreFromKronor(text(form, 'minimum_payout')) : null, payoutDay = payOut ? positiveInteger(text(form, 'payout_day')) : null
  const accountVerification = payOut ? text(form, 'account_verification') || null : null
  if (payOut && (minimum === null || BigInt(minimum) < BigInt(0) || payoutDay === null || payoutDay > 28 || !accountVerification)) return refused('production_settlement_payout_incomplete')
  return write('ediel_save_production_settlement_settings_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_settings: {
    validFrom, mode, surplus: mode === 'pay_out' ? 'pay_out' : surplus, minimumPayoutOre: minimum, payoutDay, accountVerification, invoiceHeading: text(form, 'invoice_heading') || null,
  } })
}
