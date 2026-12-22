// QB23 renewal pricing (owner decision 2026-12-20): an expired fixed price must not continue.
// Pure: no database, no clock. The decision rows are those of migration 20261222820000
// (contract_renewal_price_decisions).
//
// Timing per contract (E = binding end, the first day after the binding; L = the company's notice
// lead days; R = the company's choice lead days):
//   reminderOn  = E - L - R   the company is reminded with the two choices;
//   choiceDueBy = E - L - 1   the last day of the company's choice;
//   lockOn      = E - L       the default applies (or the decision is blocked), the price is locked
//                             and the successor price version is written; the customer notice of
//                             the same run states the locked price.
//   lastChoiceOn              the last day a price may be locked: the customer notice must be sent
//                             that day at the latest, with the price (the earlier of two calendar
//                             months and 60 days before E, lib/contract-renewals/noticeDeadline.ts).
//                             After it, or when the notice was sent without exactly this price, the
//                             decision is blocked and no new price applies.
// F2 (owner decision 2026-12-22): the company may also choose the variable monthly price, when the
// contract the customer signed says so (renewalPermission.ts); never an hourly or quarterly price.
// From E, a customer who was not told in time keeps the old price if the signed text says so.
// A mixed contract with a fixed share follows the same rule for that share only: a new fixed price or
// the monthly spot price. Its shares, markup and monthly fee never change (mixed_share_terms).
// The customer notice is never sent with an unknown price: without a locked decision a renewing
// fixed-price contract's notice facts carry 'renewal_price_unresolved' (lib/contract-renewals/facts.ts).

import { contractDocumentMixShares } from '@/lib/customer-contracts/documentProduct'
import { RENEWAL_NOTICE_RULE } from './noticeDeadline'

export type RenewalPriceStatus = 'awaiting_company' | 'decided' | 'locked' | 'blocked' | 'cancelled'
export type RenewalPriceChoice = 'new_prices' | 'area_product' | 'variable_monthly'
/** What the company's default gives a contract without its own choice. */
export type RenewalDefaultKind = 'fixed' | 'variable_monthly'
export type RenewalPriceDecidedBy = 'company' | 'default_settings' | 'default_area_product'
export type RenewalPriceBlockedReason =
  | 'no_default_price'
  | 'area_product_ambiguous'
  | 'price_area_unknown'
  | 'notice_sent_without_price'
  | 'notice_deadline_passed'
  | 'invoiced_after_effective_date'
  | 'price_version_after_effective_date_exists'
  | 'price_change_reason_missing'
  | 'variable_not_in_contract'
  | 'no_default_variable_product'
  | 'variable_product_ambiguous'
  | 'variable_product_unsupported'
  | 'mixed_share_choice_required'

type Numeric = number | string | null

/** The mix as the customer has it: the choice concerns the fixed share, everything else is copied. */
export type MixedShareTerms = { fixed_weight_percent: number; spot_weight_percent: number; price_components?: unknown }

/** The block reasons that come from the customer notice: a new choice cannot resolve them. */
export type RenewalPriceNoticeBlock = Extract<RenewalPriceBlockedReason, 'notice_sent_without_price' | 'notice_deadline_passed'>

export function isRenewalPriceNoticeBlock(reason: RenewalPriceBlockedReason | null | undefined): reason is RenewalPriceNoticeBlock {
  return reason === 'notice_sent_without_price' || reason === 'notice_deadline_passed'
}

