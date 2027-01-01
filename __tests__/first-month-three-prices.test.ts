import { expect, it, vi } from 'vitest'
import { prepareInternalMonthlyDrafts } from '@/lib/billing/internalMonthlyDrafts'
import { estimateFromHistory, missingWindows } from '@/lib/billing/consumptionEstimate'
import { correctionAmounts } from '@/lib/billing/estimateCorrections'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'
import type { OpenEstimateCorrection } from '@/lib/pricing/estimateCorrectionLines'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/billing/estimatedConsumption', () => ({}))
vi.mock('@/lib/billing/invoiceReadiness', () => ({}))
type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Row>, interval: {} as Row, spot: 0, corrections: [] as OpenEstimateCorrection[],
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/billing/monthlyDraftSettings', () => ({ readMonthlyDraftMode: async () => ({ provider: null, environment: 'test' }) }))
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({ ensureSpotPricesForBillingMonth: async () => ({ imported: false }) }))
vi.mock('@/lib/pricing/priceSourceResolver', () => ({
  resolvePricingConfiguration: async () => ({
    baseComponents: [
      { sourceType: 'fixed', weightPercent: 100 - state.spot },
      { sourceType: 'spot', weightPercent: state.spot },
    ].filter(x => x.weightPercent),
    priceComponents: [{
      componentType: 'fixed_monthly_fee', name: 'Månadsavgift', calculationType: 'fixed_monthly',
      amount: 40, unit: 'sek_month', vatApplicable: true
    }],
    vatRate: 0.25, warnings: [],
  }),
  resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 1.2, spotSekPerKwh: null }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const row = state.rows[table]
      const q = {
        select: () => q, eq: (k: string, v: unknown) => { if (row) expect(row[k], table + '.' + k).toBe(v); return q },
        in: () => q, single: async () => ({ data: row, error: null }), maybeSingle: async () => ({ data: row, error: null }),
        limit: async () => { expect(['pricing_runs', 'customer_invoices', 'invoice_export_items']).toContain(table); return { data: [], error: null } },
      }
      return q
    },
    rpc: async (name: string, args: Row) => {
      const u = state.rows.billing_underlays
      expect(args.p_company_id).toBe(u.company_id)
      switch (name) {
        case 'gridex_billing_month_ready_v1': return { data: true, error: null }
        case 'ediel_require_invoice_source_copies_available_v1': return { data: null, error: null }
        case 'gridex_read_billing_underlay_source_basis_v1': return {
          data: [{
            id: u.id, qualified: true, correctionRequired: false, totalKwh: String(u.total_kwh), sourceBasisHash: 'a'.repeat(64),
          }], error: null
        }
        case 'gridex_read_interval_pricing_snapshot_v1': return { data: state.interval, error: null }
        case 'gridex_read_estimate_corrections_for_underlay_v1': return { data: state.corrections, error: null }
        default: throw Error(name)
      }
    },
  }
}))

const id = (n: number) => '49000000-0000-4000-8000-' + String(n).padStart(12, '0')
const companyId = id(1), contractId = id(2)
const hour = 3600000
function calendar(month: 11 | 12) {
  const beginning = Date.UTC(2026, month - 1, 1) - hour
  const time = (i: number) => new Date(beginning + i * hour).toISOString()
  const hours = month === 11 ? 720 : 744
  const items = Array.from({ length: hours }, (_, i) => ({
    id: id(i + 100), company_id: companyId, billing_underlay_id: id(month),
    period_start: time(i), period_end: time(i + 1), quantity_kwh: 1
  }))
  function prepare(estimated: boolean) {
    const type = state.spot === 100 ? 'variable_hourly' : state.spot ? 'mixed' : 'fixed'
    const snapshot = { contract_type: type, vat_rate: 0.25, interval_resolution: state.spot ? 'hourly' : 'monthly' }
    state.rows = {
      billing_underlays: {
        id: id(month), company_id: companyId, customer_id: id(3), metering_point_id: id(4),
        contract_id: contractId, underlay_year: 2026, underlay_month: month, total_kwh: hours, price_area: 'SE3',
        status: 'validated', readiness_status: 'ready', energy_direction: 'consumption', settlement_type: 'invoice',
        currency: 'SEK', missing_values_count: 0, billing_period_start: time(0), billing_period_end: time(hours),
        contract_price_snapshot_id: id(5), pricing_snapshot: snapshot, payload: estimated ? { estimate: { id: id(6) } } : {}
      },
      customer_contracts: {
        id: contractId, company_id: companyId, status: 'active', actual_start_date: '2026-11-01',
        fixed_price_ore_per_kwh: 120, contract_type: type
      },
      contract_price_snapshots: { id: id(5), company_id: companyId, contract_id: contractId, snapshot_json: snapshot },
    }
    state.interval = {
      items, prices: items.map((x, i) => ({
        id: id(1000 + i), source: 'prov', price_area: 'SE3', resolution: 'hourly',
        time_start: x.period_start, time_end: x.period_end, sek_per_kwh: month === 12 ? 2 : i < hours / 2 ? 0.8 : 1.2
      })),
      policies: [{ source_key: 'prov', priority: 1 }], receipt: {
        schema_version: 1, company_id: companyId, billing_underlay_id: id(month),
        price_area: 'SE3', required_resolution: 'hourly', period_start: time(0), period_end: time(hours),
        item_count: hours, price_count: hours, policy_count: 1, fingerprint: 'b'.repeat(64)
      }
    }
  }
  const draft = async () => (await prepareInternalMonthlyDrafts({ companyId, periodMonth: '2026-' + month, runId: id(7), lockToken: id(8) }, 'test', [id(month)]))[0]
  return { items, prepare, draft, time }
}

