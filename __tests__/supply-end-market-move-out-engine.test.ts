// finding: ägarbeslut 2026-12-19 punkt 10 — leveransslut i underlagsmotorn (begränsat till avtalsslut)
// The engine bills an ended supply to the Ediel-confirmed market end when that is later than the civil end, but
// never past the contract's end (billing end = min(market end, contract end)) and never after the customer's
// move-out day (site, customer, contract termination or planned move-out end). Two companies are covered.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractBillingEndsRpc } from './helpers/contractBillingEndsRpc'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const stored: Array<{ underlay: Row; items: Row[] }> = []
const orFilters: Array<[string, string]> = []

function builder(table: string) {
  const filters: Array<[string, string, unknown]> = []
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
  for (const method of ['select', 'not', 'order', 'limit', 'is', 'neq']) chain[method] = () => chain
  chain.or = (filter: string) => { orFilters.push([table, filter]); return chain }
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
      if (fn === 'gridex_read_contract_billing_ends_v1') return { data: contractBillingEndsRpc(tables, args), error: null }
      if (fn === 'gridex_store_billing_underlay_batch') {
        const commands = args.p_commands as Array<{ underlay: Row; items: Row[] }>
        stored.push(...commands)
        return { data: commands.map((_, index) => `00000000-0000-4000-8000-0000000013${index.toString().padStart(2, '0')}`), error: null }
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


const uuid = (n: number) => `5e100000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8), SITE = uuid(10)
// November 2026 is winter time. Civil end 10 November (billing to 10 Nov 23:00Z); market end 16 Nov 00:00 local.
const START = '2026-10-31T23:00:00.000Z', CIVIL_END = '2026-11-10T23:00:00.000Z', MARKET_END = '2026-11-15T23:00:00.000Z'
// Unless a case says otherwise the contract runs past the market end (to 20 November).
const CONTRACT_END = '2026-11-20'

function day(n: number) {
  const start = new Date(Date.parse(START) + n * 86_400_000).toISOString()
  const end = new Date(Date.parse(START) + (n + 1) * 86_400_000).toISOString()
  return {
    id: uuid(100 + n), company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: SITE, customer_site_id: SITE,
    period_start: start, period_end: end, quantity_kwh: '10', unit: 'kWh', direction: 'consumption',
    revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
    price_area: 'SE3', metadata: {}, source_message_id: uuid(40),
  }
}

function seed(input: {
  siteMoveOut?: string | null; customerMovedOut?: string | null; terminationReason?: string; plannedEndReason?: string
  contractEnd?: string; contractEndedAt?: string | null; priceValidTo?: string | null
} = {}) {
  stored.length = 0
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: SITE, customer_site_id: SITE,
    status: 'ended', source: 'ediel_qualified_source', source_message_id: uuid(41), source_end_message_id: uuid(42),
    start_date: '2026-01-01', end_date: '2026-11-10', market_start_at: '2025-12-31T23:00:00Z', market_end_at: MARKET_END,
    metadata: input.plannedEndReason ? { planned_end_reason: input.plannedEndReason } : {},
  }]
  tables.customer_contracts = [{
    id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'terminated', starts_at: '2026-01-01', ends_at: input.contractEnd ?? CONTRACT_END,
    ended_at: input.contractEndedAt ?? null, termination_reason: input.terminationReason ?? 'supply_end', site_id: SITE, customer_site_id: SITE,
    energy_direction: 'consumption',
  }]
  tables.customer_sites = [{ id: SITE, company_id: C, move_out_date: input.siteMoveOut ?? null }]
  tables.customers = [{ id: CU, company_id: C, moved_out_at: input.customerMovedOut ?? null }]
  tables.contract_price_snapshots = [{
    id: SNAP, company_id: C, contract_id: CT, price_plan_version_id: PV, valid_from: '2026-01-01', valid_to: input.priceValidTo ?? null, pricing_model: 'spot',
    snapshot_json: { pricing_model: 'spot', price_area: 'SE3', interval_resolution: 'monthly', vat_rate: 25 },
  }]
  tables.normalized_metering_values = Array.from({ length: 30 }, (_, n) => day(n))
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function november() {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-11' })
  expect(stored).toHaveLength(1)
  return { result, underlay: stored[0].underlay, items: stored[0].items, warnings: result.results.flatMap(r => r.warnings) }
}

const lastItemEnd = (items: Row[]) => items.map(item => String(item.period_end)).sort().at(-1)

beforeEach(() => { vi.resetModules() })

describe('supply end: the engine bills to the confirmed market end, capped at the contract end and the move-out', () => {
  it('market end before the contract end: bills up to the market end when it is later than the civil end', async () => {
    seed()
    const { result, underlay, items, warnings } = await november()
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(underlay.billing_period_start).toBe(START)
    expect(underlay.billing_period_end).toBe(MARKET_END)
    expect(lastItemEnd(items)).toBe(MARKET_END)
  })

  it('bills only to the move-out day stored on the site', async () => {
    seed({ siteMoveOut: '2026-11-12' })
    const { underlay, items } = await november()
    expect(underlay.billing_period_end).toBe('2026-11-12T23:00:00.000Z')
    expect(lastItemEnd(items)).toBe('2026-11-12T23:00:00.000Z')
  })

  it('bills only to the move-out day stored on the customer', async () => {
    seed({ customerMovedOut: '2026-11-13' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
  })

  it('never bills after the civil end when the contract ended because of a move-out (even with a later contract end)', async () => {
    seed({ terminationReason: 'move_out' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(CIVIL_END)
  })

  it('never bills after the civil end when the supply period was planned to end on a move-out', async () => {
    seed({ plannedEndReason: 'move_out' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(CIVIL_END)
  })

  it('takes the earliest move-out when several are stored', async () => {
    seed({ siteMoveOut: '2026-11-14', customerMovedOut: '2026-11-11' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe('2026-11-11T23:00:00.000Z')
  })

  it('does not read another company\'s move-out', async () => {
    seed()
    tables.customer_sites = [{ id: SITE, company_id: uuid(99), move_out_date: '2026-11-11' }]
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(MARKET_END)
  })

  it('continues into the next month when the market end is after a month-end civil end', async () => {
    seed()
    tables.customer_supply_periods[0].end_date = '2026-11-30'
    tables.customer_supply_periods[0].market_end_at = '2026-12-04T23:00:00.000Z'
    tables.customer_contracts[0].ends_at = '2026-12-31'
    tables.normalized_metering_values = Array.from({ length: 35 }, (_, n) => day(30 + n))
    orFilters.length = 0
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-12' })
    expect(orFilters).toContainEqual(['customer_supply_periods',
      'end_date.is.null,end_date.gte.2026-11-30,market_end_at.gt.2026-11-30T23:00:00.000Z'])
    expect(result.readyForPricing).toBe(1)
    expect(stored[0].underlay.billing_period_start).toBe('2026-11-30T23:00:00.000Z')
    expect(stored[0].underlay.billing_period_end).toBe('2026-12-04T23:00:00.000Z')
  })

  it('does not continue into the next month after a move-out on the civil end', async () => {
    seed({ siteMoveOut: '2026-11-30' })
    tables.customer_supply_periods[0].end_date = '2026-11-30'
    tables.customer_supply_periods[0].market_end_at = '2026-12-04T23:00:00.000Z'
    tables.customer_contracts[0].ends_at = '2026-11-30'
    tables.normalized_metering_values = Array.from({ length: 35 }, (_, n) => day(30 + n))
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-12' })
    expect(result.readyForPricing).toBe(0)
    expect(stored.filter(entry => entry.underlay.readiness_status === 'ready')).toEqual([])
  })
  it('market end after the contract end: stops at the contract end', async () => {
    seed({ contractEnd: '2026-11-13' })
    const { result, underlay, items, warnings } = await november()
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
    expect(lastItemEnd(items)).toBe('2026-11-13T23:00:00.000Z')
  })

  it('the ended_at stamped by the supply end does not cap a fixed-term contract (20261219411000: ends_at governs)', async () => {
    seed({ contractEndedAt: '2026-11-10T00:00:00.000Z' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(MARKET_END)
  })

  it('does not run past the civil end when the contract ends on it', async () => {
    seed({ contractEnd: '2026-11-10' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(CIVIL_END)
  })

  it('move-out earlier than both the market end and the contract end: stops at the move-out', async () => {
    seed({ contractEnd: '2026-11-14', siteMoveOut: '2026-11-12' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe('2026-11-12T23:00:00.000Z')
  })

  it('a price snapshot ending on the contract end prices no day after it', async () => {
    seed({ contractEnd: '2026-11-13', priceValidTo: '2026-11-13' })
    const { result, underlay, items, warnings } = await november()
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
    expect(items.every(item => Date.parse(String(item.period_end)) <= Date.parse('2026-11-13T23:00:00.000Z'))).toBe(true)
    expect(items.map(item => String(item.period_start)).sort().at(-1)).toBe('2026-11-12T23:00:00.000Z')
  })

  it('caps each of two companies at its own contract end', async () => {
    // Company A: contract after the market end → market end. Company B: same supply shape, but its contract
    // ends before the market end → contract end. Every id of company B is distinct.
    seed({ contractEnd: '2026-11-20' })
    const B = uuid(2)
    const remap = (value: unknown): unknown =>
      typeof value === 'string' && /^5e100000-0000-4000-8000-/.test(value) ? value.replace('5e100000', '5e200000') : value
    const asCompanyB = (rows: Row[]) => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key, key === 'company_id' ? B : remap(value)])))
    for (const table of ['customer_supply_periods', 'customer_contracts', 'customer_sites', 'customers',
      'contract_price_snapshots', 'normalized_metering_values']) {
      tables[table] = [...tables[table], ...asCompanyB(tables[table])]
    }
    tables.customer_contracts.find(row => row.company_id === B)!.ends_at = '2026-11-13'
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const a = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-11' })
    const b = await generateBillingUnderlaysForMonth({ companyId: B, billingMonth: '2026-11' })
    expect(a.readyForPricing).toBe(1)
    expect(b.readyForPricing).toBe(1)
    expect(stored).toHaveLength(2)
    const [storedA, storedB] = stored
    expect(storedA.underlay.customer_id).toBe(CU)
    expect(storedA.underlay.billing_period_end).toBe(MARKET_END)
    expect(storedB.underlay.customer_id).toBe(remap(CU))
    expect(storedB.underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
    expect(lastItemEnd(storedB.items)).toBe('2026-11-13T23:00:00.000Z')
  })
})
