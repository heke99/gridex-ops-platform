// finding: FK-09 (U2)
// FK-09: between April and October the Ediel normal-time month (UTC+1) and the Swedish civil month differ by one
// hour. The engine billed a received supply in normal time while it was ongoing and in civil time once it ended, and
// clipped a supply that starts on the 1st to the normal-time month. The first hour of such a supply was never billed,
// and the first hour of the month a supply ends in was billed twice. Each boundary hour now belongs to exactly one
// month of the period: the month that already holds it in a stored underlay, otherwise the month it starts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  alignSegmentToNeighbourMonths,
  edielNormalTimeMonth,
  monthBoundaryWindows,
} from '@/lib/billing/underlayIntervals'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const stored: Array<{ underlay: Row; items: Row[] }> = []
const queried: Array<{ table: string; filters: Array<[string, string, unknown]> }> = []

function builder(table: string) {
  const filters: Array<[string, string, unknown]> = []
  queried.push({ table, filters })
  const matches = (row: Row) => filters.every(([op, column, value]) => {
    const cell = row[column]
    if (op === 'eq') return cell === value
    if (op === 'in') return (value as unknown[]).includes(cell)
    if (cell === undefined || cell === null) return false
    if (op === 'lt') return String(cell) < String(value)
    if (op === 'lte') return String(cell) <= String(value)
    if (op === 'gt') return String(cell) > String(value)
    if (op === 'gte') return String(cell) >= String(value)
    return true
  })
  const rows = () => (tables[table] ?? []).filter(matches)
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'not', 'or', 'order', 'limit', 'is', 'neq']) chain[method] = () => chain
  for (const op of ['eq', 'in', 'lt', 'lte', 'gt', 'gte'])
    chain[op] = (column: string, value: unknown) => { filters.push([op, column, value]); return chain }
  chain.range = (from: number, to: number) => Promise.resolve({ data: rows().slice(from, to + 1), error: null })
  chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null })
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows(), error: null }).then(resolve, reject)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => {
      if (fn === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
      if (fn === 'gridex_read_billing_civil_month_authority_v1') {
        const civil = (tables.civil_authority ?? []).filter(row => (args.p_period_ids as string[]).includes(String(row.period_id)))
        return { data: civil, error: null }
      }
      if (fn === 'gridex_store_billing_underlay_batch') {
        const commands = args.p_commands as Array<{ underlay: Row; items: Row[] }>
        stored.push(...commands)
        return { data: commands.map((_, index) => `00000000-0000-4000-8000-0000000009${index.toString().padStart(2, '0')}`), error: null }
      }
      return { data: null, error: { code: 'XX000', message: `unexpected ${fn}` } }
    },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (_c: string, ids: string[]) => new Map(ids.map(id => [id, (tables.normalized_metering_values ?? []).find(r => r.id === id)])),
}))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [],
}))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'requested' }))