/** gridex_get_contract_renewal_price_decision_v1 / the lock and choose functions. */
export type RenewalPriceDecision = {
  id: string
  company_id: string
  customer_id: string
  contract_id: string
  effective_on: string
  price_area: string | null
  status: RenewalPriceStatus
  choice: RenewalPriceChoice | null
  decided_by: RenewalPriceDecidedBy | null
  fixed_price_ore_per_kwh: Numeric
  monthly_fee_sek: Numeric
  price_option_id: string | null
  product_name: string | null
  choice_due_by: string
  lock_on: string
  blocked_reason: RenewalPriceBlockedReason | null
  blocking_task_id: string | null
  reminder_task_id?: string | null
  successor_snapshot_id: string | null
  locked_on: string | null
  /** The reason for the new price as the company stated it; the notice prints it. */
  price_change_reason?: string | null
  /** variable_monthly: the markup and the product's price parts as published when chosen. */
  spot_markup_ore_per_kwh?: Numeric
  variable_terms?: { price_components?: unknown } | null
  mixed_share_terms?: MixedShareTerms | null
  /** The price version that lets the old price continue (the customer was not told in time). */
  continued_snapshot_id?: string | null
  /** The customer notice was sent in time before the binding end with exactly this price. */
  notice_stated?: boolean
}

/** One row of gridex_list_contract_renewal_price_work_v1. */
export type RenewalPriceWorkRow = {
  company_id: string
  customer_id: string
  contract_id: string
  effective_on: string
  reminder_on: string
  choice_due_by: string
  lock_on: string
  price_area: string | null
  customer_type: string
  preferred_option_id: string | null
  contract_name: string | null
  contract_number: string | null
  customer_contract_reference: string | null
  customer_name: string | null
  decision_id: string | null
  decision_status: RenewalPriceStatus | null
  choice: RenewalPriceChoice | null
  decided_by: RenewalPriceDecidedBy | null
  fixed_price_ore_per_kwh: Numeric
  monthly_fee_sek: Numeric
  product_name: string | null
  reminder_sent_at: string | null
  reminder_task_id: string | null
  blocking_task_id: string | null
  blocked_reason: RenewalPriceBlockedReason | null
  locked_on: string | null
  successor_snapshot_id: string | null
  price_change_reason?: string | null
  spot_markup_ore_per_kwh?: Numeric
  variable_terms?: { price_components?: unknown } | null
  continued_snapshot_id?: string | null
  contract_type?: string | null
  mixed_share_terms?: MixedShareTerms | null
  /** The signed contract text allows the variable monthly price after the binding. */
  variable_allowed?: boolean
  default_kind?: RenewalDefaultKind
  /** The last day a price may be locked (noticeDeadline.ts). */
  last_choice_on: string
  notice_status: string | null
  notice_sent_on: string | null
  notice_stated: boolean
  /** Why no price can be chosen or locked today because of the customer notice; null when it can. */
  notice_block: RenewalPriceNoticeBlock | null
}

export type RenewalPriceAction = 'remind' | 'lock' | 'wait'

/**
 * What the daily step does with one work row: before the lock day, remind the company once;
 * from the lock day, lock (choice or default) or retry a blocked decision; otherwise wait.
 */
export function renewalPriceAction(row: Pick<RenewalPriceWorkRow, 'lock_on' | 'reminder_on' | 'decision_status' | 'reminder_sent_at'>,
  today: string): RenewalPriceAction {
  if (row.decision_status === 'locked' || row.decision_status === 'cancelled') return 'wait'
  if (today >= row.lock_on) return 'lock'
  if (today >= row.reminder_on && !row.reminder_sent_at && row.decision_status !== 'decided') return 'remind'
  return 'wait'
}

function numeric(value: Numeric | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const ORE = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 0, maximumFractionDigits: 4 })
const SEK = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

/** The locked price for the customer notice (amounts exkl. moms), or null when it is not locked. */
export type LockedRenewalPrice = {
  kind: 'fixed' | 'variable_monthly'
  productLabel: string
  fixedPriceOrePerKwh: number | null
  spotMarkupOrePerKwh: number | null
  monthlyFeeSek: number | null
  /** One line per price; the notice adds the VAT of the customer type (priceVat.ts). */
  priceLines: string[]
  /** The price area of the average spot price; null for a fixed price. */
  spotPriceArea: string | null
  priceText: string
  changeReason: string | null
}

