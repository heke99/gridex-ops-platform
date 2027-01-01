import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { publicReference } from '@/lib/integrations/publicReferences'
import { PlatformSchemaNotReadyError } from '@/lib/platform/schemaReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { strictIsoDate, stockholmLocalToUtc } from '@/lib/time/stockholm'

export const CONSUMPTION_VERSION = '2026-11-13.1'
export type ConsumptionRow = Record<string, unknown>
export type ConsumptionScope = { companyId: string; customerId: string }
type WindowIndex = { byPoint: Map<string, ConsumptionWindow[]>; references: Map<string, string | null> }
const windowIndexes = new WeakMap<ConsumptionWindow[], WindowIndex>()

// OPS-112: ett värde prövas bara mot den egna mätpunktens perioder. Listan med perioder ändras inte efter läsningen.
function windowsForPoint(scope: { companyId: string }, windows: ConsumptionWindow[], pointId: unknown): ConsumptionWindow[] {
  let index = windowIndexes.get(windows)
  if (!index) {
    index = { byPoint: new Map(), references: new Map() }
    for (const window of windows) {
      const own = index.byPoint.get(window.metering_point_reference)
      if (own) own.push(window)
      else index.byPoint.set(window.metering_point_reference, [window])
    }
    windowIndexes.set(windows, index)
  }
  const key = `${scope.companyId}:${String(pointId)}`
  let reference = index.references.get(key)
  if (reference === undefined) {
    reference = publicReference('metering_point', scope.companyId, pointId as string)
    index.references.set(key, reference)
  }
  return (reference && index.byPoint.get(reference)) || []
}

export type ConsumptionWindow = { facility_reference: string; metering_point_reference: string; from: string; to: string | null }

function midnight(value: unknown, nextDay = false): string {
  const date = strictIsoDate(value)
  const day = new Date(`${date}T12:00:00Z`)
  if (nextDay) day.setUTCDate(day.getUTCDate() + 1)
  return stockholmLocalToUtc({ year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() }).toISOString()
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('Invalid canonical supply instant')
  strictIsoDate(value.slice(0, 10))
  const time = value.slice(11, 19).split(':').map(Number)
  if (time[0] > 23 || time[1] > 59 || time[2] > 59) throw new Error('Invalid canonical supply instant')
  return new Date(value).toISOString()
}

function preciseTimestamp(value: unknown): string {
  const normalized = timestamp(value)
  const fraction = (value as string).slice(19).match(/^\.(\d+)/)?.[1] ?? ''
  if (fraction.length > 6) throw new Error('Invalid precision for supply or meter instant')
  const microseconds = fraction.slice(3).padEnd(3, '0')
  return microseconds === '000' ? normalized : normalized.slice(0, -1) + microseconds + 'Z'
}

function precedes(left: string, right: string): boolean {
  // PostgreSQL preserves microseconds. Pad UTC fractions for ordered comparison.
  return left.slice(0, -1).padEnd(26, '0') < right.slice(0, -1).padEnd(26, '0')
}

export function needsVerifiedSupplyEnd(period: ConsumptionRow): boolean {
  if (period.actual_end_date !== null) return false
  if (period.status === 'ended') return true
  if (period.status !== 'ending' || !period.end_date || !period.market_end_at) return false
  return precedes(midnight(period.end_date, true), preciseTimestamp(period.market_end_at))
}

/** An inconsistent historical period cannot ask for a verified end; it is excluded later. */
function needsVerifiedEnd(period: ConsumptionRow): boolean {
  try {
    return needsVerifiedSupplyEnd(period)
  } catch {
    return false
  }
}

function verifiedEnds(periods: ConsumptionRow[], projection: ConsumptionRow[]) {
  const expected = new Map(periods.filter(needsVerifiedEnd).map(period => [period.id, period]))
  const ends = new Map<unknown, string>()
  for (const row of projection) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid verified supply end')
    const period = expected.get(row.period_id)
    if (!period || ends.has(row.period_id) || typeof period.market_state_version !== 'number'
      || !Number.isSafeInteger(period.market_state_version) || period.market_state_version < 0
      || row.market_state_version !== period.market_state_version) throw new Error('Mismatched verified supply end')
    const end = preciseTimestamp(row.effective_end_at)
    if (end !== preciseTimestamp(period.market_end_at)) throw new Error('Mismatched verified supply end')
    ends.set(row.period_id, end)
  }
  return ends
}

