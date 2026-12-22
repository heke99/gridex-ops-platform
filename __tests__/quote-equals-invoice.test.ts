// Offert = faktura öre för öre: publicerat erbjudande → sparad offert → avtal → första fakturan,
// och samma siffror i Nordfins fil och Capways fordran. Bara databasen är ersatt (tabeller i minnet).
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, intervals: null as unknown, offer: null as unknown, onboarded: null as unknown }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    let rows = io.tables[table] ?? []
    let one = false
    const keep = (test: (row: Row) => boolean) => { rows = rows.filter(test); return query }
    const query: Record<string, unknown> = {
      select: () => query, order: () => query, limit: () => query, range: () => query,
      eq: (key: string, value: unknown) => keep((row) => row[key] === value),
      in: (key: string, values: unknown[]) => keep((row) => values.includes(row[key])),
      is: (key: string, value: unknown) => keep((row) => (row[key] ?? null) === value),
      not: (key: string, _: string, value: unknown) => keep((row) => (row[key] ?? null) !== value),
      gt: (key: string, value: number) => keep((row) => Number(row[key]) > value),
      insert: (row: Row) => { rows = [{ id: `${table}-1`, ...JSON.parse(JSON.stringify(row)) as Row }]; io.tables[table] = rows; return query },
      single: () => { one = true; return query }, maybeSingle: () => { one = true; return query },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(resolve),
    }
    return query
  }
  const rpc = async (name: string) => {
    if (name === 'gridex_read_interval_pricing_snapshot_v1') return { data: io.intervals, error: null }
    if (name === 'gridex_manual_invoice_lines_for_pricing_v1') return { data: [], error: null }
    throw new Error(`Oväntat databasanrop: ${name}`)
  }
  return { supabaseService: { from, rpc }, createSupabaseServiceRequestClient: () => ({ from, rpc }) }
})
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({ ensureSpotPricesForBillingMonth: async () => ({ imported: false }) }))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: vi.fn() }))
vi.mock('@/lib/energy/resolutionBinding', async (original) => ({
  ...await original<typeof import('@/lib/energy/resolutionBinding')>(),
  loadQuoteEnergyResolution: async () => ({ id: '00000000-0000-4000-8000-000000000050', companyId: '00000000-0000-4000-8000-000000000010', priceArea: 'SE3', gridAreaCode: 'ABC', priceAreaAssurance: { status: 'verified', priceArea: 'SE3' } }), resolutionSnapshot: () => ({ price_area: 'SE3', grid_area_code: 'ABC' }),
}))
vi.mock('@/lib/website/preContractInformationData', async (original) => ({
  ...await original<typeof import('@/lib/website/preContractInformationData')>(), loadPreContractInformation: async () => null,
}))
vi.mock('@/lib/website/publicContracts', async (original) => ({
  ...await original<typeof import('@/lib/website/publicContracts')>(), resolvePublicContractOffer: async () => io.offer,
}))
vi.mock('@/lib/customers/canonicalOnboarding', async (original) => ({
  ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(),
  onboardCustomerGraph: async (graph: unknown) => { io.onboarded = JSON.parse(JSON.stringify(graph)); throw new Error('avtalet_skapat') },
}))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn(), updateLegacyProjection: vi.fn(),
}))