const VARIABLE_UNITS: Record<string, string> = { ore_per_kwh: 'öre/kWh', sek_per_kwh: 'kr/kWh', sek_month: 'kr/mån', sek_invoice: 'kr/faktura' }

/** The published product's price parts as lines; null when one cannot be read (never a partial price). */
function variablePriceLines(terms: { price_components?: unknown } | null | undefined): string[] | null {
  const components = terms?.price_components
  if (!Array.isArray(components)) return null
  const lines: string[] = []
  for (const raw of components as Array<Record<string, unknown> | null>) {
    const amount = typeof raw?.amount === 'number' && Number.isFinite(raw.amount) ? raw.amount : null
    const unit = VARIABLE_UNITS[String(raw?.unit)]
    const name = typeof raw?.name === 'string' ? raw.name.trim() : ''
    if (amount === null || !unit || !name) return null
    if (amount === 0) continue
    lines.push(`${name}: ${(unit === 'kr/mån' ? SEK : ORE).format(amount)} ${unit}${raw?.vat_applicable === false ? ' momsfri' : ''}`)
  }
  return lines
}

export function lockedRenewalPrice(decision: Pick<RenewalPriceDecision, 'status' | 'fixed_price_ore_per_kwh' | 'monthly_fee_sek' |
  'product_name' | 'choice'> & Partial<Pick<RenewalPriceDecision, 'price_change_reason' | 'spot_markup_ore_per_kwh' | 'variable_terms' | 'price_area' | 'mixed_share_terms'>> |
  null | undefined): LockedRenewalPrice | null {
  if (!decision || decision.status !== 'locked') return null
  const changeReason = text(decision.price_change_reason)
  if (decision.mixed_share_terms) {
    const terms = decision.mixed_share_terms
    const lines = variablePriceLines(terms)
    const area = text(decision.price_area)
    const price = numeric(decision.fixed_price_ore_per_kwh)
    const variable = decision.choice === 'variable_monthly'
    if (!lines || !area || !(terms.fixed_weight_percent > 0) || !(terms.spot_weight_percent > 0) || (!variable && (price === null || price <= 0))) return null
    const share = (weight: number) => `${SEK.format(weight)} %`
    const priceLines = [
      variable ? `den tidigare fasta andelen (${share(terms.fixed_weight_percent)}) får månadens medelspotpris för elområde ${area}`
        : `fast elpris för den fasta andelen (${share(terms.fixed_weight_percent)}): ${ORE.format(price as number)} öre/kWh`,
      `den rörliga andelen (${share(terms.spot_weight_percent)}) har månadens medelspotpris som tidigare`,
      ...lines,
    ]
    return { kind: variable ? 'variable_monthly' : 'fixed', productLabel: 'Mixpris', fixedPriceOrePerKwh: variable ? null : price,
      spotMarkupOrePerKwh: variable ? 0 : null, monthlyFeeSek: null, priceLines, spotPriceArea: variable ? area : null,
      priceText: `Mixpris: ${priceLines.join('; ')}`, changeReason }
  }
  if (decision.choice === 'variable_monthly') {
    const markup = numeric(decision.spot_markup_ore_per_kwh)
    const lines = variablePriceLines(decision.variable_terms)
    const area = text(decision.price_area)
    const productLabel = text(decision.product_name)
    if (markup === null || !lines || !area || !productLabel) return null
    const monthlyFee = numeric(decision.monthly_fee_sek)
    const priceLines = [`månadens medelspotpris för elområde ${area}`, ...lines]
    return { kind: 'variable_monthly', productLabel, fixedPriceOrePerKwh: null, spotMarkupOrePerKwh: markup,
      monthlyFeeSek: monthlyFee !== null && monthlyFee > 0 ? monthlyFee : null, priceLines, spotPriceArea: area,
      priceText: `${productLabel}: ${priceLines.join('; ')}`, changeReason }
  }
  const price = numeric(decision.fixed_price_ore_per_kwh)
  if (price === null || price <= 0) return null
  const fee = numeric(decision.monthly_fee_sek)
  const productLabel = decision.choice === 'area_product' && decision.product_name?.trim() ? decision.product_name.trim() : 'Fast elpris'
  const parts = [`fast elpris ${ORE.format(price)} öre/kWh`]
  // The contract promises that the notice states the monthly fee, also when there is none.
  parts.push(fee !== null && fee > 0 ? `månadsavgift ${SEK.format(fee)} kr/mån` : 'ingen månadsavgift')
  return { kind: 'fixed', productLabel, fixedPriceOrePerKwh: price, spotMarkupOrePerKwh: null, monthlyFeeSek: fee !== null && fee > 0 ? fee : null,
    priceLines: parts, spotPriceArea: null, priceText: `${productLabel}: ${parts.join('; ')}`, changeReason }
}