/** The window of one confirmed period, or null while it awaits activation. Throws when
 * the period itself cannot be interpreted. */
function periodWindow(scope: ConsumptionScope, period: ConsumptionRow, point: ConsumptionRow, site: ConsumptionRow, effectiveEnd: string | undefined): ConsumptionWindow | null {
  const awaitingActivation = period.status === 'confirmed_by_grid_owner' && period.actual_start_date === null
  if (!period.market_start_at || (!awaitingActivation && !period.actual_start_date)) throw new Error('Confirmed supply authority unavailable')
  // A grid-owner confirmation sets the planned market instant; only activation records the actual start.
  if (awaitingActivation) { preciseTimestamp(period.market_start_at); return null }
  if (period.status === 'ended' && !period.actual_end_date && !effectiveEnd) throw new Error('Unverified supply end')
  let from = midnight(period.actual_start_date)
  let to = effectiveEnd ?? (period.actual_end_date ? midnight(period.actual_end_date, true) : null)
  // The verified date and instant describe one source end. The date is not
  // a second ceiling when that precise exclusive instant has been proved.
  if (!effectiveEnd && period.end_date) {
    const planned = midnight(period.end_date, true)
    if (!to || precedes(planned, to)) to = planned
  }
  if (period.market_start_at) { const start = preciseTimestamp(period.market_start_at); if (precedes(from, start)) from = start }
  if (period.market_end_at) { const end = preciseTimestamp(period.market_end_at); if (!to || precedes(end, to)) to = end }
  if (to && !precedes(from, to)) throw new Error('Invalid confirmed supply range')
  const facilityReference = typeof site.facility_reference === 'string' && site.facility_reference ? site.facility_reference : publicReference('facility', scope.companyId, site.id)
  const pointReference = publicReference('metering_point', scope.companyId, point.id)
  if (!facilityReference || !pointReference) throw new Error('Invalid supply reference')
  return { facility_reference: facilityReference, metering_point_reference: pointReference, from, to }
}

/** Access starts with a confirmed delivery. Legacy end dates include the Swedish
 * calendar day. A verified market closure uses its exact exclusive instant.
 * A separately recorded actual end keeps its ceiling. Without source proof,
 * planned and market bounds can only narrow the half-open UTC window.
 * A foreign period or point fails the whole read. One inconsistent period (for
 * example active without a market start, or ended without an end) fails closed on
 * its own: it gives no window, so none of its values are shown, and the customer's
 * other periods still do. */
export function consumptionWindows(scope: ConsumptionScope, sites: ConsumptionRow[], points: ConsumptionRow[], periods: ConsumptionRow[], projection: ConsumptionRow[] = []): ConsumptionWindow[] {
  return consumptionWindowsWithExclusions(scope, sites, points, periods, projection).windows
}

/** consumptionWindows together with the ids of the periods it excluded, so a response can say
 * that its windows are not complete. */
export function consumptionWindowsWithExclusions(scope: ConsumptionScope, sites: ConsumptionRow[], points: ConsumptionRow[], periods: ConsumptionRow[], projection: ConsumptionRow[] = []): { windows: ConsumptionWindow[]; excludedPeriodIds: string[] } {
  const effectiveEnds = verifiedEnds(periods, projection)
  const siteMap = new Map(sites.map(site => [site.id, site]))
  const pointMap = new Map(points.map(point => [point.id, point]))
  const result: ConsumptionWindow[] = []
  const excludedPeriodIds: string[] = []
  for (const period of periods) {
    if (period.company_id !== scope.companyId || period.customer_id !== scope.customerId) throw new Error('Foreign supply period')
    if (!['active', 'confirmed_by_grid_owner', 'ending', 'ended'].includes(String(period.status))) continue
    const point = pointMap.get(period.metering_point_id)
    const site = point && siteMap.get(point.customer_site_id ?? point.site_id)
    if (!point || !site || point.company_id !== scope.companyId || site.company_id !== scope.companyId || site.customer_id !== scope.customerId) throw new Error('Unverified supply ownership')
    let window: ConsumptionWindow | null
    try {
      window = periodWindow(scope, period, point, site, effectiveEnds.get(period.id))
    } catch (error) {
      // Internal ids and the failed rule only: no customer data in the log.
      console.warn('[customer-portal] supply period excluded from metering windows', {
        periodId: typeof period.id === 'string' ? period.id : null,
        reason: error instanceof Error ? error.message : 'invalid_supply_period',
      })
      excludedPeriodIds.push(String(period.id))
      continue
    }
    if (window) result.push(window)
  }
  return { windows: result, excludedPeriodIds }
}

