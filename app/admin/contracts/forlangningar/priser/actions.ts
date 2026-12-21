'use server'

// QB23 renewal pricing (owner decision 2026-12-20): the company's choice of the price after a
// fixed-price contract's binding end, and the owner's default. Every action checks the actor for
// the company it changes; the database functions check the scope, pricing.write (choice) and the
// owner (settings) again, and audit every change.
import { redirect } from 'next/navigation'
import { requireCompanyOperationalActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
import { RENEWAL_PRICE_BLOCKED_LABELS, type RenewalPriceChoice } from '@/lib/contract-renewals/renewalPrice'
import { chooseRenewalPrice, lockRenewalPrice, updateRenewalPriceSettings } from '@/lib/contract-renewals/renewalPriceDb'
import { closeRenewalPriceTasks, renewalPriceTaskId } from '@/lib/contract-renewals/renewalPriceRunner'
import { userFacingMessage } from '@/lib/http/userMessage'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/contracts/forlangningar/priser'
/** Choosing a customer's price: read the contract and write prices. */
const CHOICE_PERMISSION = { allOf: ['contracts.read', 'pricing.write'] }

class PriceActionError extends Error {}

const text = (formData: FormData, key: string) => {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function target(companyId: string, status: 'ok' | 'error', message: string, anchor = '') {
  const company = isUuid(companyId) ? `company=${companyId}&` : ''
  return `${PAGE}?${company}status=${status}&message=${encodeURIComponent(message)}${anchor}`
}

const KNOWN_DB_ERRORS: Record<string, string> = {
  contract_renewal_price_permission_required: 'Du saknar behörighet att ändra priser i bolaget.',
  contract_renewal_price_contract_not_eligible: 'Avtalet förlängs inte längre med fast pris.',
  contract_renewal_price_effective_date_mismatch: 'Bindningstidens slut har ändrats. Ladda om sidan.',
  contract_renewal_price_locked: 'Priset är redan låst och kan inte ändras här.',
  contract_renewal_price_cancelled: 'Prisvalet är avbrutet eftersom avtalet inte längre förlängs med fast pris.',
  contract_renewal_price_notice_deadline_passed: 'Priset kan inte väljas: kunden måste få besked om ett nytt pris senast 60 dagar före bindningstidens slut och den dagen har passerat. Inget pris har ändrats.',
  contract_renewal_price_notice_sent_without_price: 'Priset kan inte väljas: kunden har redan fått beskedet inför bindningstidens slut utan det här priset. Inget pris har ändrats.',
  contract_renewal_price_choice_invalid: 'Välj nya priser eller en fastprisprodukt.',
  contract_renewal_price_fixed_price_invalid: 'Ange elpriset i öre/kWh, större än 0 och högst 1 000.',
  contract_renewal_price_monthly_fee_invalid: 'Ange månadsavgiften i kronor, 0–10 000.',
  contract_renewal_price_area_product_unavailable: 'Produkten har inget aktivt pris för avtalets elområde och kundtyp.',
  contract_renewal_settings_owner_required: 'Bara bolagets ägare kan ändra standardvalet.',
  contract_renewal_settings_price_option_invalid: 'Välj en aktiv, publicerad fastprisprodukt i bolaget.',
  contract_renewal_settings_choice_lead_days_invalid: 'Bolaget påminns 14–60 dagar före kundbeskedet.',
  contract_renewal_settings_company_not_operational: 'Bolaget är inte aktivt.',
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof PriceActionError) return error.message
  return userFacingMessage(error, { context: 'contract_renewal_price_action', fallback, known: KNOWN_DB_ERRORS })
}

/** A decimal with a comma or a point and at most four decimals; null when empty. */
function decimal(value: string, label: string): number | null {
  if (value === '') return null
  const normalized = value.replace(/\s/g, '').replace(',', '.')
  if (!/^\d{1,5}(\.\d{1,4})?$/.test(normalized)) throw new PriceActionError(`Ange ${label} som ett tal.`)
  return Number(normalized)
}

export async function chooseRenewalPriceAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new PriceActionError('Välj bolag.')
    const actor = await requireCompanyOperationalActionAccess(companyId, CHOICE_PERMISSION)
    const contractId = text(formData, 'contract_id')
    const effectiveOn = text(formData, 'effective_on')
    const choice = text(formData, 'choice')
    if (!isUuid(contractId) || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn) || (choice !== 'new_prices' && choice !== 'area_product')) {
      throw new PriceActionError('Välj avtal och prisval.')
    }
    const priceOptionId = text(formData, 'price_option_id')
    if (choice === 'area_product' && priceOptionId !== '' && !isUuid(priceOptionId)) throw new PriceActionError('Välj produkt.')
    const today = currentStockholmCalendarDate()
    const decided = await chooseRenewalPrice({
      companyId, actorUserId: actor.userId, contractId, effectiveOn, choice: choice as RenewalPriceChoice,
      fixedPriceOrePerKwh: choice === 'new_prices' ? decimal(text(formData, 'fixed_price_ore_per_kwh'), 'elpriset') : null,
      monthlyFeeSek: choice === 'new_prices' ? decimal(text(formData, 'monthly_fee_sek'), 'månadsavgiften') : null,
      priceOptionId: choice === 'area_product' && priceOptionId ? priceOptionId : null,
      today,
    })
    // From the lock day (or for a blocked decision) the choice is locked at once, so billing and
    // the customer notice can use it; before that the daily step locks it on the lock day.
    let locked = false
    if (today >= decided.lock_on) {
      const result = await lockRenewalPrice({ companyId, contractId, effectiveOn, today, actorUserId: actor.userId,
        blockingTaskId: renewalPriceTaskId('blocked', companyId, contractId, effectiveOn) })
      locked = result.status === 'locked'
      if (locked) {
        await closeRenewalPriceTasks(companyId, [
          renewalPriceTaskId('choice', companyId, contractId, effectiveOn),
          renewalPriceTaskId('blocked', companyId, contractId, effectiveOn),
        ], actor.userId)
      } else {
        throw new PriceActionError(result.blocked_reason
          ? `Valet är sparat men priset kunde inte låsas: ${RENEWAL_PRICE_BLOCKED_LABELS[result.blocked_reason]}.`
          : 'Valet är sparat men priset kunde inte låsas. Se orsaken i listan.')
      }
    }
    destination = target(companyId, 'ok', locked
      ? `Priset är valt och låst. Det gäller från bindningstidens slut om kunden får beskedet med priset senast ${swedishLongDate(addCalendarDays(effectiveOn, -60))}. Kontrollera utskicket under Förlängningar.`
      : 'Priset är valt. Det låses när kundbeskedet förbereds.')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Prisvalet kunde inte sparas.'))
  }
  redirect(destination)
}

export async function updateRenewalPriceSettingsAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new PriceActionError('Välj bolag.')
    // Company settings: an admin membership here, and the database requires the owner.
    const actor = await requireCompanyScopedActionAccess(companyId)
    const optionId = text(formData, 'renewal_price_option_id')
    const leadDays = text(formData, 'renewal_choice_lead_days')
    if ((optionId !== '' && !isUuid(optionId)) || !/^\d{1,2}$/.test(leadDays)) throw new PriceActionError('Välj produkt och ange dagar som heltal.')
    await updateRenewalPriceSettings({ companyId, actorUserId: actor.userId, priceOptionId: optionId || null, choiceLeadDays: Number(leadDays) })
    destination = target(companyId, 'ok', 'Standardvalet är sparat.', '#standard')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Standardvalet kunde inte sparas.'), '#standard')
  }
  redirect(destination)
}
