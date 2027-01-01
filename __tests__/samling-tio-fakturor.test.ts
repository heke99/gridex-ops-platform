// Förhandsgranskade utkast. Endast lokala avtal, mätserier och marknadspriser.
// Beloppen är handräknade i öre. För varje kund jämförs netto, moms och brutto.
import { beforeAll, expect, it, vi } from 'vitest'
import { prepareInternalMonthlyDrafts, type InternalMonthlyDraft } from '@/lib/billing/internalMonthlyDrafts'
import { calculateStatement, type StatementBasis } from '@/lib/production/compensationMonth'
import { productionInvoiceSection } from '@/lib/production/invoiceSection'

type Customer = {
  id: string
  plan: 'fixed' | 'variable_monthly' | 'variable_hourly' | 'mix'
  kwh: number
  fixed?: number
  spot?: number
  markup?: number
  fee?: number
  move?: boolean
  prorate?: boolean
  company?: boolean
  expected: [number, number, number]
}
const cases: Customer[] = [
  // 320 × 1,10 + 39
  { id: 'fast', plan: 'fixed', kwh: 320, fixed: 1.10, fee: 39, expected: [39100, 9775, 48875] },
  // 123,45 × 0,80 + 8,64 i avrundat påslag + 39
  { id: 'rorligt', plan: 'variable_monthly', kwh: 123.45, spot: 0.80, markup: 7, fee: 39, expected: [14640, 3660, 18300] },
  // 2 × 0,45 + 3 × 1,10 + 5 × 0,07. Medelspot på 9 kr får inte väljas.
  { id: 'timme', plan: 'variable_hourly', kwh: 5, spot: 9, markup: 7, expected: [455, 114, 569] },
  // 160 × 1,10 + 240 × 0,60 + 400 × 0,07 + 39
  { id: 'mix', plan: 'mix', kwh: 400, fixed: 1.10, spot: 0.60, markup: 7, fee: 39, expected: [38700, 9675, 48375] },
  // 2 500 × (0,72 + 0,06) + 59
  { id: 'foretag', company: true, plan: 'variable_monthly', kwh: 2500, spot: 0.72, markup: 6, fee: 59, expected: [200900, 50225, 251125] },
  // 65 × 0,90 + 15/30 av 30 respektive hela avgiften 39.
  { id: 'flytt-del', plan: 'fixed', kwh: 65, fixed: 0.90, move: true, fee: 30, prorate: true, expected: [7350, 1838, 9188] },
  { id: 'flytt-hel', plan: 'fixed', kwh: 65, fixed: 0.90, move: true, fee: 39, expected: [9750, 2438, 12188] },
  // Enbart månadsavgift. 9,995 kr moms avrundas till 10,00.
  { id: 'noll', plan: 'fixed', kwh: 0, fixed: 1, fee: 39.98, expected: [3998, 1000, 4998] },
  { id: 'sol-privat', plan: 'fixed', kwh: 100, fixed: 0.80, expected: [8000, 2000, 10000] },
  { id: 'sol-foretag', company: true, plan: 'fixed', kwh: 100, fixed: 0.80, expected: [8000, 2000, 10000] },
]
const companyId = '54500000-0000-4000-8000-000000000001'
const underlay = (c: Customer) => '54500000-0000-4000-8001-' + String(cases.indexOf(c) + 1).padStart(12, '0')
const periodMonth = '2026-11'

type Row = Record<string, unknown>
function records(c: Customer): Record<string, Row> {
  const start = c.move ? '2026-11-16' : '2026-11-01'
  const contract = 'avtal-' + c.id, snapshot = 'pris-' + c.id
  return {
    billing_underlays: {
      id: underlay(c), company_id: companyId, customer_id: c.id, metering_point_id: 'punkt-' + c.id, contract_id: contract,
      underlay_year: 2026, underlay_month: 11, billing_period_start: start, billing_period_end: '2026-12-01',
      status: 'validated', readiness_status: 'ready', currency: 'SEK', price_plan_version_id: c.id, energy_direction: 'consumption',
      settlement_type: 'invoice', total_kwh: c.kwh, price_area: 'SE3', contract_price_snapshot_id: snapshot, missing_values_count: 0,
    },
    customer_contracts: { id: contract, company_id: companyId, status: 'active', actual_start_date: start,
      customer_type: c.company ? 'business' : 'private', contract_type: c.plan },
    contract_price_snapshots: { id: snapshot, company_id: companyId, contract_id: contract,
      snapshot_json: { contract_type: c.plan, vat_rate: 0.25, interval_resolution: c.plan === 'variable_hourly' ? 'hourly' : 'monthly' } },
  }
}