/** A mixed contract with a fixed share, by the price version bound to it. */
export function hasMixedFixedShare(row: { contract_type: string | null; price_snapshot_json?: Record<string, unknown> | null }): boolean {
  return row.contract_type === 'mixed' && (contractDocumentMixShares(row.price_snapshot_json).fixedPercent ?? 0) > 0
}

/** The notice of a renewing contract with a fixed price (or a fixed share) states the price locked for its binding end. */
export function usesRenewalPrice(row: { source: string; contract_type: string | null; price_snapshot_json?: Record<string, unknown> | null }): boolean {
  return row.source === 'renewing' && (row.contract_type === 'fixed' || hasMixedFixedShare(row))
}

/** A sent notice's record of the price it stated; the database compares it with the locked price. */
export function statedRenewalPrice(price: LockedRenewalPrice | null): {
  renewal_price?: ({ fixed_price_ore_per_kwh: number } | { spot_markup_ore_per_kwh: number }) & { monthly_fee_sek: number }
  price_change_reason?: string | null
} {
  if (!price) return {}
  const stated = price.kind === 'variable_monthly' ? { spot_markup_ore_per_kwh: price.spotMarkupOrePerKwh as number }
    : { fixed_price_ore_per_kwh: price.fixedPriceOrePerKwh as number }
  return { renewal_price: { ...stated, monthly_fee_sek: price.monthlyFeeSek ?? 0 }, price_change_reason: price.changeReason }
}

/**
 * The locked price for the notice's binding end, or null (never another binding end's price).
 * The 11 § notice (binding_end_notice) announces it; every other kind (the reminder, the
 * confirmation after the binding end) may only repeat a price that notice already stated.
 */
export async function loadLockedRenewalPrice(
  loader: ((companyId: string, contractId: string) => Promise<RenewalPriceDecision | null>) | undefined,
  row: { source: string; contract_type: string | null; price_snapshot_json?: Record<string, unknown> | null; company_id: string; contract_id: string; term_end_on: string; kind?: string },
): Promise<LockedRenewalPrice | null> {
  if (!usesRenewalPrice(row) || !loader) return null
  const decision = await loader(row.company_id, row.contract_id)
  if (decision && row.kind !== undefined && row.kind !== 'binding_end_notice' && decision.notice_stated !== true) return null
  return decision && decision.company_id === row.company_id && decision.contract_id === row.contract_id &&
    decision.effective_on === row.term_end_on ? lockedRenewalPrice(decision) : null
}

