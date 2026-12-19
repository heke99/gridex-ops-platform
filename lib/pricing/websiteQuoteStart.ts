// Earliest supply start a website quote shows (samlad åtgärdsplan 13, rad 3v).
//
// The market lead time alone (today + 14) is too early for a consumer who has
// not asked for early start: supply starts no earlier than the day after the
// 14-day withdrawal period's last day (owner decision 2026-12-19; the same
// floor as lib/customer-operations/supplyStartWithdrawalHold.ts). A quote is
// made before signing, so the period is counted as if the customer signs
// today; signing later only moves the date later.
//
// customer_type "business" covers both an AB (no withdrawal right) and a sole
// trader (enskild firma, the same right as a consumer). The quote cannot tell
// them apart, so it gives the market date and says that a sole trader's start
// follows the withdrawal date.
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { withdrawalLastDay } from '@/lib/time/withdrawalDeadline'

export type WebsiteQuoteWithdrawalApplies = 'yes' | 'sole_trader_only'

export type WebsiteQuoteEarliestStart = {
  /** First supply day for this customer type and early-start choice (YYYY-MM-DD). */
  date: string
  basis: 'market_lead_time' | 'withdrawal_period'
  /** The market's earliest switch date (lead time), regardless of the withdrawal period. */
  market_earliest_date: string
  /** Last day of the withdrawal period if the customer signs today. */
  withdrawal_period_last_day: string
  /** First supply day after the withdrawal period; null with an early-start request. */
  withdrawal_earliest_date: string | null
  withdrawal_applies: WebsiteQuoteWithdrawalApplies
  early_start_requested: boolean
  /** Swedish text for the website. */
  note: string
}

function dayAfter(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

export function websiteQuoteEarliestStart(input: {
  customerType: string
  earlyStartRequested?: boolean | null
  now?: Date
  marketLeadDays?: number
}): WebsiteQuoteEarliestStart {
  const now = input.now ?? new Date()
  const today = stockholmDateForInstant(now)
  const earlyStart = input.earlyStartRequested === true
  const market = calculateEarliestSwitchStartDate({ requestType: 'switch', today, marketLeadDays: input.marketLeadDays }).earliestValidStartDate
  const lastDay = withdrawalLastDay({ acceptedAt: now })!
  const withdrawalEarliest = earlyStart ? null : dayAfter(lastDay)
  const consumer = input.customerType === 'private'
  const date = consumer
    ? calculateEarliestSwitchStartDate({ requestType: 'switch', today, marketLeadDays: input.marketLeadDays, withdrawalEarliestStartDate: withdrawalEarliest }).earliestValidStartDate
    : market
  const basis = date !== market ? 'withdrawal_period' : 'market_lead_time'
  const note = consumer
    ? earlyStart
      ? `Du har begärt tidig start. Leveransen kan börja ${date}; ångerrätten på 14 dagar gäller ändå.`
      : `Leveransen börjar tidigast ${date}, dagen efter att ångerfristen på 14 dagar har gått ut, om du inte begär tidig start när du tecknar avtalet.`
    : `Leveransen kan börja ${market}. För en enskild firma gäller ångerrätten på 14 dagar, och utan begäran om tidig start börjar leveransen tidigast ${withdrawalEarliest ?? market}.`
  return {
    date,
    basis,
    market_earliest_date: market,
    withdrawal_period_last_day: lastDay,
    withdrawal_earliest_date: withdrawalEarliest,
    withdrawal_applies: consumer ? 'yes' : 'sole_trader_only',
    early_start_requested: earlyStart,
    note,
  }
}

/** Reads a stored or fresh earliest_start object back for the public projection. */
export function publicWebsiteQuoteEarliestStart(value: unknown): WebsiteQuoteEarliestStart | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const date = (key: string) => typeof row[key] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row[key] as string) ? row[key] as string : null
  const start = date('date')
  const market = date('market_earliest_date')
  const lastDay = date('withdrawal_period_last_day')
  if (!start || !market || !lastDay) return null
  if (row.basis !== 'market_lead_time' && row.basis !== 'withdrawal_period') return null
  if (row.withdrawal_applies !== 'yes' && row.withdrawal_applies !== 'sole_trader_only') return null
  return {
    date: start,
    basis: row.basis,
    market_earliest_date: market,
    withdrawal_period_last_day: lastDay,
    withdrawal_earliest_date: date('withdrawal_earliest_date'),
    withdrawal_applies: row.withdrawal_applies,
    early_start_requested: row.early_start_requested === true,
    note: typeof row.note === 'string' ? row.note : '',
  }
}