function lookup(table: string) {
  const queries = new Set(['customer_invoices', 'invoice_export_items', 'pricing_runs'])
  let rows = queries.has(table) ? [] : cases.map(c => records(c)[table])
  const single = async () => ({ data: rows.length === 1 ? rows[0] : null, error: null })
  const query = {
    select: () => query,
    eq: (field: string, value: unknown) => { rows = rows.filter(r => r[field] === value); return query },
    in: (field: string, values: unknown[]) => { rows = rows.filter(r => values.includes(r[field])); return query },
    limit: async (n: number) => ({ data: rows.slice(0, n), error: null }),
    single, maybeSingle: single,
  }
  return query
}

function hours() {
  const id = underlay(cases.find(c => c.plan === 'variable_hourly')!)
  const t = ['2026-10-31T23:00:00.000Z', '2026-11-01T00:00:00.000Z', '2026-11-01T01:00:00.000Z']
  return {
    items: [2, 3].map((quantity_kwh, i) => ({ id: 'm' + i, company_id: companyId, billing_underlay_id: id,
      period_start: t[i], period_end: t[i+1], quantity_kwh })),
    prices: [0.45, 1.10].map((sek_per_kwh, i) => ({ id: 'p' + i, source: 'prov', price_area: 'SE3', resolution: 'hourly',
      time_start: t[i], time_end: t[i+1], sek_per_kwh })),
    policies: [{ source_key: 'prov', priority: 1 }],
    receipt: { schema_version: 1, company_id: companyId, billing_underlay_id: id, price_area: 'SE3',
      required_resolution: 'hourly', period_start: t[0], period_end: '2026-11-30T23:00:00.000Z',
      item_count: 2, price_count: 2, policy_count: 1, fingerprint: 'a'.repeat(64) },
  }
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => lookup(table),
  rpc: async (name: string, args: { p_underlay_ids: string[] }) => {
    switch (name) {
      case 'gridex_billing_month_ready_v1': return { data: true }
      case 'gridex_read_estimate_corrections_for_underlay_v1': return { data: [] }
      case 'ediel_require_invoice_source_copies_available_v1': return { data: null }
      case 'gridex_read_interval_pricing_snapshot_v1': return { data: hours() }
      case 'gridex_read_billing_underlay_source_basis_v1':
        return { data: args.p_underlay_ids.map(id => ({ id, qualified: true, correctionRequired: false,
          sourceBasisHash: 'b'.repeat(64), totalKwh: cases.find(c => underlay(c) === id)!.kwh })) }
      default: throw Error('Okänt anrop ' + name)
    }
  },
} }))
vi.mock('@/lib/billing/monthlyDraftSettings', () => ({ readMonthlyDraftMode: async () => ({ provider: null, environment: 'test' }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({ ensureSpotPricesForBillingMonth: async () => ({ imported: false }) }))
vi.mock('@/lib/pricing/priceSourceResolver', () => ({
  resolvePricingConfiguration: async ({ underlay }: { underlay: { customerId: string } }) => {
    const c = cases.find(row => row.id === underlay.customerId)!
    const baseComponents = []
    if (c.fixed) baseComponents.push({ sourceType: 'fixed', weightPercent: c.plan === 'mix' ? 40 : 100, fixedPriceSekPerKwh: c.fixed })
    if (c.spot) baseComponents.push({ sourceType: 'spot', weightPercent: c.plan === 'mix' ? 60 : 100 })
    const priceComponents = []
    if (c.fee) priceComponents.push({ componentType: 'fixed_monthly_fee', name: 'Månadsavgift', calculationType: 'fixed_monthly',
      amount: c.fee, unit: 'sek_month', vatApplicable: true, periodizationMode: c.prorate ? 'prorated_by_days' : 'full',
      metadata: c.prorate ? { proration_policy: 'prorated_by_days' } : {} })
    if (c.markup) priceComponents.push({ componentType: 'markup_ore_per_kwh', name: 'Påslag', calculationType: 'per_kwh',
      amount: c.markup, unit: 'ore_per_kwh', vatApplicable: true })
    return { baseComponents, priceComponents, vatRate: 0.25, warnings: [] }
  },
  resolveBasePriceSourceValues: async ({ pricePlanVersionId }: { pricePlanVersionId: string }) => ({
    spotSekPerKwh: cases.find(c => c.id === pricePlanVersionId)?.spot ?? null,
  }),
}))

let drafts: InternalMonthlyDraft[]
beforeAll(async () => {
  drafts = await prepareInternalMonthlyDrafts({ companyId, periodMonth, runId: 'prov', lockToken: 'prov' },
    'test', cases.map(underlay).reverse())
  expect(drafts).toHaveLength(10)
  expect(new Set(drafts.map(draft => draft.id)).size).toBe(10)
})

it.each(cases)('utkast på öret för $id', c => {
  const draft = drafts.find(row => row.billingUnderlayId === underlay(c))!
  expect(draft).toMatchObject({ billingUnderlayId: underlay(c), status: 'draft', provider: null, sentAt: null, totalKwh: c.kwh })
  expect([draft.amountExVat, draft.vatAmount, draft.amountIncVat]).toEqual(c.expected.map(ore => ore / 100))
  if (c.id.startsWith('sol-')) checkSolar(c, Math.round(draft.amountIncVat * 100))
})

function checkSolar(c: Customer, gross: number) {
  const day = '2026-11-01', at = (i: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + i * 900000).toISOString()
  const scope = { companyId, customerId: c.id, periodMonth }
  const input: StatementBasis = {
    ...scope, firstDay: day, lastDay: day, meteringPointId: 'produktion', supplyPeriodId: 'period', priceArea: 'SE3',
    contractId: null, contractSnapshotId: null, contractProduction: null, cancelled: false, isAgent: false, mandates: [],
    confirmedFeeVatPercent: null, exemptionWarningDistanceSek: null,
    models: [{ id: 'villkor', sequence: 1, validFrom: day, selfBillingTerms: null, spotPaymentAccepted: false,
      model: { kind: 'quarter_hour', name: 'Kvart', adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0',
        accountingApproval: 'Ekonomi', sharedUnusedCompensated: false, negativePrice: 'pay_negative_spot_only' } }],
    vatStatuses: [{ id: 'moms', status: c.company ? 'taxable' : 'exempt', sequence: 1, validFrom: day, vatNumber: null,
      decisionDate: null, registeredForOtherBusiness: false, decisionRef: null, statedBy: 'Kunden', statedAt: day, createdAt: at(0) }],
    intervals: Array.from({ length: 96 }, (_, i) => ({ id: String(i), sourceMessageId: 'kalla', start: at(i), end: at(i+1),
      kwh: i < 5 ? '1' : '0', qualityStatus: null, qualityEstablished: true, qualified: true, billingStatus: 'billable', billingGateStatus: 'eligible' })),
    spotPrices: Array.from({ length: 96 }, (_, i) => ({ id: String(i), start: at(i), source: 'prov',
      orePerKwh: String([50, 2, 1, 0, -10][i] ?? 0) })),
  }
  // 48 + 0 + 0 + 0 + 0 öre. Företagets ersättning inkluderar ytterligare 12 öre moms.
  const result = calculateStatement(input)
  expect(result).toMatchObject({ invoiceable: true, holds: [], amountSekExVat: 0.48 })
  const section = productionInvoiceSection(scope, [{ ...scope, id: 'avrakning', supplyPeriodId: input.supplyPeriodId,
    meteringPointId: input.meteringPointId, invoiceable: result.invoiceable, result }], String(gross))
  expect(section).toMatchObject({ feeOre: '0', compensationOre: c.company ? '60' : '48', amountToPayOre: c.company ? '9940' : '9952' })
}
