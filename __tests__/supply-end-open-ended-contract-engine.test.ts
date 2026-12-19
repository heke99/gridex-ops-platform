// finding: ägarbeslut 2026-12-19 — tillsvidareavtal faktureras enligt uppsägningstid eller bekräftelse på upphört
// A tillsvidare contract (no ends_at) ended by its supply end: with a registered customer notice the engine bills to
// min(confirmed market end, notice-period end) (deriveContractEndsAt: notice date + notice months, at least the
// binding end); without a notice to the confirmed market end. ended_at (the civil-end stamp) does not cap it and the
// contract coverage check accepts the extended segment. Move-out still caps. Two companies are covered.
import { beforeEach, describe, expect, it, vi } from 'vitest'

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


const uuid = (n: number) => `5e300000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8), SITE = uuid(10)
// November 2026 is winter time. Civil end 10 November (billing to 10 Nov 23:00Z); market end 16 Nov 00:00 local.
const START = '2026-10-31T23:00:00.000Z', CIVIL_END = '2026-11-10T23:00:00.000Z', MARKET_END = '2026-11-15T23:00:00.000Z'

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
  noticeAt?: string | null; noticeMonths?: number; bindingMonths?: number | null
} = {}) {
  stored.length = 0
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: SITE, customer_site_id: SITE,
    status: 'ended', source: 'ediel_qualified_source', source_message_id: uuid(41), source_end_message_id: uuid(42),
    start_date: '2026-01-01', end_date: '2026-11-10', market_start_at: '2025-12-31T23:00:00Z', market_end_at: MARKET_END,
    metadata: input.plannedEndReason ? { planned_end_reason: input.plannedEndReason } : {},
  }]
  tables.customer_contracts = [{
    id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'terminated', starts_at: '2026-01-01', ends_at: input.contractEnd ?? null,
    actual_start_date: '2026-01-01', notice_months: input.noticeMonths ?? 1, binding_months: input.bindingMonths ?? null,
    // The supply-end follow-up stamps the civil end into ended_at.
    ended_at: input.contractEndedAt === undefined ? '2026-11-10T00:00:00.000Z' : input.contractEndedAt, termination_reason: input.terminationReason ?? 'supply_end', site_id: SITE, customer_site_id: SITE,
    energy_direction: 'consumption',
  }]
  tables.customer_sites = [{ id: SITE, company_id: C, move_out_date: input.siteMoveOut ?? null }]
  tables.customers = [{ id: CU, company_id: C, moved_out_at: input.customerMovedOut ?? null }]
  tables.contract_price_snapshots = [{
    id: SNAP, company_id: C, contract_id: CT, price_plan_version_id: PV, valid_from: '2026-01-01', valid_to: input.priceValidTo ?? null, pricing_model: 'spot',
    snapshot_json: { pricing_model: 'spot', price_area: 'SE3', interval_resolution: 'monthly', vat_rate: 25 },
  }]
  tables.normalized_metering_values = Array.from({ length: 30 }, (_, n) => day(n))
  tables.customer_contract_events = input.noticeAt ? [{
    id: uuid(60), company_id: C, customer_id: CU, customer_contract_id: CT, event_type: 'termination_notice_received',
    happened_at: input.noticeAt, created_at: input.noticeAt,
  }] : []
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

describe('tillsvidare contract: billed by its notice period or to the confirmed market end', () => {
  it('without a notice: bills to the confirmed market end; ended_at does not cap and coverage holds', async () => {
    seed()
    const { result, underlay, items, warnings } = await november()
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(underlay.billing_period_end).toBe(MARKET_END)
    expect(lastItemEnd(items)).toBe(MARKET_END)
  })

  it('with a notice: notice-period end before the market end caps the billing', async () => {
    // Notice 13 October 2026 + 1 month = 13 November.
    seed({ noticeAt: '2026-10-13T08:00:00.000Z' })
    const { result, underlay, items, warnings } = await november()
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
    expect(lastItemEnd(items)).toBe('2026-11-13T23:00:00.000Z')
  })

  it('with a notice: notice-period end after the market end bills to the market end only', async () => {
    seed({ noticeAt: '2026-10-25T08:00:00.000Z' })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(MARKET_END)
  })

  it('a binding end later than notice + notice months is the notice-period end (existing notice rule)', async () => {
    // Notice 1 September + 1 month = 1 October (before the civil end: no extension) ...
    seed({ noticeAt: '2026-09-01T08:00:00.000Z' })
    expect((await november()).underlay.billing_period_end).toBe(CIVIL_END)
    // ... but a binding of 11 months from 1 January runs to 1 December, after the market end.
    seed({ noticeAt: '2026-09-01T08:00:00.000Z', bindingMonths: 11 })
    expect((await november()).underlay.billing_period_end).toBe(MARKET_END)
  })

  it('a notice registered after the contract was already final gives no extension', async () => {
    seed({ noticeAt: '2026-11-12T08:00:00.000Z' })
    tables.customer_contract_events.unshift({
      id: uuid(61), company_id: C, customer_id: CU, customer_contract_id: CT, event_type: 'terminated',
      happened_at: '2026-11-11T08:00:00.000Z', created_at: '2026-11-11T08:00:00.000Z',
    })
    const { underlay } = await november()
    expect(underlay.billing_period_end).toBe(CIVIL_END)
  })

  it('a move-out caps a tillsvidare contract', async () => {
    seed({ siteMoveOut: '2026-11-12' })
    expect((await november()).underlay.billing_period_end).toBe('2026-11-12T23:00:00.000Z')
  })

  it('a move-out termination is never extended', async () => {
    seed({ terminationReason: 'move_out' })
    expect((await november()).underlay.billing_period_end).toBe(CIVIL_END)
  })

  it('reads each company\'s own notice: A has none (market end), B has one (notice end)', async () => {
    seed()
    const B = uuid(2)
    const remap = (value: unknown): unknown =>
      typeof value === 'string' && /^5e300000-0000-4000-8000-/.test(value) ? value.replace('5e300000', '5e400000') : value
    const asCompanyB = (rows: Row[]) => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key, key === 'company_id' ? B : remap(value)])))
    for (const table of ['customer_supply_periods', 'customer_contracts', 'customer_sites', 'customers',
      'contract_price_snapshots', 'normalized_metering_values']) {
      tables[table] = [...tables[table], ...asCompanyB(tables[table])]
    }
    tables.customer_contract_events = [{
      id: uuid(70), company_id: B, customer_id: remap(CU), customer_contract_id: remap(CT), event_type: 'termination_notice_received',
      happened_at: '2026-10-13T08:00:00.000Z', created_at: '2026-10-13T08:00:00.000Z',
    }, {
      // A notice row carrying company A's contract id but company B's scope is never read for company A.
      id: uuid(71), company_id: B, customer_id: CU, customer_contract_id: CT, event_type: 'termination_notice_received',
      happened_at: '2026-10-11T08:00:00.000Z', created_at: '2026-10-11T08:00:00.000Z',
    }]
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-11' })
    await generateBillingUnderlaysForMonth({ companyId: B, billingMonth: '2026-11' })
    expect(stored).toHaveLength(2)
    expect(stored[0].underlay.billing_period_end).toBe(MARKET_END)
    expect(stored[1].underlay.customer_id).toBe(remap(CU))
    expect(stored[1].underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
  })
})
