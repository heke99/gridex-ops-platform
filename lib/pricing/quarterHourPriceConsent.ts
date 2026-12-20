// Owner decision 2026-12-20: the separate consent to quarter-hour pricing is
// always collected and sent, and it always appears in the contract documents,
// for every contract whose price or settlement uses quarter-hour (15-minute)
// values, whatever its contract_type.
//
// What the code shows (see the report in quality/audits/samlad-atgardsplan-20261219):
// the customer's price is computed per interval only when the frozen price
// snapshot names an hourly or quarter-hour resolution
// (lib/pricing/spotIntervalResolution.ts, lib/pricing/engine.ts) or the
// contract type is quarter-hour/hourly. A `mixed` contract carries its spot
// leg's resolution in the snapshot (contractPricingVersioning.ts), so a mixed
// contract priced per quarter-hour needs the consent although its type is not
// "dynamic". Fixed, monthly and portfolio contracts are priced per month; their
// metering may be quarter-hour, but the price is not. Since 2025-10-01 an hourly
// price is the mean of four quarter-hour prices (intervalPricing.ts), so hourly
// contracts keep needing the consent as before.
//
// One rule for every channel (online signing link, website, partner API,
// customer portal via its signing link, staff/manual contracts). The database
// repeats it in public.gridex_requires_quarter_hour_price_consent_v1
// (20261219700000); __tests__/quarter-hour-price-consent-*.test.ts pins the parity.
// Pure: safe in client components.
import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'

export type PriceConsentInterval = 'quarter_hour' | 'hour'

const QUARTER_HOUR = new Set(['quarterly', 'quarter_hour', 'quarter-hour', 'quarter', 'pt15m', '15min', '15', 'kvart', 'kvartspris'])
const HOUR = new Set(['hourly', 'hour', 'pt60m', 'pt1h', '60', 'tim', 'timpris'])

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function interval(value: unknown): PriceConsentInterval | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (QUARTER_HOUR.has(text)) return 'quarter_hour'
  if (HOUR.has(text)) return 'hour'
  return null
}

/** The interval a price snapshot prices or settles energy by, when it is hourly or quarter-hour. */
export function priceSnapshotConsentInterval(snapshot: unknown): PriceConsentInterval | null {
  const root = record(snapshot)
  const candidates = [
    root.interval_resolution,
    record(root.pricing).interval_resolution,
    root.spot_interval_resolution,
    root.resolution,
    record(root.production).resolution,
  ]
  const found = candidates.map(interval).filter((value): value is PriceConsentInterval => value !== null)
  if (found.includes('quarter_hour')) return 'quarter_hour'
  return found[0] ?? null
}

export type QuarterHourPriceConsentRequirement =
  | { required: false }
  | { required: true; basis: 'contract_type' | 'price_interval'; interval: PriceConsentInterval | null }

/**
 * Whether signing needs the separate consent. `pricingSnapshots` are every
 * price snapshot the contract is bound to (the contract's own price_snapshot,
 * its price plan version's snapshot_json and its frozen contract price
 * snapshot); any one naming an hourly or quarter-hour interval is enough.
 */
export function quarterHourPriceConsentRequirement(input: {
  contractType: string | null | undefined
  pricingSnapshots?: readonly unknown[] | null
}): QuarterHourPriceConsentRequirement {
  const intervals = (input.pricingSnapshots ?? []).map(priceSnapshotConsentInterval)
  const snapshotInterval = intervals.includes('quarter_hour') ? 'quarter_hour' : intervals.find((value) => value !== null) ?? null
  if (isDynamicPriceContract(input.contractType)) return { required: true, basis: 'contract_type', interval: snapshotInterval }
  if (snapshotInterval) return { required: true, basis: 'price_interval', interval: snapshotInterval }
  return { required: false }
}

export function requiresQuarterHourPriceConsent(input: {
  contractType: string | null | undefined
  pricingSnapshots?: readonly unknown[] | null
}): boolean {
  return quarterHourPriceConsentRequirement(input).required
}

/** Checkbox text on every signing surface (signing link, staff forms). */
export const QUARTER_HOUR_PRICE_CONSENT_LABEL =
  'Jag har tagit del av informationen om riskerna och samtycker särskilt till ett avtal med kvartspris (dynamiskt elpris).'

/** Heading of the consent on the signing page and in the documents. */
export const QUARTER_HOUR_PRICE_CONSENT_HEADING = 'Samtycke till kvartspris (dynamiskt elpris)'