import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildInvoiceFileRow, renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { commercialModelSchema } from '@/lib/pricing/commercialModel'
import { normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'
import { previewEnergyOnlyCharge } from '@/lib/pricing/energyOnlyPreview'
import { calculateOfferQuote } from '@/lib/pricing/offerQuote'
import { projectPublicWebsiteQuoteData } from '@/lib/pricing/publicWebsiteQuote'
import type { WebsiteQuoteRecord } from '@/lib/pricing/websiteQuotes'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'

const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${n}`
const COMPANY = UUID(10), PLAN = UUID(13), VERSION = UUID(14), PORTFOLIO = UUID(12), UNDERLAY = UUID(30), CONTRACT = UUID(31), SNAPSHOT = UUID(32)
const START = '2027-01-01', SPOT = 0.734567, PORTFOLIO_ORE = 63.4567, SOURCE = 'marknad'
// 1 234,475 kWh i månaden: öret avgörs av hur raderna avrundas.
const MONTH_KWH = 1234.475
const client = { id: 'klient', company_id: COMPANY, scopes: [] } as never

type Case = { name: string; type: string; shares?: [number, number, number]; extra?: Row }
const FIXED = { fixedPriceOrePerKwh: 83.37 }
const CASES: Case[] = [
  { name: 'fast', type: 'fixed', extra: { ...FIXED, spotMarkupOrePerKwh: null, variableFeeOrePerKwh: 3.45 } },
  { name: 'månad', type: 'variable_monthly' },
  { name: 'tim', type: 'variable_hourly' },
  { name: 'kvart', type: 'variable_quarterly' },
  { name: 'portfölj', type: 'portfolio', extra: { spotMarkupOrePerKwh: null, portfolioManagementFeeAmount: 3.33, portfolioManagementFeeUnit: 'percent', portfolioManagementFeeCalculationBase: 'portfolio_cost' } },
  { name: 'mix rörligt och portfölj', type: 'mixed', shares: [37, 63, 0] },
  { name: 'mix rörligt och fast', type: 'mixed', shares: [33, 0, 67], extra: FIXED },
]
const DISCOUNTS: Array<{ label: string; row: Row }> = [
  { label: 'rabatt i kronor', row: { discountValue: 12.34, discountUnit: 'sek_month', discountMonths: 6 } },
  { label: 'rabatt i procent', row: { discountValue: 7.5, discountUnit: 'percent', discountCalculationBase: 'energy_cost_ex_vat', discountMonths: 6 } },
]

function publish({ type, shares, extra }: Case, discount: Row): Row {
  const input: Row = {
    name: 'avtal', contractType: type, customerType: 'both', monthlyFeeSek: 39.2, spotMarkupOrePerKwh: 4.35, startFeeSek: 99.6,
    greenFeeMode: 'ore_per_kwh', greenFeeValue: 1.27, priceAreas: ['SE3'], portfolioId: PORTFOLIO,
    ...(shares ? { spotWeightPercent: shares[0], portfolioWeightPercent: shares[1], fixedWeightPercent: shares[2] } : {}), ...discount, ...extra,
  }
  const pricing = normalizeContractPricing(input as Parameters<typeof normalizeContractPricing>[0])
  const model = commercialModelSchema.parse({
    schema_version: 'gridex_contract_pricing_v6_selection', components: [], invoice_delivery_methods: ['email'],
    price_options: [{
      price_option_reference: 'std', option_code: 'std', customer_name: 'Standard', customer_type: 'both', default: true, selection_required: false,
      internal_description: null, contract_type: type, binding_months: 12, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
      valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 1, version_number: 1, metadata: {},
      area_prices: type === 'fixed' ? [{ price_row_reference: 'se3', price_area: 'SE3', amount: 83.37, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }] : [],
    }],
  })
  return JSON.parse(JSON.stringify({
    id: UUID(11), company_id: COMPANY, price_plan_id: PLAN, price_plan_version_id: VERSION, campaign_version_id: null, product_code: 'avtal',
    public_name: 'Avtal', public_description: null, contract_type: type, energy_direction: 'consumption', billing_model: type, customer_type: 'both',
    monthly_fee_sek: 39.2, invoice_fee_sek: 0, start_fee_sek: 99.6, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh,
    variable_fee_ore_per_kwh: input.variableFeeOrePerKwh ?? null, fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh ?? null,
    green_fee_mode: 'ore_per_kwh', green_fee_value: 1.27,
    spot_weight_percent: shares?.[0] ?? null, portfolio_weight_percent: shares?.[1] ?? null, fixed_weight_percent: shares?.[2] ?? null,
    terms_version: 'v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {}, price_areas: ['SE3'], canonical_offer_reference: 'erbjudande',
    pricing_snapshot: { ...pricing.snapshot, schema_version: model.schema_version, snapshot_schema: model.schema_version, contract_type: type,
      price_options: model.price_options, commercial_components: model.components, invoice_delivery_methods: model.invoice_delivery_methods },
  }))
}

function market(offer: Row): Record<string, Row[]> {
  const now = new Date().toISOString()
  return {
    company_market_price_sources: [{ company_id: COMPANY, enabled: true, source_key: SOURCE, priority: 1, max_age_minutes: 600, allow_indicative_latest: true,
      supported_resolutions: ['monthly', 'hourly', 'quarterly'], price_areas: ['SE3'], portfolio_policy: 'require_locked_period_price' }],
    market_price_previews: [{ id: 'forhandspris', provider: SOURCE, price_area: 'SE3', status: 'active', price_sek_per_kwh: SPOT, reference_period: 'rolling_30_days',
      requested_days: 30, included_days: 30, as_of: now, source_as_of: now, stale_after: '2099-01-01T00:00:00Z', source_resolution: 'hourly,quarter_hour' }],
    spot_price_monthly_summaries: [{ id: 'manadspris', source: SOURCE, price_area: 'SE3', billing_month: '2027-01', average_sek_per_kwh: SPOT, status: 'locked',
      period_start: '2026-12-31T23:00:00Z', period_end: '2027-01-31T23:00:00Z', verified_at: '2027-02-01T01:00:00Z', locked_at: '2027-02-01T02:00:00Z',
      covered_duration_minutes: 44640, expected_duration_minutes: 44640, quality_issues: [], source_checksum: 'kontrollsumma' }],
    price_plan_versions: [{ id: VERSION, company_id: COMPANY, snapshot_json: offer.pricing_snapshot }],
    portfolio_monthly_settlements: [{ id: 'portfoljpris', company_id: COMPANY, portfolio_id: PORTFOLIO, price_area_code: 'SE3', delivery_month: START,
      price_plan_version_id: VERSION, status: 'locked', is_current: true, revision_no: 1, portfolio_price_ore_per_kwh: PORTFOLIO_ORE }],
  }
}

/** Metered intervals of January 2027 with the same total as the month and one price throughout. */
function intervals(type: string) {
  const quarter = type === 'variable_quarterly'
  const step = quarter ? 900_000 : 3_600_000, count = quarter ? 2976 : 744, each = quarter ? 0.414 : 1.659
  const from = Date.parse('2026-12-31T23:00:00Z')
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `r${String(i).padStart(5, '0')}`, start: new Date(from + i * step).toISOString(), end: new Date(from + (i + 1) * step).toISOString(),
    kwh: i < count - 1 ? String(each) : (MONTH_KWH - each * (count - 1)).toFixed(3),
  }))
  return {
    items: rows.map((row) => ({ id: row.id, company_id: COMPANY, billing_underlay_id: UNDERLAY, period_start: row.start, period_end: row.end, quantity_kwh: row.kwh, unit: 'kWh' })),
    prices: rows.map((row) => ({ id: row.id, source: SOURCE, price_area: 'SE3', time_start: row.start, time_end: row.end, resolution: quarter ? 'quarter_hour' : 'hourly', sek_per_kwh: SPOT })),
    policies: [{ source_key: SOURCE, priority: 1 }],
    receipt: { schema_version: 1, company_id: COMPANY, billing_underlay_id: UNDERLAY, price_area: 'SE3', required_resolution: quarter ? 'quarterly' : 'hourly',
      period_start: '2026-12-31T23:00:00Z', period_end: '2027-01-31T23:00:00Z', item_count: count, price_count: count, policy_count: 1, fingerprint: 'a'.repeat(64) },
  }
}

async function quote(customerType: string, monthKwh = MONTH_KWH): Promise<Row> {
  return projectPublicWebsiteQuoteData(await calculateOfferQuote({
    client, offerReference: 'erbjudande', resolutionId: UUID(50), priceArea: 'SE3', annualConsumptionKwh: Number((monthKwh * 12).toFixed(3)), startDate: START, customerType, priceOptionReference: 'std',
  } as Parameters<typeof calculateOfferQuote>[0]))
}

/** The contract and price snapshot the website order writes from the stored quote. */
async function order(offer: Row, customerType: string, settlement: unknown) {
  const person = customerType === 'private'
    ? { first_name: 'Test', last_name: 'Kund', personal_number: '811218-9876' }
    : { company_name: 'Provbolaget AB', org_number: '556016-0680' }
  const body = ApplicationSchema.parse(normalizeRawApplication({
    customer: { customer_type: customerType, email: 'kund@example.test', ...person },
    metering_point: { site_facility_id: '735999225000000005', metering_point_id: 'mp-0001' },
    grid_area_code: 'ABC', price_area_code: 'SE3', grid_owner_id: UUID(15), grid_owner_verification_status: 'verified',
    resolution_status: 'grid_area_master_validated', consents: { terms: true, power_of_attorney: true },
    requested_start_mode: 'earliest_possible', calculated_earliest_start_date: START, price_plan_id: PLAN, settlement,
  }))
  await expect(onboardCanonicalWebsiteCustomerGraph({
    client, body, rawBody: {}, externalCustomerId: 'extern', applicationRowId: 'ansokan', applicationNumber: 'A-1',
    publicOffer: offer as never, offerReference: 'erbjudande', websiteQuote: io.tables.website_contract_quotes[0] as unknown as WebsiteQuoteRecord,
    readiness: assessWebsiteApplicationReadiness(body), legalVersions: [], structuredPoa: null,
    agreementAcceptedAt: '2026-12-22T10:00:00.000Z', idempotencyKey: 'nyckel',
  })).rejects.toThrow('avtalet_skapat')
  return io.onboarded as { contract: Row; price_snapshot: Row }
}

async function invoice(graph: { contract: Row; price_snapshot: Row }, monthKwh = MONTH_KWH, extra: Row = {}) {
  io.tables.customer_contracts = [{ ...graph.contract, id: CONTRACT, company_id: COMPANY, customer_id: UUID(33), metering_point_id: UUID(34), contract_price_snapshot_id: SNAPSHOT, status: 'active', starts_at: START }]
  io.tables.contract_price_snapshots = [{ ...graph.price_snapshot, id: SNAPSHOT, company_id: COMPANY, contract_id: CONTRACT }]
  io.tables.billing_underlays = [{
    id: UNDERLAY, company_id: COMPANY, customer_id: UUID(33), contract_id: CONTRACT, metering_point_id: UUID(34), contract_price_snapshot_id: SNAPSHOT,
    price_plan_id: PLAN, price_plan_version_id: VERSION, price_area: 'SE3', total_kwh: String(monthKwh), underlay_year: 2027, underlay_month: 1,
    billing_period_start: START, billing_period_end: '2027-02-01', energy_direction: 'consumption', settlement_type: 'invoice', payload: {}, ...extra,
  }]
  return calculatePricingPreviewForUnderlay({ companyId: COMPANY, billingUnderlayId: UNDERLAY })
}

const ore = (value: unknown) => Math.round(Number(value) * 100)
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map((match) => ore(match[1]))

beforeEach(() => { io.tables = {}; io.intervals = null; io.offer = null; io.onboarded = null })

describe.each(DISCOUNTS)('offerten är fakturan öre för öre med startavgift och $label', ({ row: discount }) => {
  describe.each(['private', 'business'])('%s', (customerType) => {
    it.each(CASES)('$name', async (contract) => {
      const offer = publish(contract, discount)
      io.offer = offer
      io.tables = market(offer)
      io.intervals = intervals(contract.type)
      const quoted = await quote(customerType)
      const priced = await invoice(await order(offer, customerType, quoted.settlement))
      expect(priced.errors).toEqual([])

      const offered = (quoted.lines as Row[]).map((line) => [line.name, ore(line.amount_ex_vat), ore(line.vat_amount), ore(line.amount_inc_vat)])
      const billed = priced.lines.map((line) => [line.description, ore(line.amountExVat), ore(line.vatAmount), ore(line.amountIncVat)])
      expect(billed).toEqual(offered)
      expect(quoted.estimate).toMatchObject({ monthly_ex_vat: priced.totalExVat, monthly_vat: priced.vatAmount, monthly_inc_vat: priced.totalIncVat })
      // Nothing may be left out on both sides: the start fee and the discount are on the invoice.
      expect(billed.filter((line) => line[1] === 9960)).toHaveLength(1)
      expect(billed.filter((line) => Number(line[1]) < 0)).toHaveLength(1)

      const lines = priced.lines.map((line) => ({
        line_type: line.lineType, description: line.description, quantity: line.quantity, unit: line.unit, unit_price_ex_vat: line.unitPriceExVat,
        amount_ex_vat: line.amountExVat, vat_rate: line.vatRate, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat, sort_order: line.sortOrder,
        metadata: line.metadata ?? {},
      }))
      const customer = customerType === 'private'
        ? { id: UUID(33), name: 'Test Kund', customer_type: 'private', personal_number: '19811218-9876', email: 'kund@example.test' }
        : { id: UUID(33), company_name: 'Provbolaget AB', customer_type: 'business', org_number: '556016-0680', email: 'kund@example.test' }
      const file = buildInvoiceFileRow({
        item: { id: UUID(40), total_kwh: MONTH_KWH, amount_ex_vat: priced.totalExVat, vat_amount: priced.vatAmount, amount_inc_vat: priced.totalIncVat,
          period_start: START, period_end: '2027-01-31' },
        invoice: { invoice_number: 'F1', price_area_code: 'SE3' }, customer, underlay: { settlement_type: 'invoice' }, lines, legacyItem: null,
        billingMonth: '2027-01', now: new Date('2027-02-01T10:00:00Z'), nordfinClientId: '48',
      })
      const xml = String(renderInvoiceFile({ id: UUID(41), billing_month: '2027-01', rows: [file], rows_sha256: 'x', created_at: '2027-02-01T00:00:00Z' }, 'nordfin_xml').body)
      const estimate = quoted.estimate as Row
      expect([tags(xml, 'AmountExclVat'), tags(xml, 'InvoiceVATAmount'), tags(xml, 'InvoiceAmount')])
        .toEqual([[ore(estimate.monthly_ex_vat)], [ore(estimate.monthly_vat)], [ore(estimate.monthly_inc_vat)]])
      // The invoice shows the rows in its own order; the amounts are the quote's.
      expect(tags(xml, 'Amount').sort()).toEqual(offered.map((line) => line[1]).sort())
      expect(tags(xml, 'Total').sort()).toEqual(offered.map((line) => line[3]).sort())

      const debt = buildCapwayInvoicePayload({
        config: { companyId: COMPANY, environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultService: 'tjanst', defaultFinancingMode: 'invoice_service' },
        seller: syntheticCapwaySeller, customer, underlay: { price_area: 'SE3' }, pricingRun: { id: UUID(42), total_inc_vat: priced.totalIncVat }, pricingLines: lines,
        invoiceDate: '2027-02-01T00:00:00.000Z', dueDate: '2027-02-28T00:00:00.000Z',
        delivery: { recipient: 'Kund', email: 'kund@example.test', reference: null, street: 'Kundgatan 1', postalCode: '11122', city: 'Stockholm', country: 'SE', channelCode: 'Email' },
      }).debts[0]
      expect([ore(debt.originalPrincipal), ore(debt.originalVat), debt.rounding]).toEqual([ore(estimate.monthly_ex_vat), ore(estimate.monthly_vat), 0])
      expect(debt.debtRows?.map((line) => `${ore(line.rowPrincipalAmount)}/${ore(line.vatAmount)}`).sort()).toEqual(offered.map((line) => `${line[1]}/${line[2]}`).sort())
    })
  })
})

describe('samma avrundning i offert och faktura vid varje förbrukning', () => {
  it.each(CASES.filter((row) => !['tim', 'kvart'].includes(row.name)))('$name', async (contract) => {
    const offer = publish(contract, DISCOUNTS[1].row)
    io.offer = offer
    const different: string[] = []
    // Even kWh with three decimals: every quantity is exact in both calculations.
    for (let step = 0; step < 150; step += 1) {
      const kwh = Number((87.25 + step * 13.75).toFixed(3))
      io.tables = market(offer)
      const quoted = await quote('private', kwh)
      const priced = await invoice(await order(offer, 'private', quoted.settlement), kwh)
      const offered = (quoted.lines as Row[]).map((line) => ore(line.amount_inc_vat)).join('/')
      const billed = priced.lines.map((line) => ore(line.amountIncVat)).join('/')
      if (offered !== billed) different.push(`${kwh} kWh: ${offered} mot ${billed}`)
    }
    expect(different).toEqual([])
  })
})

describe('ångeravräkningens belopp är fakturans', () => {
  it.each(CASES.filter((row) => !['tim', 'kvart'].includes(row.name)))('$name', async (contract) => {
    const offer = publish(contract, DISCOUNTS[1].row)
    io.offer = offer
    io.tables = market(offer)
    const quoted = await quote('private')
    const graph = await order(offer, 'private', quoted.settlement)
    io.tables.customer_withdrawal_settlements = [{ id: UUID(60), company_id: COMPANY, charge_period_id: UUID(61), status: 'charge' }]
    const different: string[] = []
    for (let step = 0; step < 150; step += 1) {
      const kwh = Number((7.25 + step * 6.875).toFixed(3))
      const priced = await invoice(graph, kwh, { supply_period_id: UUID(61) })
      expect(priced.errors).toEqual([])
      expect(priced.lines.some((line) => ore(line.amountExVat) === 9960 || ore(line.amountExVat) === 3920)).toBe(false)
      const shown = await previewEnergyOnlyCharge({ companyId: COMPANY, contractId: CONTRACT, months: [{ month: '2027-01', kwh: String(kwh) }] })
      if (ore(shown?.incVat) !== ore(priced.totalIncVat)) different.push(`${kwh} kWh: ${shown?.incVat} mot ${priced.totalIncVat}`)
    }
    expect(different).toEqual([])
  })

  it('räknar rabatten också när leveransen börjar mitt i månaden', async () => {
    const offer = publish(CASES[0], DISCOUNTS[1].row)
    io.offer = offer
    io.tables = market(offer)
    const quoted = await quote('private')
    const graph = await order(offer, 'private', quoted.settlement)
    graph.contract.actual_start_date = '2027-01-15'
    io.tables.customer_withdrawal_settlements = [{ id: UUID(60), company_id: COMPANY, charge_period_id: UUID(61), status: 'charge' }]
    const priced = await invoice(graph, 678.5, { supply_period_id: UUID(61), billing_period_start: '2027-01-15' })
    expect(priced.lines.filter((line) => line.amountExVat < 0)).toHaveLength(1)
    await expect(previewEnergyOnlyCharge({ companyId: COMPANY, contractId: CONTRACT, months: [{ month: '2027-01', kwh: '678.5' }] }))
      .resolves.toEqual({ incVat: priced.totalIncVat, approximate: false })
  })
})
