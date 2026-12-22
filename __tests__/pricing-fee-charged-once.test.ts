// AVT-018 and row 4v: the monthly fee once per contract and month, and a portfolio fee per invoice
// once on a consolidated invoice. The engine and the calculator are real; only the tables are kept in memory.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'

type Row = Record<string, unknown>
const store = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, components: [] as Row[], run: 0 }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const tests: Array<(row: Row) => boolean> = []
    const read = () => (store.tables[table] ?? []).filter((row) => tests.every((test) => test(row)))
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { tests.push((row) => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { tests.push((row) => values.includes(row[key])); return query },
      gt: (key: string, value: number) => { tests.push((row) => Number(row[key]) > value); return query },
      single: async () => ({ data: read()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: read()[0] ?? null, error: null }),
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: read(), error: null }).then(done),
    }
    return query
  },
  rpc: async (name: string, args: Row) => {
    if (name === 'gridex_manual_invoice_lines_for_pricing_v1') return { data: [], error: null }
    if (name === 'gridex_read_billing_underlay_source_basis_v1') {
      return { data: [{ id: (args.p_underlay_ids as string[])[0], qualified: false, correctionRequired: false, sourceBasisHash: null }], error: null }
    }
    if (name === 'ediel_require_invoice_source_copies_available_v1') return { data: null, error: null }
    if (name !== 'gridex_persist_pricing_run') throw new Error(`Unexpected command: ${name}`)
    const id = `run-${store.run += 1}`
    for (const old of store.tables.pricing_runs) if (old.billing_underlay_id === args.p_billing_underlay_id) old.status = 'superseded'
    const result = args.p_result as { status: string; lines: Row[] }
    store.tables.pricing_runs.push({ id, company_id: args.p_company_id, billing_underlay_id: args.p_billing_underlay_id, status: result.status })
    for (const line of result.lines) store.tables.pricing_preview_lines.push({ ...line, company_id: args.p_company_id, pricing_run_id: id })
    return { data: id, error: null }
  },
} }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined }))
vi.mock('@/lib/pricing/priceSourceResolver', () => ({
  resolvePricingConfiguration: async () => ({
    baseComponents: [{ sourceType: 'fixed', weightPercent: 100 }], priceComponents: store.components, vatRate: 0.25, warnings: [],
  }),
  resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 1 }),
}))
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({ ensureSpotPricesForBillingMonth: async () => ({ imported: false }) }))

const monthlyFee = { componentType: 'monthly_fee', name: 'Månadsavgift', calculationType: 'fixed_monthly', amount: 32, unit: 'sek_month', vatApplicable: true }
const portfolioFee = { componentType: 'portfolio_management_fee', componentCode: 'portfolio_management_fee', name: 'Portföljförvaltningsavgift',
  calculationType: 'fixed_once', amount: 100, unit: 'sek_invoice', vatApplicable: true }

const underlay = (id: string, patch: Row = {}): Row => ({
  id, company_id: 'c1', customer_id: 'k1', contract_id: 'a1', metering_point_id: 'm1', underlay_year: 2026, underlay_month: 9,
  billing_period_start: '2026-09-01', billing_period_end: '2026-10-01', total_kwh: 10, price_area: 'SE3', status: 'validated', readiness_status: 'ready',
  energy_direction: 'consumption', settlement_type: 'invoice', pricing_snapshot: { contract_type: 'fixed', vat_rate: 0.25 }, ...patch,
})
const contract = (id: string, patch: Row = {}): Row => ({
  id, company_id: 'c1', status: 'active', actual_start_date: '2026-01-01', fixed_price_ore_per_kwh: 100, consolidated_invoice: false, ...patch,
})
const price = (id: string) => calculatePricingPreviewForUnderlay({ companyId: 'c1', billingUnderlayId: id, persist: true })
const fee = async (id: string, type: string) => {
  const result = await price(id)
  expect(result.status).toBe('success')
  return result.lines.filter((line) => line.lineType === type).reduce((sum, line) => sum + line.amountExVat, 0)
}

beforeEach(() => {
  store.run = 0
  store.components = [monthlyFee]
  store.tables = { billing_underlays: [underlay('u1')], customer_contracts: [contract('a1')], pricing_runs: [], pricing_preview_lines: [] }
})

describe('hel månadsavgift en gång per avtal och månad (AVT-018)', () => {
  it.each([
    ['en dags leverans', { billing_period_start: '2026-09-30' }],
    ['28 dagar', { underlay_month: 2, billing_period_start: '2026-02-01', billing_period_end: '2026-03-01' }],
    ['31 dagar', { underlay_month: 10, billing_period_start: '2026-10-01', billing_period_end: '2026-11-01' }],
    ['noll kWh', { total_kwh: 0 }],
  ])('%s ger 32 kr', async (_name, patch) => {
    store.tables.billing_underlays = [underlay('u1', patch)]
    expect(await fee('u1', 'monthly_fee')).toBe(32)
  })

  it('två delperioder ger 32 kr tillsammans, även efter omkörning', async () => {
    store.tables.billing_underlays = [underlay('u1', { billing_period_end: '2026-09-15' }), underlay('u2', { billing_period_start: '2026-09-15' })]
    expect([await fee('u1', 'monthly_fee'), await fee('u2', 'monthly_fee')]).toEqual([32, 0])
    expect([await fee('u1', 'monthly_fee'), await fee('u2', 'monthly_fee')]).toEqual([32, 0])
  })

  it('en ersatt period som överlappar tar inte avgiften från den gällande', async () => {
    store.tables.billing_underlays = [underlay('u1'), underlay('u2', { billing_period_end: '2026-09-15' })]
    await fee('u1', 'monthly_fee')
    expect(await fee('u2', 'monthly_fee')).toBe(32)
  })

  it('varje anläggning på en samlingsfaktura har sin egen månadsavgift', async () => {
    store.tables.customer_contracts = [contract('a1', { consolidated_invoice: true }), contract('a2', { consolidated_invoice: true })]
    store.tables.billing_underlays = [underlay('u1'), underlay('u2', { contract_id: 'a2', metering_point_id: 'm2' })]
    expect([await fee('u1', 'monthly_fee'), await fee('u2', 'monthly_fee')]).toEqual([32, 32])
  })
})

describe('portföljavgift per faktura (rad 4v)', () => {
  beforeEach(() => {
    store.components = [portfolioFee]
    store.tables.billing_underlays = [underlay('u1'), underlay('u2', { contract_id: 'a2', metering_point_id: 'm2' })]
  })

  it('tas ut en gång på samlingsfakturan', async () => {
    store.tables.customer_contracts = [contract('a1', { consolidated_invoice: true }), contract('a2', { consolidated_invoice: true })]
    expect([await fee('u1', 'portfolio_management_fee'), await fee('u2', 'portfolio_management_fee')]).toEqual([100, 0])
  })

  it('tas ut på varje faktura när anläggningarna faktureras var för sig', async () => {
    store.tables.customer_contracts = [contract('a1'), contract('a2')]
    expect([await fee('u1', 'portfolio_management_fee'), await fee('u2', 'portfolio_management_fee')]).toEqual([100, 100])
  })
})
