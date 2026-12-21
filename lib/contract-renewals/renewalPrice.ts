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
//   lastChoiceOn = E - 60     the last day a price may be locked: the customer notice (12 kap. 11 §)
//                             must be sent that day at the latest, with the price. After it, or when
//                             the notice was sent without exactly this price, the decision is blocked
//                             and no price changes (what then applies is an open owner question).
// The customer notice is never sent with an unknown price: without a locked decision a renewing
// fixed-price contract's notice facts carry 'renewal_price_unresolved' (lib/contract-renewals/facts.ts).

export type RenewalPriceStatus = 'awaiting_company' | 'decided' | 'locked' | 'blocked' | 'cancelled'
export type RenewalPriceChoice = 'new_prices' | 'area_product'
export type RenewalPriceDecidedBy = 'company' | 'default_settings' | 'default_area_product'
export type RenewalPriceBlockedReason =
  | 'no_default_price'
  | 'area_product_ambiguous'
  | 'price_area_unknown'
  | 'notice_sent_without_price'
  | 'notice_deadline_passed'
  | 'invoiced_after_effective_date'
  | 'price_version_after_effective_date_exists'

type Numeric = number | string | null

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
  /** The customer notice was sent at least 60 days before the binding end with exactly this price. */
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
  /** The last day a price may be locked (60 days before the binding end). */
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

/** The locked price as the customer notice prints it (exkl. moms), or null when it is not locked. */
export type LockedRenewalPrice = {
  productLabel: string
  fixedPriceOrePerKwh: number
  monthlyFeeSek: number | null
  priceText: string
}

export function lockedRenewalPrice(decision: Pick<RenewalPriceDecision, 'status' | 'fixed_price_ore_per_kwh' | 'monthly_fee_sek' |
  'product_name' | 'choice'> | null | undefined): LockedRenewalPrice | null {
  if (!decision || decision.status !== 'locked') return null
  const price = numeric(decision.fixed_price_ore_per_kwh)
  if (price === null || price <= 0) return null
  const fee = numeric(decision.monthly_fee_sek)
  const productLabel = decision.choice === 'area_product' && decision.product_name?.trim() ? decision.product_name.trim() : 'Fast elpris'
  const parts = [`fast elpris ${ORE.format(price)} öre/kWh`]
  if (fee !== null && fee > 0) parts.push(`månadsavgift ${SEK.format(fee)} kr/mån`)
  return { productLabel, fixedPriceOrePerKwh: price, monthlyFeeSek: fee !== null && fee > 0 ? fee : null, priceText: `${productLabel}: ${parts.join('; ')}` }
}

/** A renewing fixed-price contract's notice states the price locked for its binding end. */
export function usesRenewalPrice(row: { source: string; contract_type: string | null }): boolean {
  return row.source === 'renewing' && row.contract_type === 'fixed'
}

/** A sent notice's record of the price it stated; the database compares it with the locked price. */
export function statedRenewalPrice(price: LockedRenewalPrice | null): { renewal_price?: { fixed_price_ore_per_kwh: number; monthly_fee_sek: number } } {
  return price ? { renewal_price: { fixed_price_ore_per_kwh: price.fixedPriceOrePerKwh, monthly_fee_sek: price.monthlyFeeSek ?? 0 } } : {}
}

/**
 * The locked price for the notice's binding end, or null (never another binding end's price).
 * The 11 § notice (binding_end_notice) announces it; every other kind (the reminder, the
 * confirmation after the binding end) may only repeat a price that notice already stated.
 */
export async function loadLockedRenewalPrice(
  loader: ((companyId: string, contractId: string) => Promise<RenewalPriceDecision | null>) | undefined,
  row: { source: string; contract_type: string | null; company_id: string; contract_id: string; term_end_on: string; kind?: string },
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
  notice_deadline_passed: 'sista dagen för att meddela kunden ett nytt pris (60 dagar före bindningstidens slut) har passerat, så priset får inte ändras',
  invoiced_after_effective_date: 'perioden efter bindningstidens slut är redan fakturerad',
  price_version_after_effective_date_exists: 'det finns redan en prisversion från bindningstidens slut',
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
  default_settings: 'Standard: bolagets valda förnyelseprodukt',
  default_area_product: 'Standard: bolagets fastprisprodukt för elområdet',
}

// ---- Billing: the renewal successor price version ------------------------------------------
//
// The lock writes the successor (source 'contract_renewal_price_v1', valid_from = E, valid_to
// open) without changing the earlier version, which is immutable and keeps valid_to open. For a
// billing segment the earlier version therefore stops pricing at E: its effective end is E - 1.
// This adjusts the in-memory validity only; the database rows and their ids are unchanged (the
// billing price-timeline check compares the ids of every loaded row).

export const RENEWAL_PRICE_SNAPSHOT_SOURCE = 'contract_renewal_price_v1'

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

/**
 * The price versions as billing applies them to a segment that starts on firstDate: when exactly
 * one renewal successor is loaded, every earlier version ends the day before the successor's
 * first day, and a version that then ends before the segment is left out. Anything else (no
 * successor, or more than one) is returned unchanged, so the engine's own checks decide.
 */
export function renewalEffectivePriceVersions<T extends SnapshotLike>(snapshots: readonly T[], firstDate: string): T[] {
  const successors = snapshots.filter(isRenewalSuccessor)
  if (successors.length !== 1) return [...snapshots]
  const from = text(successors[0].valid_from) as string
  const lastEarlierDay = previousDay(from)
  const result: T[] = []
  for (const snapshot of snapshots) {
    const validFrom = text(snapshot.valid_from)
    if (snapshot === successors[0] || !validFrom || validFrom >= from) {
      result.push(snapshot)
      continue
    }
    const validTo = text(snapshot.valid_to)
    const end = validTo === null || validTo > lastEarlierDay ? lastEarlierDay : validTo
    if (end < firstDate) continue
    result.push(end === validTo ? snapshot : { ...snapshot, valid_to: end })
  }
  return result
}

/** True when the list holds exactly one renewal successor (the engine may then split at it). */
export function hasRenewalSuccessor(snapshots: readonly SnapshotLike[]): boolean {
  return snapshots.filter(isRenewalSuccessor).length === 1
}