export const RENEWAL_PRICE_BLOCKED_LABELS: Record<RenewalPriceBlockedReason, string> = {
  no_default_price: 'bolaget har ingen aktiv fastprisprodukt för elområdet och inget standardval',
  area_product_ambiguous: 'bolaget har flera fastprisprodukter för elområdet och ingen är vald som standard',
  price_area_unknown: 'avtalets elområde är okänt',
  notice_sent_without_price: 'kunden har redan fått beskedet inför bindningstidens slut utan det här priset, så priset får inte ändras',
  notice_deadline_passed: `sista dagen för att meddela kunden ett nytt pris (${RENEWAL_NOTICE_RULE}) har passerat, så priset får inte ändras`,
  invoiced_after_effective_date: 'perioden efter bindningstidens slut är redan fakturerad',
  price_version_after_effective_date_exists: 'det finns redan en prisversion från bindningstidens slut',
  price_change_reason_missing: 'skälet till det nya priset saknas (ägaren anger det i standardvalet, eller välj pris för avtalet och ange skälet)',
  variable_not_in_contract: 'standardvalet är rörligt månadspris, men avtalet kunden signerade säger inte att priset kan bli rörligt efter bindningstiden',
  no_default_variable_product: 'bolaget har ingen aktiv, publicerad produkt med rörligt månadspris för elområdet',
  variable_product_ambiguous: 'bolaget har flera produkter med rörligt månadspris för elområdet och ingen är vald som standard',
  mixed_share_choice_required: 'mixavtalets fasta andel behöver ett eget val; bolagets fastprisprodukt används inte för mixavtal',
  variable_product_unsupported: 'produkten med rörligt månadspris har en prisdel som inte kan följa med automatiskt (till exempel rabatt, procentavgift eller obligatoriskt tillägg)',
}

export const RENEWAL_PRICE_STATUS_LABELS: Record<RenewalPriceStatus, string> = {
  awaiting_company: 'Väntar på bolagets val',
  decided: 'Valt, låses när kundbeskedet förbereds',
  locked: 'Låst',
  blocked: 'Blockerad',
  cancelled: 'Avbruten',
}

export const RENEWAL_PRICE_DECIDED_BY_LABELS: Record<RenewalPriceDecidedBy, string> = {
  company: 'Bolagets val',
  default_settings: 'Standard: bolagets inställning',
  default_area_product: 'Standard: bolagets fastprisprodukt för elområdet',
}

// ---- Billing: the renewal successor price version ------------------------------------------
//
// The lock writes the successor (source 'contract_renewal_price_v1', valid_from = E, valid_to
// open) without changing the earlier version, which is immutable and keeps valid_to open. For a
// billing segment the earlier version therefore stops pricing at E: its effective end is E - 1.
// This adjusts the in-memory validity only; the database rows and their ids are unchanged (the billing
// price-timeline check makes the same decision from the rows, gridex_billing_source.renewal_price_applies_v1).

export const RENEWAL_PRICE_SNAPSHOT_SOURCE = 'contract_renewal_price_v1'
// F2: the version that keeps the old price from E when the customer was not told in time
// (gridex_continue_contract_old_price_v1; written only when the signed text says so). It replaces a
// renewal successor of the same end. valid_from is E, or E - 1 when the successor already has E (one
// version per contract and day); effective_on in snapshot_json is always E.
export const OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE = 'contract_old_price_continued_v1'
// The price after a notice about changed terms, approved by staff (gridex_apply_terms_change_price_v1, 20261222996400).
// It takes over from every version that began earlier, as a renewal version does.
export const TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE = 'contract_terms_change_price_v1'

type SnapshotLike = Record<string, unknown>

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function previousDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

function isRenewalSuccessor(snapshot: SnapshotLike): boolean {
  const json = snapshot.snapshot_json && typeof snapshot.snapshot_json === 'object' ? snapshot.snapshot_json as SnapshotLike : {}
  return snapshot.source === RENEWAL_PRICE_SNAPSHOT_SOURCE && snapshot.valid_to == null &&
    /^\d{4}-\d{2}-\d{2}$/.test(text(snapshot.valid_from) ?? '') && text(json.renewal_decision_id) !== null
}