const uuid = (n: number) => `fc090000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), OTHER = uuid(2), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8), MSG = uuid(9)
const MAY_UNDERLAY = uuid(20), JULY_UNDERLAY = uuid(21)
const snapshotJson = { pricing_model: 'spot', price_area: 'SE3', energy_direction: 'consumption', interval_resolution: 'hourly', vat_rate: 25 }

// June 2026 (summer time): civil month 2026-05-31T22:00Z .. 2026-06-30T22:00Z, normal time one hour later.
const CIVIL_START = '2026-05-31T22:00:00.000Z', NORMAL_START = '2026-05-31T23:00:00.000Z'
const CIVIL_END = '2026-06-30T22:00:00.000Z', NORMAL_END = '2026-06-30T23:00:00.000Z'
const FIRST_HOUR = uuid(30), BODY = uuid(31), LAST_HOUR = uuid(32)

function value(id: string, start: string, end: string, quantity: string): Row {
  return {
    id, company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: uuid(10), customer_site_id: uuid(10),
    period_start: start, period_end: end, quantity_kwh: quantity, unit: 'kWh', direction: 'consumption', resolution: 'PT1H',
    revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
    price_area: 'SE3', metadata: {}, source_message_id: uuid(40),
  }
}

function seed(period: Row) {
  stored.length = 0
  queried.length = 0
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: uuid(10), customer_site_id: uuid(10),
    source: 'ediel_qualified_source', source_message_id: MSG, ...period,
  }]
  tables.customer_contracts = [{ id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'active', starts_at: '2026-01-01', energy_direction: 'consumption' }]
  tables.contract_price_snapshots = [{
    id: SNAP, company_id: C, contract_id: CT, price_plan_version_id: PV, valid_from: '2026-01-01', valid_to: null, pricing_model: 'spot', snapshot_json: snapshotJson,
  }]
  // One hour on each side of the window, and the body of the month in between.
  tables.normalized_metering_values = [
    value(FIRST_HOUR, CIVIL_START, NORMAL_START, '1.5'),
    value(BODY, NORMAL_START, CIVIL_END, '700'),
    value(LAST_HOUR, CIVIL_END, NORMAL_END, '2.5'),
  ]
  tables.billing_underlays = []
  tables.billing_underlay_items = []
  tables.civil_authority = []
}

function claim(underlayId: string, month: number, sourceId: string, start: string, end: string, companyId = C) {
  tables.billing_underlays.push({ id: underlayId, company_id: companyId, underlay_year: 2026, underlay_month: month })
  tables.billing_underlay_items.push({
    company_id: companyId, billing_underlay_id: underlayId, metering_point_id: MP, source_normalized_metering_value_id: sourceId,
    period_start: start, period_end: end,
  })
}

async function june() {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-06' })
  expect(stored).toHaveLength(1)
  const [{ underlay, items }] = stored
  return { result, underlay, sources: items.map(item => item.source_normalized_metering_value_id).sort() }
}

const ongoing = { status: 'active', start_date: '2026-03-01', end_date: null, market_start_at: '2026-02-28T23:00:00Z' }

beforeEach(() => { vi.resetModules() })

describe('FK-09 boundary windows', () => {
  it('has a one-hour window at both ends of a summer-time month and none in winter', () => {
    expect(monthBoundaryWindows(stockholmMonthBounds('2026-06'), edielNormalTimeMonth('2026-06'))).toEqual({
      start: { start: CIVIL_START, end: NORMAL_START }, end: { start: CIVIL_END, end: NORMAL_END },
    })
    // March starts in winter time and ends in summer time; November starts in winter time.
    expect(monthBoundaryWindows(stockholmMonthBounds('2026-03'), edielNormalTimeMonth('2026-03')).start).toBeNull()
    expect(monthBoundaryWindows(stockholmMonthBounds('2026-03'), edielNormalTimeMonth('2026-03')).end).not.toBeNull()
    expect(monthBoundaryWindows(stockholmMonthBounds('2026-12'), edielNormalTimeMonth('2026-12'))).toEqual({ start: null, end: null })
  })

  it('aligns a segment to the month that holds the window', () => {
    const windows = monthBoundaryWindows(stockholmMonthBounds('2026-06'), edielNormalTimeMonth('2026-06'))
    const normal = { start: NORMAL_START, end: NORMAL_END }
    const civil = { start: CIVIL_START, end: CIVIL_END }
    // Held by May: June starts at the normal-time boundary whichever frame it was planned in.
    expect(alignSegmentToNeighbourMonths(civil, windows, '2026-01-01T00:00:00Z', { start: true, end: false }).start).toBe(NORMAL_START)
    // Not held by May: June takes the hour back.
    expect(alignSegmentToNeighbourMonths(normal, windows, '2026-01-01T00:00:00Z', { start: false, end: false }).start).toBe(CIVIL_START)
    // ...but never before the supply's own start.
    expect(alignSegmentToNeighbourMonths(normal, windows, '2026-05-31T22:30:00Z', { start: false, end: false }).start).toBe('2026-05-31T22:30:00.000Z')
    // Held by July: June ends at the civil boundary.
    expect(alignSegmentToNeighbourMonths(normal, windows, null, { start: false, end: true }).end).toBe(CIVIL_END)
    expect(alignSegmentToNeighbourMonths(normal, windows, null, { start: false, end: false }).end).toBe(NORMAL_END)
    // A segment that starts or ends inside the month is not moved.
    const inside = { start: '2026-06-10T22:00:00.000Z', end: '2026-06-20T22:00:00.000Z' }
    expect(alignSegmentToNeighbourMonths(inside, windows, null, { start: true, end: true })).toEqual(inside)
  })
})

describe('FK-09 one time frame per supply period at month change', () => {
  it('bills the first hour of a received supply that starts on the 1st in summer time', async () => {
    seed({ status: 'active', start_date: '2026-06-01', end_date: null, market_start_at: CIVIL_START })
    const { underlay, sources } = await june()
    expect(underlay.billing_period_start).toBe(CIVIL_START)
    expect(sources).toContain(FIRST_HOUR)
  })

  it('does not bill the first hour twice in the month an ongoing normal-time supply ends', async () => {
    // May was billed in normal time while the supply was ongoing, so May holds the first June civil hour.
    seed({
      status: 'ended', start_date: '2026-03-01', end_date: '2026-06-15', market_start_at: '2026-02-28T23:00:00Z',
      market_end_at: '2026-06-15T22:00:00Z', source_end_message_id: uuid(41),
    })
    claim(MAY_UNDERLAY, 5, FIRST_HOUR, CIVIL_START, NORMAL_START)
    tables.normalized_metering_values = tables.normalized_metering_values.slice(0, 1).concat(
      value(BODY, NORMAL_START, '2026-06-15T22:00:00.000Z', '350'))
    const { result, underlay, sources } = await june()
    expect(underlay.billing_period_start).toBe(NORMAL_START)
    expect(sources).toEqual([BODY])
    // The hour that May holds is not reported as an orphan either.
    expect(result.results.some(r => r.warnings.some(w => w.includes('saknar en entydig leveransperiod')))).toBe(false)
  })

  it('bills the first hour when the previous month ended at the civil boundary', async () => {
    // May had civil authority and ended at 22:00Z; June has none and is planned in normal time.
    seed(ongoing)
    claim(MAY_UNDERLAY, 5, uuid(50), '2026-05-31T21:00:00.000Z', CIVIL_START)
    const { underlay, sources } = await june()
    expect(underlay.billing_period_start).toBe(CIVIL_START)
    expect(sources).toContain(FIRST_HOUR)
  })

  it('keeps the last hour of a normal-time month unless the next month already holds it', async () => {
    seed(ongoing)
    claim(MAY_UNDERLAY, 5, uuid(50), '2026-05-31T22:00:00.000Z', NORMAL_START)
    const first = await june()
    expect(first.underlay.billing_period_end).toBe(NORMAL_END)
    expect(first.sources).toEqual([BODY, LAST_HOUR])

    seed(ongoing)
    claim(MAY_UNDERLAY, 5, uuid(50), '2026-05-31T22:00:00.000Z', NORMAL_START)
    claim(JULY_UNDERLAY, 7, LAST_HOUR, CIVIL_END, NORMAL_END)
    const rerun = await june()
    expect(rerun.underlay.billing_period_end).toBe(CIVIL_END)
    expect(rerun.sources).toEqual([BODY])
  })

  it('a June underlay from an earlier run of the same month does not hold the window', async () => {
    seed({ status: 'active', start_date: '2026-06-01', end_date: null, market_start_at: CIVIL_START })
    claim(uuid(22), 6, FIRST_HOUR, CIVIL_START, NORMAL_START)
    const { underlay } = await june()
    expect(underlay.billing_period_start).toBe(CIVIL_START)
  })

  it("another company's underlay never holds this company's window", async () => {
    seed({ status: 'active', start_date: '2026-06-01', end_date: null, market_start_at: CIVIL_START })
    claim(uuid(23), 5, FIRST_HOUR, CIVIL_START, NORMAL_START, OTHER)
    const { underlay } = await june()
    expect(underlay.billing_period_start).toBe(CIVIL_START)
    const itemReads = queried.filter(q => q.table === 'billing_underlay_items')
    expect(itemReads.length).toBeGreaterThan(0)
    expect(itemReads.every(q => q.filters.some(([op, column, v]) => op === 'eq' && column === 'company_id' && v === C))).toBe(true)
  })

  it('blocks a segment row that another month already holds', async () => {
    // A May item holds a source that, after alignment, still falls in June (corrupt or overlapping history).
    seed(ongoing)
    claim(MAY_UNDERLAY, 5, BODY, CIVIL_START, NORMAL_START)
    const { result } = await june()
    expect(result.readyForPricing).toBe(0)
    expect(result.results[0].warnings.some(w => w.startsWith('billing_source_in_other_month_underlay:'))).toBe(true)
  })
})