it.each([
  { name: 'Timpris', spot: 100, november: 760, december: 1528, rate: 0.8 },
  { name: 'Fast pris', spot: 0, november: 904, december: 932.8, rate: 1.2 },
  { name: 'Mix', spot: 50, november: 832, december: 1230.4, rate: 1 },
])('$name med fyra saknade timmar och omräkning på nästa utkast', async plan => {
  state.spot = plan.spot
  state.corrections = []
  const nov = calendar(11)
  const windows = missingWindows(nov.items.slice(4), nov.time(0), nov.time(720))
  const basis = { windows, stepMs: hour, history: [] }
  expect(windows).toEqual([{ start: Date.parse(nov.time(0)), end: Date.parse(nov.time(4)) }])
  expect(estimateFromHistory({ ...basis, annualKwh: null })).toBeNull()
  nov.prepare(false)
  state.rows.billing_underlays.missing_values_count = 4
  await expect(nov.draft()).rejects.toThrow()
  const estimated = estimateFromHistory({ ...basis, annualKwh: 7200 })!
  expect(estimated.estimatedKwh).toBe(4)
  for (const [i, row] of estimated.intervals.entries()) Object.assign(nov.items[i], row)
  nov.prepare(true)
  const preview = { companyId, billingUnderlayId: id(11), persist: false }
  const billed = await calculatePricingPreviewForUnderlay(preview)
  expect(billed.errors).toEqual([])
  const first = await nov.draft()
  expect(first).toMatchObject({ status: 'draft', provider: null, sentAt: null, totalKwh: 720, amountExVat: plan.november, amountIncVat: plan.november * 1.25 })
  expect(first.lines.some(line => line.label.toLowerCase().includes('uppskatt'))).toBe(true)
  for (const change of [-4, 4]) {
    const items = nov.items.map((row, i) => ({ ...row, quantity_kwh: i < 4 ? 1 + change / 4 : 1 }))
    const actualKwh = String(720 + change)
    const actual = await calculatePricingPreviewForUnderlay({ ...preview, actual: { totalKwh: actualKwh, items } })
    expect(actual.errors).toEqual([])
    const delta = correctionAmounts(actual.lines, billed.lines).filter(x => x.amountExVat)
    expect(delta).toEqual([{ vatRate: 0.25, amountExVat: change * plan.rate }])
    const dec = calendar(12)
    dec.prepare(false)
    state.corrections = [{
      correctionId: id(9), originalUnderlayId: id(11), revision: 1, billingMonth: '2026-11',
      billedKwh: '720', actualKwh, partlyApplied: false, vatRate: 0.25, remainingExVat: delta[0].amountExVat
    }]
    const draft = await dec.draft()
    expect(draft.amountExVat).toBeCloseTo(plan.december + change * plan.rate, 2)
    expect(draft.amountIncVat).toBeCloseTo((plan.december + change * plan.rate) * 1.25, 2)
    expect(draft.lines.filter(line => line.label.includes('november 2026'))).toHaveLength(1)
    expect(await dec.draft()).toEqual(draft)
    state.corrections = []
    nov.prepare(true)
  }
}, 30000)