/** The day a continued old price takes over, or null when the row is not one. */
function continuedFrom(snapshot: SnapshotLike): string | null {
  if (snapshot.source !== OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE || snapshot.valid_to != null) return null
  const json = snapshot.snapshot_json && typeof snapshot.snapshot_json === 'object' ? snapshot.snapshot_json as SnapshotLike : {}
  const from = text(json.effective_on)
  const validFrom = text(snapshot.valid_from)
  return text(json.renewal_decision_id) !== null && from && /^\d{4}-\d{2}-\d{2}$/.test(from) &&
    (validFrom === from || validFrom === previousDay(from)) ? from : null
}

/**
 * The price versions as billing applies them to a segment that starts on firstDate: when exactly
 * one renewal successor is loaded, every earlier version ends the day before the successor's
 * first day, and a version that then ends before the segment is left out. Anything else (no
 * successor, or more than one) is returned unchanged, so the engine's own checks decide.
 * A continued old price takes the successor's place from its effective day. Loaded with valid_from
 * the day before, without that day's successor, the segment ends before the binding end: it is
 * then left out and the earlier version prices the whole segment.
 */
export function renewalEffectivePriceVersions<T extends SnapshotLike>(snapshots: readonly T[], firstDate: string): T[] {
  const changes = snapshots.filter(isTermsChangePrice)
    .sort((left, right) => String(left.valid_from).localeCompare(String(right.valid_from)))
  return changes.reduce<T[]>((versions, change) => endedBy(versions, change, String(change.valid_from), firstDate),
    withoutTermsChanges(snapshots.filter((snapshot) => !isTermsChangePrice(snapshot)), firstDate))
}

function isTermsChangePrice(snapshot: SnapshotLike): boolean {
  return snapshot.source === TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE && snapshot.valid_to == null &&
    /^\d{4}-\d{2}-\d{2}$/.test(text(snapshot.valid_from) ?? '')
}

function withoutTermsChanges<T extends SnapshotLike>(snapshots: readonly T[], firstDate: string): T[] {
  const successors = snapshots.filter(isRenewalSuccessor)
  const continued = snapshots.filter((snapshot) => continuedFrom(snapshot) !== null)
  if (continued.length === 1 && successors.length <= 1) {
    const from = continuedFrom(continued[0]) as string
    const others = snapshots.filter((snapshot) => snapshot !== continued[0] && snapshot !== successors[0])
    if (successors.length === 1 && successors[0].valid_from !== from) return [...snapshots]
    if (successors.length === 0 && continued[0].valid_from !== from) return others
    return endedBy(others, { ...continued[0], valid_from: from }, from, firstDate)
  }
  if (successors.length !== 1) return [...snapshots]
  const from = text(successors[0].valid_from) as string
  return endedBy(snapshots.filter((snapshot) => snapshot !== successors[0]), successors[0], from, firstDate)
}

/** The other versions, ended the day before `from`, with the successor in its place by date. */
function endedBy<T extends SnapshotLike>(others: readonly T[], successor: T, from: string, firstDate: string): T[] {
  const lastEarlierDay = previousDay(from)
  const earlier: T[] = []
  const later: T[] = []
  for (const snapshot of others) {
    const validFrom = text(snapshot.valid_from)
    if (!validFrom || validFrom >= from) {
      later.push(snapshot)
      continue
    }
    const validTo = text(snapshot.valid_to)
    const end = validTo === null || validTo > lastEarlierDay ? lastEarlierDay : validTo
    if (end < firstDate) continue
    earlier.push(end === validTo ? snapshot : { ...snapshot, valid_to: end })
  }
  return [...earlier, successor, ...later]
}

/** True when the list holds a price after changed terms, or exactly one renewal successor or continued old price (the engine may then split at it). */
export function hasRenewalSuccessor(snapshots: readonly SnapshotLike[]): boolean {
  const continued = snapshots.filter((snapshot) => continuedFrom(snapshot) !== null).length
  const successors = snapshots.filter(isRenewalSuccessor).length
  if (snapshots.some(isTermsChangePrice)) return continued <= 1 && successors <= 1
  return continued === 1 ? successors <= 1 : continued === 0 && successors === 1
}
