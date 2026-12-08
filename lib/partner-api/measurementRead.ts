import { createHash } from 'node:crypto'
import { ApiInputError } from '@/lib/api/strictRequest'
import { meterValueWithinSupply, readCustomerSupplyWindows, type ConsumptionWindow } from '@/lib/customer-portal/consumptionAccess'

const PAGE_SIZE = 1000
// Allows a 366-day quarter-hour range across the four supported gross/net
// directions, including DST. Bounds also stop a broken backend looping.
const MAX_ROWS = 150_000
const MAX_PAGES = 2000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SUB_MILLISECOND_MICROS = /\.\d{3}(\d{1,3})(?=Z$|[+-]\d{2}:?\d{2}$)/i

function incomplete(): never {
  throw new ApiInputError(
    'The complete measurement range could not be verified. Retry the request.',
    'measurement_read_incomplete',
    503,
  )
}

type OrderedKey = { milliseconds: number; subMillisecondMicros: number; id: string }

/** Validates that `row` sorts strictly after `previous` by (period_start, id) at microsecond precision. */
function nextOrderedKey(row: { id: string; period_start: string }, previous: OrderedKey | null): OrderedKey {
  const milliseconds = Date.parse(row.period_start)
  if (!Number.isFinite(milliseconds) || typeof row.id !== 'string' || !UUID.test(row.id)) incomplete()
  // The UTC millisecond ordering from Date.parse loses the final digits of a PostgreSQL timestamp.
  const subMillisecondMicros = Number(SUB_MILLISECOND_MICROS.exec(row.period_start)?.[1].padEnd(3, '0') ?? 0)
  const id = row.id.toLowerCase()
  if (previous) {
    const timeOrder = milliseconds - previous.milliseconds || subMillisecondMicros - previous.subMillisecondMicros
    if (timeOrder < 0 || (timeOrder === 0 && id <= previous.id)) incomplete()
  }
  return { milliseconds, subMillisecondMicros, id }
}

export type PartnerMeasurementKey = { period_start: string; id: string }

/**
 * PostgREST `.or()` filter continuing strictly after the last returned sort key
 * `(period_start, id)`. The timestamp is passed exactly as the database returned
 * it, so microsecond precision is preserved; both values are validated before use.
 */
export function partnerMeasurementAfterFilter(after: PartnerMeasurementKey): string {
  if (!UUID.test(after.id) || !/^[0-9T:.+\- Z]+$/i.test(after.period_start)) incomplete()
  const time = `"${after.period_start}"`
  return `period_start.gt.${time},and(period_start.eq.${time},id.gt.${after.id.toLowerCase()})`
}

/**
 * Read an ordered range until the database returns an empty terminal page.
 * PostgREST may cap each page below the requested size, so a short page is
 * never treated as completion. Callers keep tenant/site/current filters, order
 * every page by period_start, then id, and continue strictly after the last
 * returned key (keyset) instead of an offset, so later pages neither rescan the
 * start of the range nor skip a remaining row when an earlier one disappears.
 * This does not promise a database snapshot across concurrent revision changes.
 */
export async function readCompletePartnerMeasurements<T extends { id: string; period_start: string }>(
  readPage: (after: PartnerMeasurementKey | null, size: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = []
  let previous: OrderedKey | null = null
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let result: { data: T[] | null; error: unknown }
    try {
      const last = rows.at(-1)
      result = await readPage(last ? { period_start: last.period_start, id: last.id } : null, PAGE_SIZE)
    } catch {
      return incomplete()
    }
    if (result.error) incomplete()
    if (!Array.isArray(result.data) || result.data.length > PAGE_SIZE) incomplete()
    if (result.data.length === 0) return rows
    if (rows.length + result.data.length > MAX_ROWS) incomplete()
    for (const row of result.data) {
      previous = nextOrderedKey(row, previous)
      rows.push(row)
    }
  }
  return incomplete()
}

/**
 * Public, stable series reference for one metering point (API-51). Derived
 * one-way from the company and the internal metering point id, so the internal
 * UUID is never exposed and the same meter yields different references for
 * different companies.
 */
export function partnerSeriesReference(companyId: string, meteringPointId: unknown): string | null {
  if (typeof meteringPointId !== 'string' || !meteringPointId) return null
  const digest = createHash('sha256').update(`gridex-partner-measurement-series:v1:${companyId}:${meteringPointId.toLowerCase()}`).digest()
  return `mps_${digest.subarray(0, 18).toString('base64url')}`
}

export const MAX_PARTNER_MEASUREMENT_PAGE_SIZE = PAGE_SIZE

export type PartnerMeasurementOwner = { companyId: string; customerId: string | null }

/** The site's customer's confirmed supply windows (none for a site without a customer). */
export async function readPartnerSupplyWindows(owner: PartnerMeasurementOwner): Promise<ConsumptionWindow[]> {
  return owner.customerId ? readCustomerSupplyWindows({ companyId: owner.companyId, customerId: owner.customerId }) : []
}

/**
 * Measurements are read by site but belong to its customer, the same rule as the
 * customer portal: a row of another customer, or outside this customer's confirmed
 * deliveries, is removed. Callers keep the continuation of the scanned page.
 */
export function partnerMeasurementsWithinSupply<T extends Record<string, unknown>>(
  owner: PartnerMeasurementOwner,
  rows: T[],
  windows: ConsumptionWindow[],
): T[] {
  const customerId = owner.customerId
  if (!customerId) return []
  const scope = { companyId: owner.companyId, customerId }
  return rows.filter(row => row.customer_id === customerId && meterValueWithinSupply(scope, row, windows))
}

/**
 * Read one client-visible page (API-109) strictly after `after`. A page that
 * the backend capped below `size` is still a valid page; completion is only
 * signalled by an empty page, so the caller returns a continuation key for
 * every non-empty page.
 */
export async function readPartnerMeasurementPage<T extends { id: string; period_start: string }>(
  readPage: (after: PartnerMeasurementKey | null, size: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  after: PartnerMeasurementKey | null,
  size: number,
): Promise<{ rows: T[]; next: PartnerMeasurementKey | null }> {
  let result: { data: T[] | null; error: unknown }
  try {
    result = await readPage(after, size)
  } catch {
    return incomplete()
  }
  if (result.error) incomplete()
  if (!Array.isArray(result.data) || result.data.length > size) incomplete()
  let previous = after ? nextOrderedKey(after, null) : null
  for (const row of result.data) previous = nextOrderedKey(row, previous)
  const last = result.data.at(-1)
  return { rows: result.data, next: last ? { period_start: last.period_start, id: last.id } : null }
}
