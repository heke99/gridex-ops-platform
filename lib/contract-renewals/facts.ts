// QB23 (owner request 2026-12-20): the facts of a renewal or end notice, built from the
// contract as signed. Pure: no database, no clock.
//
// SFS 2026:1281 12 kap. 11 § (ellagen 9 kap. 15 § before 2027-01-01): the end date and its
// consequences; 15 §: an automatic renewal carries a summary of the main terms; 7 §: switching
// is free for consumers and small businesses; 8 §: a break fee only for a fixed price. 17 §: a
// renewal that follows the contract's own clause is not a change of terms, so nothing here
// changes the contract. Not for a fastkraftsavtal (fixed quantity): no contract type in the
// system is one.
//
// What happens after the binding (owner decision, avtalsmallar-plan 6.2, and the signed contract
// documents, lib/customer-contracts/contractDocumentTerms.ts "Avtalet gäller tills vidare
// med N månader bindningstid"):
// - a renewing contract with a variable price runs on tills vidare with the same product and the
//   same price terms, without a new binding;
// - a renewing fixed-price contract runs on tills vidare without a new binding at the new price
//   locked for its binding end (QB23 renewal pricing, owner decision 2026-12-20: the company's
//   new prices or its fixed-price product for the area, lib/contract-renewals/renewalPrice.ts);
//   without a locked price the notice is not written ('renewal_price_unresolved'), so it is
//   never sent with an unknown price;
// - a fixed-term contract's supply continues after its last day as the follow-on product.
// A stored auto_renew_term_months other than the binding (the store's default) would contradict
// those documents (no new binding period is applied anywhere), so it goes to an operator.
// Prices come only from the frozen snapshot bound to the contract (else the contract's own
// stored price columns) or from the company's follow-on price reference; nothing is invented,
// and every missing fact is a reason, never an empty text.
import type { AgreementSummary } from '@/lib/customer-contracts/agreementSummary'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { contractNoticePeriod, noticePeriodLabel } from '@/lib/customer-contracts/contractTerm'
import { frozenPriceLines } from '@/lib/customer-contracts/customerPriceText'
import { normalizePriceComponent } from '@/lib/pricing/snapshotComponents'
import { customerPriceLine, customerVatSentence, followOnPriceVatStated, noticeCustomerKind, type NoticePriceVat } from './priceVat'
import { hasMixedFixedShare, type LockedRenewalPrice } from './renewalPrice'
import type { ContractNoticeKind, ContractNoticeSource, NoticeCompanyContact } from './types'

export type NoticeFactsReason =
  | 'customer_name_missing'
  | 'contract_reference_missing'
  | 'company_contact_missing'
  | 'contract_type_unsupported'
  | 'binding_unknown'
  | 'renewal_term_conflict'
  | 'follow_on_terms_unknown'
  | 'price_unknown'
  | 'notice_period_unknown'
  | 'renewal_price_unresolved'
  | 'price_change_reason_missing'
  | 'vat_rate_unknown'
  | 'customer_type_unknown'
  | 'follow_on_price_vat_unclear'
  | 'company_phone_missing'
  | 'company_website_missing'
  | 'supply_start_unknown'
  | 'agreement_summary_unavailable'

export type NoticeFacts = {
  termEndOn: string
  termEndDate: string
  priceModel: 'same_terms' | 'follow_on' | 'renewal_price'
  followOnProduct: string | null
  variables: Record<string, string>
}

export type NoticeFactsResult = { ok: true; facts: NoticeFacts } | { ok: false; reasons: NoticeFactsReason[] }

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december']