/** Coarse query bounds that cover every window, so a row limit is spent on candidates:
 * a value inside a window starts at or after `from` and, when every window has an end,
 * before `to`. Null without windows. The exact cut remains meterValueWithinSupply. */
export function supplyWindowBounds(windows: ConsumptionWindow[]): { from: string; to: string | null } | null {
  if (!windows.length) return null
  let from = windows[0].from
  let to: string | null = windows[0].to
  for (const window of windows.slice(1)) {
    if (precedes(window.from, from)) from = window.from
    to = to === null || window.to === null ? null : precedes(to, window.to) ? window.to : to
  }
  return { from, to }
}

/** A value is shown only when its whole interval lies inside a confirmed supply window of its
 * point. A foreign row always throws. An invalid interval throws unless the caller reads legacy
 * rows (`invalidInterval: 'outside'`), where it is simply not inside any window. */
export function meterValueWithinSupply(scope: ConsumptionScope, row: ConsumptionRow, windows: ConsumptionWindow[], options: { invalidInterval?: 'throw' | 'outside' } = {}): boolean {
  if (row.company_id !== scope.companyId || row.customer_id !== scope.customerId) throw new Error('Foreign meter value')
  let from: string, to: string
  try {
    from = preciseTimestamp(row.period_start)
    to = preciseTimestamp(row.period_end)
    if (!precedes(from, to)) throw new Error('Invalid meter interval')
  } catch (error) {
    if (options.invalidInterval === 'outside') return false
    throw error
  }
  return windowsForPoint(scope, windows, row.metering_point_id).some(window => !precedes(from, window.from)
    && (window.to === null || !precedes(window.to, to)))
}

export async function readConsumptionQuery<T>(query: PromiseLike<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const cancellable = query as PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => PromiseLike<T> }
  const result = await (signal && typeof cancellable.abortSignal === 'function' ? cancellable.abortSignal(signal) : query)
  signal?.throwIfAborted()
  return result
}

function authorityRows(data: unknown, count: unknown): ConsumptionRow[] {
  if (!Array.isArray(data) || data.length > 1000 || count !== data.length
    || data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new PlatformSchemaNotReadyError('Consumption authority is unavailable or incomplete.')
  }
  return data
}

