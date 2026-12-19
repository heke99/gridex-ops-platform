// finding: ägarbeslut 2026-12-19 — de extra dagarna efter kalenderslutet faktureras faktiskt (verklig billing gate)
// End to end through the underlay engine with the real billing gate (not mocked): the days after the civil end, up to the
// confirmed market end or the stored notice-period end, are billed with no warning; days after the cap are not billed and
// raise no warning either; a move-out termination is never extended. Two companies.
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
vi.mock('@/lib/billing/consumptionEstimate', () => ({
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [],
}))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'requested' }))


const uuid = (n: number) => `5e500000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), CU = uuid(3), MP = uuid(4), SP = uuid(5), CT = uuid(6), SNAP = uuid(7), PV = uuid(8), SITE = uuid(10)
// November 2026 is winter time. Civil end 10 November (billing to 10 Nov 23:00Z); market end 16 Nov 00:00 local.
const START = '2026-10-31T23:00:00.000Z', CIVIL_END = '2026-11-10T23:00:00.000Z', MARKET_END = '2026-11-15T23:00:00.000Z'

function day(n: number) {
  const start = new Date(Date.parse(START) + n * 86_400_000).toISOString()
  const end = new Date(Date.parse(START) + (n + 1) * 86_400_000).toISOString()
  return {
    id: uuid(100 + n), company_id: C, customer_id: CU, metering_point_id: MP, supply_period_id: SP, site_id: SITE, customer_site_id: SITE,
    period_start: start, period_end: end, quantity_kwh: '10', unit: 'kWh', direction: 'consumption',
    revision_status: 'current', revision_number: 1, billing_status: 'billable', billing_gate_status: 'eligible',
    source_metering_value_id: uuid(300 + n), product_code: null, quality_status: null,
    // The real billing gate runs: the native owner's qualified basis and the stored proof written after the Z05.
    billing_source_basis: { version: 1, qualified: true, normalizedValueId: uuid(100 + n), sourceMessageId: uuid(40),
      quantityKwh: '10', quantityType: '136', productCode: null, quality: null, qualityEstablished: true },
    billing_source_message: { id: uuid(40), company_id: C, message_family: 'UTILTS', status: 'validated' },
    billing_gate_snapshot: { status: 'eligible', contract_id: CT, normalized_metering_value_id: uuid(100 + n), source_message_id: uuid(40),
      supply_source_basis: { qualified: true, activated: true, companyId: C, customerId: CU, meteringPointId: MP, periodId: SP,
        currentSourceMessageId: uuid(42), marketStateVersion: 2, marketEndAt: MARKET_END } },
    price_area: 'SE3', metadata: {}, source_message_id: uuid(40),
  }
}

function seed(input: {
  siteMoveOut?: string | null; customerMovedOut?: string | null; terminationReason?: string; plannedEndReason?: string
  contractEnd?: string; contractEndedAt?: string | null; priceValidTo?: string | null
  /** planned_contract_end_on of the latest notice receipt; null = a receipt without a planned end. */
  noticePlannedEnd?: string | null
} = {}) {
  stored.length = 0
  tables.customer_supply_periods = [{
    id: SP, company_id: C, customer_id: CU, metering_point_id: MP, contract_id: CT, site_id: SITE, customer_site_id: SITE,
    status: 'ended', source: 'ediel_qualified_source', source_message_id: uuid(41), source_end_message_id: uuid(42),
    start_date: '2026-01-01', end_date: '2026-11-10', market_start_at: '2025-12-31T23:00:00Z', market_end_at: MARKET_END,
    market_state_version: 2, metadata: input.plannedEndReason ? { planned_end_reason: input.plannedEndReason } : {},
  }]
  tables.customer_contracts = [{
    id: CT, company_id: C, customer_id: CU, metering_point_id: MP, status: 'terminated', starts_at: '2026-01-01', ends_at: input.contractEnd ?? null,
    actual_start_date: '2026-01-01', notice_months: 1,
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
  tables.notice_receipts = input.noticePlannedEnd !== undefined ? [{
    company_id: C, customer_id: CU, contract_id: CT, recorded_order: 1, planned_contract_end_on: input.noticePlannedEnd,
  }] : []
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function run(companyId: string) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId, billingMonth: '2026-11' })
  return { result, warnings: result.results.flatMap(r => r.warnings) }
}

const lastItemEnd = (items: Row[]) => items.map(item => String(item.period_end)).sort().at(-1)
const remap = (value: unknown): unknown =>
  typeof value === 'string' && /^5e500000-0000-4000-8000-/.test(value) ? value.replace('5e500000', '5e600000') : value
const B = remap(C) as string
function addCompanyB() {
  const asCompanyB = (rows: Row[]) => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, key === 'company_id' ? B : value && typeof value === 'object' && !Array.isArray(value)
      ? JSON.parse(JSON.stringify(value).replaceAll('5e500000', '5e600000')) : remap(value)])))
  for (const table of ['customer_supply_periods', 'customer_contracts', 'customer_sites', 'customers',
    'contract_price_snapshots', 'normalized_metering_values']) {
    tables[table] = [...tables[table], ...asCompanyB(tables[table])]
  }
}

beforeEach(() => { vi.resetModules() })

describe('end to end: the extra days after the civil end are billed through the real gate', () => {
  it('A (tillsvidare, no notice) to the market end; B (stored notice end 13 Nov) to the notice end', async () => {
    seed()
    addCompanyB()
    tables.notice_receipts = [{ company_id: B, customer_id: remap(CU), contract_id: remap(CT), recorded_order: 1,
      planned_contract_end_on: '2026-11-13' }]
    const a = await run(C)
    const b = await run(B)
    expect(a.warnings).toEqual([])
    expect(b.warnings).toEqual([])
    expect(a.result.readyForPricing).toBe(1)
    expect(b.result.readyForPricing).toBe(1)
    const [storedA, storedB] = stored
    expect(storedA.underlay.billing_period_end).toBe(MARKET_END)
    expect(lastItemEnd(storedA.items)).toBe(MARKET_END)
    // 15 days: 1-15 November.
    expect(storedA.items.reduce((sum, item) => sum + Number(item.quantity_kwh), 0)).toBe(150)
    expect(storedB.underlay.customer_id).toBe(remap(CU))
    expect(storedB.underlay.billing_period_end).toBe('2026-11-13T23:00:00.000Z')
    expect(storedB.items.reduce((sum, item) => sum + Number(item.quantity_kwh), 0)).toBe(130)
  })

  it('a fixed-term contract ended by its supply end bills to min(market end, ends_at), ignoring the stamped ended_at', async () => {
    seed({ contractEnd: '2026-11-12' })
    const { result, warnings } = await run(C)
    expect(warnings).toEqual([])
    expect(result.readyForPricing).toBe(1)
    expect(stored[0].underlay.billing_period_end).toBe('2026-11-12T23:00:00.000Z')
  })

  it('negative: a move-out termination and a stored move-out stop at the civil end / move-out day', async () => {
    seed({ terminationReason: 'move_out' })
    await run(C)
    expect(stored.at(-1)!.underlay.billing_period_end).toBe(CIVIL_END)
    seed({ siteMoveOut: '2026-11-11' })
    const { warnings } = await run(C)
    expect(warnings).toEqual([])
    expect(stored.at(-1)!.underlay.billing_period_end).toBe('2026-11-11T23:00:00.000Z')
  })

  it('negative: a value after the extension is refused by the gate itself', async () => {
    const { evaluateBillingGate } = await import('@/lib/billing/billingGate')
    seed()
    const row = tables.normalized_metering_values[15] // 16 November, after the market end
    const decision = evaluateBillingGate({ normalizedValue: row, supplyPeriod: tables.customer_supply_periods[0],
      contract: tables.customer_contracts[0], sourceMessage: row.billing_source_message as Row, marketEndExtensionEnd: MARKET_END })
    expect(decision.reasons.map(reason => reason.code)).toContain('supply_period_does_not_cover_value')
  })
})
