// finding: owner decision 2026-12-19 (9) — produced volume on the invoice
// The customer's production (kWh) in the period is shown on the consumption invoice as information. A production or
// net_production series on the same metering point and supply period is summed when the underlay is planned and kept
// on the consumption underlay; pricing adds a 0 kr information line. net_production is never billed as consumption and
// its own underlay stays held for review.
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
        return { data: commands.map((_, index) => `00000000-0000-4000-8000-0000000090${index.toString().padStart(2, '0')}`), error: null }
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

const uuid = (n: number) => `fc900000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8)
// November 2026 is winter time: the civil and normal-time months coincide.
const START = '2026-10-31T23:00:00.000Z', END = '2026-11-30T23:00:00.000Z'

function seed(input: { contractDirection: string; snapshot?: Row; values: Array<{ direction: string; quantity: string }> }) {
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
  tables.normalized_metering_values = input.values.map((value, index) => ({
    id: uuid(50 + index), company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: uuid(10), customer_site_id: uuid(10),
    period_start: START, period_end: END, quantity_kwh: value.quantity, unit: 'kWh', direction: value.direction,
    revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
    price_area: 'SE3', metadata: {}, source_message_id: uuid(40 + index), product_code: '8716867000030', register_code: String(index),
  }))
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function november() {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-11' })
  const byDirection = (direction: string) => stored.find(({ underlay }) => underlay.energy_direction === direction)?.underlay
  return { result, consumption: byDirection('consumption'), production: byDirection('production') }
}

beforeEach(() => { vi.resetModules() })

describe('produced volume is kept on the consumption underlay', () => {
  it('sums a gross production series of the same meter and period, while production stays its own underlay', async () => {
    seed({ contractDirection: 'consumption', values: [{ direction: 'consumption', quantity: '410.5' }, { direction: 'production', quantity: '123.25' }] })
    const { consumption, production } = await november()
    expect(consumption?.total_kwh).toBe('410.5')
    expect(consumption?.readiness_status).toBe('ready')
    expect((consumption?.payload as Row).production_information).toEqual({
      produced_kwh: '123.25', series: 'production', source_row_count: 1, period_start: START, period_end: END,
    })
    // Production under a consumption contract is still not billed.
    expect(production?.readiness_status).toBe('blocked')
  })

  it('shows a net production series as produced volume but never bills it as consumption', async () => {
    seed({ contractDirection: 'consumption', values: [{ direction: 'consumption', quantity: '300' }, { direction: 'net_production', quantity: '80.5' }] })
    const { result, consumption, production } = await november()
    expect(consumption?.total_kwh).toBe('300')
    expect((consumption?.payload as Row).production_information).toMatchObject({ produced_kwh: '80.5', series: 'net_production' })
    expect(production?.readiness_status).toBe('blocked')
    expect(result.results.flatMap((row) => row.warnings).some((w) => w.startsWith('energy_direction_net_series_unsupported:'))).toBe(true)
  })

  it('adds nothing when the period has no production', async () => {
    seed({ contractDirection: 'consumption', values: [{ direction: 'consumption', quantity: '410.5' }] })
    const { consumption } = await november()
    expect(consumption?.payload).not.toHaveProperty('production_information')
  })
})
