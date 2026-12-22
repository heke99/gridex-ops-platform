// finding: FK-13 (U4)
// FK-13 U4: the engine never compared the metering values' energy direction with the contract's, so consumption
// under a production-only contract (or production under a consumption contract) became a ready underlay. It also
// read net_production as gross production while gridex_store_billing_underlay only treats direction='production' as
// production (net_production is stored as consumption or a consumption correction by its sign). Both are now held for
// review in the engine before any write, so the engine and the database never disagree about a ready underlay.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const stored: Array<{ underlay: Row; items: Row[] }> = []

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

const uuid = (n: number) => `fc130000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8), NMV = uuid(9)
// November 2026 is winter time: the civil and normal-time months coincide.
const START = '2026-10-31T23:00:00.000Z', END = '2026-11-30T23:00:00.000Z'
const production = { enabled: true, compensation_ore_per_kwh: 50, settlement_mode: 'credit_invoice' }

function seed(input: { contractDirection: string | null; snapshot?: Row; valueDirection: string; quantity?: string }) {
  stored.length = 0
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: uuid(10), customer_site_id: uuid(10),
    status: 'active', start_date: '2026-01-01', end_date: null,
  }]
  tables.customer_contracts = [{
    id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'active', starts_at: '2026-01-01',
    energy_direction: input.contractDirection,
  }]
  tables.contract_price_snapshots = [{
    id: SNAP, company_id: C, contract_id: CT, price_plan_version_id: PV, valid_from: '2026-01-01', valid_to: null, pricing_model: 'spot',
    snapshot_json: { pricing_model: 'spot', price_area: 'SE3', interval_resolution: 'monthly', vat_rate: 25, ...input.snapshot },
  }]
  tables.normalized_metering_values = [{
    id: NMV, company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: uuid(10), customer_site_id: uuid(10),
    period_start: START, period_end: END, quantity_kwh: input.quantity ?? '410.5', unit: 'kWh', direction: input.valueDirection,
    revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
    price_area: 'SE3', metadata: {}, source_message_id: uuid(40),
  }]
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function november() {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-11' })
  expect(stored).toHaveLength(1)
  return { result, underlay: stored[0].underlay, warnings: result.results.flatMap(r => r.warnings) }
}

const has = (warnings: string[], code: string) => warnings.some(w => w.startsWith(`${code}:`))

beforeEach(() => { vi.resetModules() })

describe('FK-13 U4 energy direction is checked against the contract', () => {
  it('a consumption contract with consumption values is ready (control)', async () => {
    seed({ contractDirection: 'consumption', valueDirection: 'consumption' })
    const { result, underlay } = await november()
    expect(result.readyForPricing).toBe(1)
    expect(underlay.energy_direction).toBe('consumption')
  })

  it('a production contract with valid compensation and production values is ready (control)', async () => {
    seed({ contractDirection: 'production', snapshot: { production }, valueDirection: 'production' })
    const { result, underlay } = await november()
    expect(result.readyForPricing).toBe(1)
    expect(underlay.energy_direction).toBe('production')
  })

  it('holds consumption values under a production-only contract', async () => {
    seed({ contractDirection: 'production', snapshot: { production }, valueDirection: 'consumption' })
    const { result, underlay, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(underlay.readiness_status).toBe('blocked')
    expect(has(warnings, 'energy_direction_contract_mismatch')).toBe(true)
  })

  it('holds a negative consumption correction under a production-only contract', async () => {
    seed({ contractDirection: 'production', snapshot: { production }, valueDirection: 'consumption', quantity: '-3.5' })
    const { result, underlay, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(underlay.energy_direction).toBe('consumption_correction')
    expect(has(warnings, 'energy_direction_contract_mismatch')).toBe(true)
  })

  it('holds production values under a consumption contract', async () => {
    seed({ contractDirection: 'consumption', snapshot: { production }, valueDirection: 'production' })
    const { result, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(has(warnings, 'energy_direction_contract_mismatch')).toBe(true)
  })

  it('holds values when neither the contract nor its snapshot states a direction', async () => {
    seed({ contractDirection: null, valueDirection: 'consumption' })
    const { result, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(has(warnings, 'energy_direction_missing')).toBe(true)
  })
})

describe('FK-13 U4 net_production is read the way the database reads it', () => {
  it('holds a net production series for review instead of billing it as gross production', async () => {
    seed({ contractDirection: 'production', snapshot: { production }, valueDirection: 'net_production' })
    const { result, underlay, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(underlay.readiness_status).toBe('blocked')
    expect(has(warnings, 'energy_direction_net_series_unsupported')).toBe(true)
  })

  it('holds a net production series under a consumption contract too', async () => {
    seed({ contractDirection: 'consumption', valueDirection: 'net_production' })
    const { result, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(has(warnings, 'energy_direction_net_series_unsupported')).toBe(true)
  })
})

// Row 4v: gross for the first half and net for the second half does not overlap, so the interval check let it through.
describe('gross and net consumption on the same metering point', () => {
  it('holds a period that mixes the two series', async () => {
    seed({ contractDirection: 'consumption', valueDirection: 'consumption' })
    const [value] = tables.normalized_metering_values
    const middle = '2026-11-15T23:00:00.000Z'
    tables.normalized_metering_values = [
      { ...value, period_end: middle },
      { ...value, id: uuid(12), period_start: middle, direction: 'net_consumption' },
    ]
    const { result, warnings } = await november()
    expect(result.readyForPricing).toBe(0)
    expect(has(warnings, 'consumption_series_mixed')).toBe(true)
  })

  it('bills a pure net consumption series as before', async () => {
    seed({ contractDirection: 'consumption', valueDirection: 'net_consumption' })
    expect((await november()).result.readyForPricing).toBe(1)
  })
})