/** Confirmed supply windows for at most 100 of the customer's sites (one RPC snapshot). */
export async function readConsumptionAuthority(scope: ConsumptionScope, sites: ConsumptionRow[], signal?: AbortSignal) {
  if (!sites.length) return { points: [], windows: [], excludedPeriodIds: [] }
  const siteIds = new Set<string>()
  for (const site of sites) {
    if (site.company_id !== scope.companyId || site.customer_id !== scope.customerId
      || typeof site.id !== 'string' || siteIds.has(site.id)) {
      throw new PlatformSchemaNotReadyError('Invalid consumption site scope.')
    }
    siteIds.add(site.id)
  }

  type AuthorityRpc = (name: 'gridex_portal_consumption_authority_v1', params: {
    p_company_id: string; p_customer_id: string; p_site_ids: string[]
  }) => PromiseLike<{ data: unknown; error: unknown }>
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as AuthorityRpc
  const { data, error } = await readConsumptionQuery(rpc('gridex_portal_consumption_authority_v1', {
    p_company_id: scope.companyId, p_customer_id: scope.customerId, p_site_ids: [...siteIds],
  }), signal)
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new PlatformSchemaNotReadyError('Consumption authority is unavailable or incomplete.')
  }
  const snapshot = data as Record<string, unknown>
  const points = authorityRows(snapshot.points, snapshot.point_count)
  const periods = authorityRows(snapshot.periods, snapshot.period_count)
  const pointIds = new Set<string>()
  for (const point of points) {
    const siteId = point.customer_site_id ?? point.site_id
    if (point.company_id !== scope.companyId || (point.customer_id != null && point.customer_id !== scope.customerId)
      || typeof siteId !== 'string' || !siteIds.has(siteId) || typeof point.id !== 'string' || pointIds.has(point.id)) {
      throw new PlatformSchemaNotReadyError('Invalid consumption point scope.')
    }
    pointIds.add(point.id)
  }

  const periodIds = new Set<string>()
  for (const period of periods.filter(needsVerifiedEnd)) {
    if (period.company_id !== scope.companyId || period.customer_id !== scope.customerId
      || typeof period.metering_point_id !== 'string' || !pointIds.has(period.metering_point_id) || typeof period.id !== 'string' || periodIds.has(period.id)) {
      throw new PlatformSchemaNotReadyError('Invalid supply-end scope.')
    }
    periodIds.add(period.id)
  }

  let projection: ConsumptionRow[] = []
  if (periodIds.size) {
    type VerifiedEndRpc = (name: 'gridex_portal_verified_supply_ends_v1', params: {
      p_company_id: string; p_customer_id: string; p_period_ids: string[]
    }) => PromiseLike<{ data: unknown; error: unknown }>
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as VerifiedEndRpc
    const result = await readConsumptionQuery(rpc('gridex_portal_verified_supply_ends_v1', {
      p_company_id: scope.companyId, p_customer_id: scope.customerId, p_period_ids: [...periodIds],
    }), signal)
    if (result.error || !Array.isArray(result.data)) throw new PlatformSchemaNotReadyError('Verified supply end is unavailable.')
    projection = result.data
  }
  return { points, ...consumptionWindowsWithExclusions(scope, sites, points, periods, projection) }
}

// The supply authority RPC reads at most 100 sites per snapshot.
const SUPPLY_AUTHORITY_SITES_PER_READ = 100
const SUPPLY_AUTHORITY_MAX_SITES = 1000
type SiteSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/** All confirmed supply windows of the customer. Customer-facing reads of metering values
 * (Portal Bundle, metering-values, portal detail) cut their rows with these windows. */
export async function readCustomerSupplyWindows(scope: ConsumptionScope, signal?: AbortSignal): Promise<ConsumptionWindow[]> {
  // OPS-055: databasens radtak kan ge färre rader än begärt utan fel. Antalet visar när allt är läst.
  const readSites = async (after: string | null) => {
    let query = (tenantDb(scope.companyId).from('customer_sites').select('id,company_id,customer_id', { count: 'exact' }) as SiteSelect)
      .eq('customer_id', scope.customerId)
    if (after) query = query.gt('id', after)
    const { data, error, count } = await readConsumptionQuery(query
      .order('id', { ascending: true })
      .limit(SUPPLY_AUTHORITY_MAX_SITES + 1), signal)
    if (error) throw error
    const rows = (data ?? []) as unknown as ConsumptionRow[]
    return { rows, more: rows.length > 0 && typeof count === 'number' && count > rows.length }
  }
  let page = await readSites(null)
  const sites = [...page.rows]
  while (page.more && sites.length <= SUPPLY_AUTHORITY_MAX_SITES) {
    page = await readSites(String(sites[sites.length - 1].id))
    sites.push(...page.rows)
  }
  if (sites.length > SUPPLY_AUTHORITY_MAX_SITES) {
    throw new PlatformSchemaNotReadyError('Kundens leveransfönster kunde inte läsas fullständigt.')
  }
  const chunks: ConsumptionRow[][] = []
  for (let index = 0; index < sites.length; index += SUPPLY_AUTHORITY_SITES_PER_READ) {
    chunks.push(sites.slice(index, index + SUPPLY_AUTHORITY_SITES_PER_READ))
  }
  const snapshots = await mapWithConcurrency(chunks, 6, chunk => readConsumptionAuthority(scope, chunk, signal))
  return snapshots.flatMap(snapshot => snapshot.windows)
}