/** "1 mars 2027" for a Swedish calendar day (YYYY-MM-DD). */
export function swedishLongDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) throw new Error('contract_notice_date_invalid')
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`
}

function nextDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim().replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 ? value as Record<string, unknown> : null
}

const VARIABLE_TYPES: Record<string, string> = {
  variable: 'Rörligt elpris',
  variable_monthly: 'Rörligt elpris (månadspris)',
  variable_spot: 'Rörligt elpris (spotpris)',
  spot: 'Rörligt elpris (spotpris)',
  variable_hourly: 'Rörligt elpris (timpris)',
  hourly_spot: 'Rörligt elpris (timpris)',
  variable_quarterly: 'Rörligt elpris (kvartspris)',
}
const FIXED_TYPES = new Set(['fixed'])

/** The price-model label of a contract type, or null when the notice cannot describe it. */
export function contractTypeLabel(contractType: string | null): string | null {
  if (!contractType) return null
  if (FIXED_TYPES.has(contractType)) return 'Fast elpris'
  return VARIABLE_TYPES[contractType] ?? null
}

/** Items of the summary that describe the signed price; the notice states the price after the end instead. */
const SIGNED_PRICE_ITEMS = new Set(['Pristyp', 'Totalpris', 'Prisets delar', 'Rabatter och engångsbelopp'])

const DISCOUNT = /discount|rabatt/i
const COMPONENT_KEYS = ['price_components_snapshot', 'price_components', 'components']

/** A time-limited discount has ended when the binding ends: it is not a price after the term. */
function withoutDiscounts(snapshot: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...snapshot }
  for (const key of COMPONENT_KEYS) {
    if (!Array.isArray(copy[key])) continue
    copy[key] = (copy[key] as unknown[]).filter((raw) => {
      if (!raw || typeof raw !== 'object') return false
      const row = raw as Record<string, unknown>
      const component = normalizePriceComponent(row)
      const labels = [component?.componentType, component?.calculationType, component?.componentCode, component?.name, row.name]
      return !labels.some((label) => typeof label === 'string' && DISCOUNT.test(label))
    })
  }
  return copy
}

/**
 * The contract's current price lines (exkl. moms), from the snapshot bound to the contract,
 * else the contract's frozen price snapshot, else its stored price columns. [] when unknown.
 */
export function currentPriceLines(row: ContractNoticeSource): string[] {
  const bound = object(row.price_snapshot_json)
  const frozen = object(row.contract_price_snapshot)
  for (const snapshot of [bound, frozen]) {
    if (!snapshot) continue
    const lines = frozenPriceLines(withoutDiscounts(snapshot))
    if (lines.length > 0) return lines
  }
  const columns: Record<string, unknown> = {
    monthly_fee_sek: numeric(row.monthly_fee_sek),
    spot_markup_ore_per_kwh: numeric(row.spot_markup_ore_per_kwh) ?? numeric(row.markup_ore_per_kwh),
    fixed_price_ore_per_kwh: numeric(row.fixed_price_ore_per_kwh),
  }
  return Object.values(columns).some((value) => value !== null) ? frozenPriceLines(columns) : []
}

/** The VAT rate as a fraction (stored as 0.25 or 25), from the frozen price first; null when unknown. */
function vatRate(row: ContractNoticeSource): number | null {
  const stored = numeric(object(row.price_snapshot_json)?.vat_rate) ?? numeric(row.vat_rate)
  const rate = stored !== null && stored > 1 ? stored / 100 : stored
  return rate !== null && rate >= 0 && rate <= 1 ? rate : null
}

/** The customer-facing contact line: only the channels the company has (no phone without one). */
export function noticeContactText(contact: Pick<NoticeCompanyContact, 'email' | 'phone' | 'url'>): string {
  return [
    contact.email ? `e-post ${contact.email}` : null,
    contact.phone ? `telefon ${contact.phone}` : null,
    contact.url ? `webbplats ${contact.url}` : null,
  ].filter(Boolean).join(', ')
}

function monthsLabel(months: number): string {
  return months === 0 ? 'Ingen uppsägningstid' : `${months} ${months === 1 ? 'månad' : 'månader'}`
}

/** The notice's facts for one kind, or every reason it cannot be written. */
export function buildContractNoticeFacts(input: {
  row: ContractNoticeSource
  kind: ContractNoticeKind
  contact: NoticeCompanyContact
  /** Staff confirmed that the contract runs on tills vidare without a new binding (renewal_term_conflict). */
  renewalTermConfirmed?: boolean
  /** The price locked for a renewing fixed-price contract's binding end (null: not locked yet). */
  renewalPrice?: LockedRenewalPrice | null
  /** The contract's statutory summary (lib/customer-contracts/agreementSummaryData.ts); null when it could not be read. */
  agreement: AgreementSummary | null
}): NoticeFactsResult {
  const { row, kind, contact, agreement } = input
  const reasons = new Set<NoticeFactsReason>()
  const fixedTerm = row.source === 'fixed_term' || kind === 'fixed_term_end_notice'
  const afterEnd = kind === 'renewal_confirmation'

  const customerName = text(row.customer_name)
  if (!customerName) reasons.add('customer_name_missing')
  const contractName = text(row.contract_name) ?? 'Elavtal'
  const contractNumber = text(row.contract_number) ?? text(row.customer_contract_reference)
  if (!contractNumber) reasons.add('contract_reference_missing')
  const contactText = noticeContactText(contact)
  if (!contact.email && !contact.phone) reasons.add('company_contact_missing')
  const termEndOn = row.term_end_on
  const termEndDate = swedishLongDate(termEndOn)
  // term_end_on is a fixed term's last day, but a renewing contract's first day after the binding.
  // "Löper ut" names the last bound day, as the agreement does.
  const lastDayText = fixedTerm ? termEndDate : swedishLongDate(lastBindingDay(termEndOn) ?? termEndOn)

  // A mix with a fixed share: only a renewing one, whose fixed share gets a new price at the binding end.
  const mixed = !fixedTerm && hasMixedFixedShare(row)
  const typeLabel = mixed ? 'Mixpris med en fast och en rörlig andel' : contractTypeLabel(row.contract_type)
  const fixedPrice = mixed || (row.contract_type !== null && FIXED_TYPES.has(row.contract_type))
  if (!typeLabel) reasons.add('contract_type_unsupported')
  const bindingMonths = row.binding_months !== null && row.binding_months > 0 ? row.binding_months : null
  if (!fixedTerm && !bindingMonths) reasons.add('binding_unknown')
  if (!fixedTerm && !input.renewalTermConfirmed && row.auto_renew_term_months !== null && bindingMonths !== null &&
    row.auto_renew_term_months !== bindingMonths) {
    reasons.add('renewal_term_conflict')
  }

  // The amounts as this customer type reads them; a private price needs the VAT rate.
  const customerKind = noticeCustomerKind(row.customer_type)
  if (!customerKind) reasons.add('customer_type_unknown')
  const vat: NoticePriceVat | null = customerKind ? { customer: customerKind, rate: vatRate(row) } : null
  const priced = (lines: string[]): string | null => {
    if (!vat) return null
    if (vat.customer === 'private' && vat.rate === null) {
      reasons.add('vat_rate_unknown')
      return null
    }
    return `${lines.map((line) => customerPriceLine(line, vat)).join('; ')}. ${customerVatSentence(vat)}`
  }

  // What follows: the same terms (renewing, variable price), the price locked for the binding end
  // (renewing, fixed price) or the company's follow-on product (fixed term).
  const priceModel: NoticeFacts['priceModel'] = fixedTerm ? 'follow_on' : fixedPrice ? 'renewal_price' : 'same_terms'
  const renewalPrice = priceModel === 'renewal_price' ? input.renewalPrice ?? null : null
  const followOnProduct = text(row.follow_on_product_name)
  const followOnPrice = text(row.follow_on_price_reference)
  const followOnDescription = text(row.follow_on_description)
  let priceAfterTerm: string | null = null
  let noticeLabel: string | null = null
  if (priceModel === 'renewal_price') {
    if (!renewalPrice) reasons.add('renewal_price_unresolved')
    else {
      const vatLabel = customerKind === 'private' ? 'inkl. moms' : 'exkl. moms'
      const text = priced(renewalPrice.priceLines.map((line, index) => renewalPrice.spotPriceArea && index === 0 ? `${line} ${vatLabel}` : line))
      // The notice of a new price states why (ellagen 9 kap. 18 b §); the confirmation repeats only the price.
      if (!afterEnd && !renewalPrice.changeReason) reasons.add('price_change_reason_missing')
      if (text) {
        priceAfterTerm = `${renewalPrice.productLabel}: ${text}` +
          (afterEnd || !renewalPrice.changeReason ? '' : ` Skäl till prisändringen: ${renewalPrice.changeReason}`)
      }
    }
    // The contract runs on with its own notice period; the follow-on setting only when it has none.
    const period = contractNoticePeriod({ noticeDays: row.notice_days, noticeMonths: row.notice_months })
    if (period) noticeLabel = noticePeriodLabel(period)
    else if (row.follow_on_notice_months !== null && row.follow_on_notice_months !== undefined) noticeLabel = monthsLabel(row.follow_on_notice_months)
    else reasons.add('notice_period_unknown')
  } else if (priceModel === 'same_terms') {
    const lines = currentPriceLines(row)
    if (lines.length === 0) reasons.add('price_unknown')
    else {
      const text = priced(lines)
      if (text) priceAfterTerm = `Samma prisvillkor som i dag: ${text}`
    }
    const period = contractNoticePeriod({ noticeDays: row.notice_days, noticeMonths: row.notice_months })
    if (!period) reasons.add('notice_period_unknown')
    else noticeLabel = noticePeriodLabel(period)
  } else {
    if (!followOnProduct || !followOnPrice) reasons.add('follow_on_terms_unknown')
    else if (customerKind && !followOnPriceVatStated(followOnPrice, customerKind)) reasons.add('follow_on_price_vat_unclear')
    else priceAfterTerm = `${followOnProduct}: ${followOnPrice}`
    if (row.follow_on_notice_months === null || row.follow_on_notice_months === undefined) reasons.add('notice_period_unknown')
    else noticeLabel = monthsLabel(row.follow_on_notice_months)
  }
  // The contract summary (EIFS 2024:2 3 kap. 8 §) names the supplier's phone and website and the delivery start.
  const withSummary = kind !== 'term_end_reminder' && kind !== 'fixed_term_end_notice'
  if (withSummary) {
    if (!contact.phone) reasons.add('company_phone_missing')
    if (!contact.url) reasons.add('company_website_missing')
    if (!row.supply_start_on) reasons.add('supply_start_unknown')
    if (!agreement) reasons.add('agreement_summary_unavailable')
  }
  if (reasons.size > 0 || !customerName || !contractNumber || !typeLabel || !priceAfterTerm || !noticeLabel) {
    return { ok: false, reasons: [...reasons] }
  }

  const reference = `${contractName} (${contractNumber})`
  const description = followOnDescription ? ` ${followOnDescription.replace(/\.?$/, '.')}` : ''
  const portal = text(contact.portalUrl)
  let contractForm: string
  let bindingText: string
  let afterTermText: string
  let noticePeriodText: string
  let termEndText: string
  if (fixedTerm) {
    contractForm = `Tidsbestämt avtal med ${typeLabel.charAt(0).toLowerCase()}${typeLabel.slice(1)} som gäller till och med ${termEndDate}.`
    bindingText = bindingMonths ? `${bindingMonths} månader, till och med ${termEndDate}.` : `Till och med ${termEndDate}.`
    afterTermText = `Om du inte väljer ett nytt elavtal fortsätter vi att leverera el till dig från och med ${swedishLongDate(nextDay(termEndOn))} enligt ${followOnProduct}, tills vidare och utan bindningstid.${description}`
    noticePeriodText = `${noticeLabel} för ${followOnProduct}.`
    termEndText = `ditt tidsbestämda elavtal ${reference} gäller till och med ${termEndDate}.`
  } else if (priceModel === 'renewal_price') {
    const product = (renewalPrice as LockedRenewalPrice).productLabel
    const variableAfter = (renewalPrice as LockedRenewalPrice).kind === 'variable_monthly'
    contractForm = `${typeLabel} med ${bindingMonths} månaders bindningstid. Efter bindningstiden gäller avtalet tills vidare med ${variableAfter ? 'rörligt månadspris' : 'ett nytt fast pris'}${mixed ? ' för den fasta andelen' : ''}.`
    bindingText = afterEnd
      ? `${bindingMonths} månader. Bindningstiden löpte ut ${lastDayText}; avtalet har ingen ny bindningstid.`
      : `${bindingMonths} månader. Bindningstiden löper ut ${lastDayText}.`
    afterTermText = afterEnd
      ? `Avtalet gäller nu tills vidare som ${product} med det nya priset, utan ny bindningstid.`
      : `Om du inte säger upp avtalet eller väljer ett annat elavtal fortsätter det att gälla tills vidare från och med ${termEndDate} som ${product} med det nya priset i det här beskedet, utan ny bindningstid. Det tidigare fasta priset gäller inte efter bindningstiden. ${mixed ? 'Andelarna, den rörliga andelens pris, påslaget och månadsavgiften ändras inte. ' : ''}Övriga avtalsvillkor ändras inte.`
    noticePeriodText = afterEnd
      ? `${noticeLabel}. Du kan säga upp avtalet när som helst; det upphör när uppsägningstiden har gått.`
      : `${noticeLabel}. Säger du upp avtalet upphör det när uppsägningstiden har gått, tidigast när bindningstiden löper ut.`
    termEndText = `bindningstiden för ditt elavtal ${reference} löper ut ${lastDayText}.`
  } else {
    const after = priceModel === 'same_terms' ? 'tills vidare' : `tills vidare som ${followOnProduct}`
    contractForm = `${typeLabel} med ${bindingMonths} månaders bindningstid. Efter bindningstiden gäller avtalet ${after}.`
    bindingText = afterEnd
      ? `${bindingMonths} månader. Bindningstiden löpte ut ${lastDayText}; avtalet har ingen ny bindningstid.`
      : `${bindingMonths} månader. Bindningstiden löper ut ${lastDayText}.`
    if (priceModel === 'same_terms') {
      afterTermText = afterEnd
        ? 'Avtalet gäller nu tills vidare med samma elavtal och samma prisvillkor, utan ny bindningstid.'
        : `Om du inte säger upp avtalet fortsätter det att gälla tills vidare från och med ${termEndDate}, med samma elavtal och samma prisvillkor och utan ny bindningstid.`
      noticePeriodText = afterEnd
        ? `${noticeLabel}. Du kan säga upp avtalet när som helst; det upphör när uppsägningstiden har gått.`
        : `${noticeLabel}. Säger du upp avtalet upphör det när uppsägningstiden har gått, tidigast när bindningstiden löper ut.`
    } else {
      afterTermText = afterEnd
        ? `Avtalet gäller nu tills vidare som ${followOnProduct}, utan ny bindningstid.${description}`
        : `Om du inte säger upp avtalet eller väljer ett annat elavtal fortsätter det att gälla tills vidare från och med ${termEndDate} som ${followOnProduct}, utan ny bindningstid.${description}`
      noticePeriodText = `${noticeLabel} för ${followOnProduct}.`
    }
    termEndText = `bindningstiden för ditt elavtal ${reference} löper ut ${lastDayText}.`
  }

  // 12 kap. 8 §: a break fee only for a fixed price, and only before the binding or term ends.
  const breakFee = afterEnd
    ? 'Avtalet har ingen bindningstid längre, så ingen brytavgift tas ut när du säger upp det.'
    : fixedPrice
      ? `Avtalet har fast pris. Säger du upp det före ${termEndDate} kan en brytavgift tas ut enligt avtalsvillkoren; därefter tas ingen brytavgift ut.`
      : 'Avtalet har inget fast pris, så ingen brytavgift tas ut när du säger upp det.'
  const terminationText = [
    priceModel === 'renewal_price' && !afterEnd ? 'Du har rätt att säga upp avtalet om du inte vill ha det nya priset.' : null,
    'Vill du inte fortsätta med avtalet kan du säga upp det eller välja ett annat elavtal, hos oss eller hos en annan elleverantör.',
    `Säg upp avtalet genom att kontakta oss: ${contactText}.`,
    portal ? `Dina avtal finns i kundportalen: ${portal}.` : null,
    'Det är kostnadsfritt för konsumenter och små företag att byta elleverantör.',
    breakFee,
  ].filter(Boolean).join(' ')
  // The statutory summary (EIFS 2024:2 3 kap. 8 §), the one shown at signing and on Mina sidor, one
  // item per line. Its price is the signed one, so the price items and the renewal text give way to
  // what applies after the end.
  const runsOn = fixedTerm ? afterTermText
    : afterEnd ? `Avtalet gäller tills vidare sedan ${termEndDate}, utan ny bindningstid.`
      : `Säger du inte upp avtalet fortsätter det tills vidare från och med ${termEndDate}, utan ny bindningstid.`
  const termsSummary = agreement ? [
    `Elavtal: ${reference}.`,
    ...agreement.items.flatMap((item) => SIGNED_PRICE_ITEMS.has(item.label) ? []
      : item.label === 'Förlängning' ? [`${fixedTerm ? 'Vad som händer sedan' : 'Förlängning'}: ${runsOn}`,
        `Pris ${fixedTerm ? 'efter avtalets slut' : afterEnd ? `från och med ${termEndDate}` : 'efter bindningstiden'}: ${priceAfterTerm}`]
        : [`${item.label}: ${item.lines.map((line) => /[.!?]$/.test(line) ? line : `${line}.`).join(' ')}`]),
    `Dina rättigheter: ${agreement.rights.join(' ')}`,
    portal ? `Avtalet och villkoren finns i kundportalen: ${portal}.` : null,
  ].filter(Boolean).join('\n') : null

  const variables: Record<string, string> = {
    customer_name: customerName,
    company_name: contact.companyName,
    contract_name: contractName,
    contract_number: contractNumber,
    term_end_date: lastDayText,
    term_end_text: termEndText,
    contract_end_date: termEndOn,
    contract_form_text: contractForm,
    binding_text: bindingText,
    after_term_text: afterTermText,
    price_after_term: priceAfterTerm,
    notice_period_text: noticePeriodText,
    termination_text: terminationText,
    customer_service_contact: contactText,
  }
  if (termsSummary) variables.terms_summary_text = termsSummary
  if (contact.email) variables.support_email = contact.email
  if (contact.phone) variables.support_phone = contact.phone
  if (contact.url) variables.support_url = contact.url
  if (portal) variables.portal_url = portal
  return { ok: true, facts: { termEndOn, termEndDate: lastDayText, priceModel, followOnProduct: priceModel === 'follow_on' ? followOnProduct : null, variables } }
}
