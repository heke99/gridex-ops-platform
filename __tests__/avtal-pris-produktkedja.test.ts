// Plan 3.3 (20261219): every contract product, private and business, has the
// same price from the published product through the quote, the frozen contract
// price (JSON round trip) and the invoice calculation, and the same price when
// staff enter the terms by hand.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ offer: null as unknown, persisted: [] as Array<Record<string, unknown>>, binding: null as Record<string, unknown> | null }))
const SOURCES = { spotSekPerKwh: 0.8, portfolioSekPerKwh: 0.6, spotSource: { is_stale: false }, portfolioSource: {} }

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: vi.fn(async (_name: string, args: Record<string, unknown>) => {
      io.binding = args.p_pricing_snapshot as Record<string, unknown>
      return { data: null, error: new Error('stopp_efter_bindning') }
    }),
    from: () => {
      const query: Record<string, unknown> = {}
      for (const name of ['select', 'eq']) query[name] = () => query
      query.in = async () => ({ data: [], error: null })
      return query
    },
  },
}))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))
vi.mock('@/lib/website/publicContracts', async (original) => ({
  ...await original<typeof import('@/lib/website/publicContracts')>(),
  resolvePublicContractOffer: async () => io.offer,
}))
vi.mock('@/lib/pricing/websiteQuotes', async (original) => ({
  ...await original<typeof import('@/lib/pricing/websiteQuotes')>(),
  persistWebsiteQuote: async (input: Record<string, unknown>) => { io.persisted.push(input); return { quoteReference: 'q', validUntil: null } },
}))
vi.mock('@/lib/pricing/priceSourceResolver', async (original) => ({
  ...await original<typeof import('@/lib/pricing/priceSourceResolver')>(),
  resolveBasePriceSourceValues: async (input: { fixedSekPerKwh?: number | null }) => ({ ...SOURCES, fixedSekPerKwh: input.fixedSekPerKwh ?? null }),
}))

import { createCustomerContract } from '@/lib/customer-contracts/db'
import { contractDocumentProductKey } from '@/lib/customer-contracts/documentProduct'
import { calculateBasePrice } from '@/lib/pricing/basePriceCalculator'
import { commercialModelSchema } from '@/lib/pricing/commercialModel'
import { normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'
import { calculateOfferQuote } from '@/lib/pricing/offerQuote'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import type { BillingUnderlayInput } from '@/lib/pricing/types'

const PORTFOLIO = 'c7420000-0000-4000-8000-00000000000c'
const FEES = { monthlyFeeSek: 40, spotMarkupOrePerKwh: 5, startFeeSek: 100, breakFeeSek: 500, discountValue: 10, discountUnit: 'sek_month', discountMonths: 6 }
// 1000 kWh a month. Fees the first month: 40 + 100 - 10 = 130 kr. Markup on all
// kWh 50 kr, on a 40 % variable share 20 kr.
const PRODUCTS = [
  { key: 'fastpris', type: 'fixed', shares: null, energy: 1000, markup: 50 },
  { key: 'rorligt_manadspris', type: 'variable_monthly', shares: null, energy: 800, markup: 50 },
  { key: 'timpris', type: 'variable_hourly', shares: null, energy: 800, markup: 50 },
  { key: 'kvartspris', type: 'variable_quarterly', shares: null, energy: 800, markup: 50 },
  { key: 'mixpris_fast', type: 'mixed', shares: [40, 0, 60], energy: 0.4 * 800 + 0.6 * 1000, markup: 20 },
  { key: 'mixpris_forvaltat', type: 'mixed', shares: [40, 60, 0], energy: 0.4 * 800 + 0.6 * 600, markup: 50 },
  { key: 'portfoljpris', type: 'portfolio', shares: [0, 100, 0], energy: 600, markup: 50 },
] as const
const CASES = PRODUCTS.flatMap((product) => (['private', 'business'] as const).map((customer) => ({ ...product, customer })))

type Case = (typeof CASES)[number]
const needsFixed = (product: Case) => product.type === 'fixed' || Boolean(product.shares?.[2])

function publish(product: Case) {
  const pricing = normalizeContractPricing({
    name: product.key, contractType: product.type, ...FEES,
    fixedPriceOrePerKwh: needsFixed(product) ? 100 : null, priceAreas: ['SE3', 'SE4'], portfolioId: PORTFOLIO,
    ...(product.shares ? { spotWeightPercent: product.shares[0], portfolioWeightPercent: product.shares[1], fixedWeightPercent: product.shares[2] } : {}),
  } as Parameters<typeof normalizeContractPricing>[0])
  const raw = pricing as unknown as Record<string, unknown>
  const snapshot = (raw.pricingSnapshot ?? raw.snapshot ?? raw) as Record<string, unknown>
  const model = commercialModelSchema.parse({
    schema_version: 'gridex_contract_pricing_v6_selection', components: [], invoice_delivery_methods: ['email'],
    price_options: [{
      price_option_reference: 'std', option_code: 'std', customer_name: 'Standard', customer_type: 'both', default: true, selection_required: false,
      internal_description: null, contract_type: product.type, binding_months: 12, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
      valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 1, version_number: 1, metadata: {},
      area_prices: product.type === 'fixed' ? [{ price_row_reference: 'se3', price_area: 'SE3', amount: 100, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }] : [],
    }],
  })
  return JSON.parse(JSON.stringify({
    id: 'erbjudande', company_id: 'bolag-a', price_plan_id: 'plan', price_plan_version_id: 'version', campaign_version_id: null, product_code: product.key,
    public_name: product.key, public_description: null, contract_type: product.type, energy_direction: 'consumption', billing_model: product.type, customer_type: 'both',
    monthly_fee_sek: 40, invoice_fee_sek: 0, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: 5, variable_fee_ore_per_kwh: null,
    fixed_price_ore_per_kwh: needsFixed(product) ? 100 : null, green_fee_mode: null, green_fee_value: null,
    spot_weight_percent: product.shares?.[0] ?? null, portfolio_weight_percent: product.shares?.[1] ?? null, fixed_weight_percent: product.shares?.[2] ?? null,
    terms_version: null, valid_from: null, valid_to: null, sort_order: 1, metadata: {}, price_areas: ['SE3', 'SE4'],
    pricing_snapshot: {
      ...snapshot, schema_version: model.schema_version, snapshot_schema: model.schema_version, contract_type: product.type, vat_rate: 0.25,
      price_options: model.price_options, commercial_components: model.components, invoice_delivery_methods: model.invoice_delivery_methods,
    },
  }))
}

async function bill(snapshot: Record<string, unknown>, first: boolean) {
  const underlay: BillingUnderlayInput = {
    companyId: 'bolag-a', billingUnderlayId: 'underlag', contractId: 'avtal', customerId: null, meteringPointId: null, priceArea: 'SE3', quantityKwh: 1000,
    periodStart: first ? '2027-01-01' : '2027-08-01', periodEnd: first ? '2027-02-01' : '2027-09-01', activeFrom: '2027-01-01',
    isFirstContractPeriod: first, siteCount: 1, invoiceCreated: true, pricingSnapshot: snapshot,
  }
  const contract = { contract_type: null, monthly_fee_sek: 40, spot_markup_ore_per_kwh: 5, start_fee_sek: 100, break_fee_sek: 500, discount_value: 10 }
  const rounding = 'invoice_decimal_v1' as const
  const config = await resolvePricingConfiguration({ companyId: 'bolag-a', underlay, contract, rounding })
  const base = calculateBasePrice({ underlay, components: config.baseComponents, sourceValues: { ...SOURCES, fixedSekPerKwh: null } as never, rounding })
  const rows = calculatePriceComponents({ underlay, components: config.priceComponents, baseAmountExVat: base.lines.reduce((sum, line) => sum + line.amountExVat, 0), vatRate: config.vatRate, rounding })
  return finalizePricingPreview({ lines: [...base.lines, ...rows.lines], errors: [...base.errors, ...rows.errors], vatRate: config.vatRate, rounding })
}

beforeEach(() => { io.persisted = []; io.binding = null })

describe.each(CASES)('$key, $customer', (product) => {
  const firstMonth = product.energy + product.markup + 130
  const laterMonth = product.energy + product.markup + 40

  it('har samma pris i produkt, offert, fryst avtal och faktura', async () => {
    io.offer = publish(product)
    const quote = await calculateOfferQuote({
      client: { id: 'klient', company_id: 'bolag-a' } as never, offerReference: 'erbjudande', priceArea: 'SE3', annualConsumptionKwh: 12000,
      startDate: '2027-01-01', customerType: product.customer, priceOptionReference: 'std',
    }) as unknown as Record<string, unknown>
    const estimate = quote.estimate as Record<string, number>
    expect(estimate.monthly_ex_vat).toBeCloseTo(firstMonth, 2)
    expect(estimate.monthly_inc_vat).toBeCloseTo(firstMonth * 1.25, 2)
    // First year: twelve months of energy and fees, one start fee, six discounts.
    expect(estimate.annual_ex_vat).toBeCloseTo(laterMonth * 12 + 100 - 60, 2)

    const frozen = JSON.parse(JSON.stringify(quote.pricing_snapshot)) as Record<string, unknown>
    expect(contractDocumentProductKey({ contract_type: product.type }, frozen).key).toBe(product.key)
    const invoice = await bill(frozen, true)
    expect(invoice.errors).toEqual([])
    expect(invoice.totalExVat).toBeCloseTo(estimate.monthly_ex_vat, 2)
    expect(invoice.totalIncVat).toBeCloseTo(estimate.monthly_inc_vat, 2)
    expect((await bill(frozen, false)).totalExVat).toBeCloseTo(laterMonth, 2)
  })

  it('har samma pris när personalen skriver in villkoren för hand', async () => {
    await expect(createCustomerContract({
      customerId: 'kund', sourceType: 'manual_override', status: 'pending_signature', companyId: 'bolag-a', contractName: product.key, contractType: product.type,
      energyDirection: 'consumption', spotMarkupOrePerKwh: 5, monthlyFeeSek: 40, startFeeSek: 100, breakFeeSek: 500, invoiceFeeSek: 0, greenFeeMode: 'none',
      discountValue: 10, discountUnit: 'sek_month', discountMonths: 6, fixedPriceOrePerKwh: needsFixed(product) ? 100 : null, priceSnapshot: { price_areas: ['SE3'] },
      ...(product.shares ? { mixShares: { spotPercent: product.shares[0], portfolioPercent: product.shares[1], fixedPercent: product.shares[2], portfolioId: PORTFOLIO } } : {}),
    } as Parameters<typeof createCustomerContract>[0])).rejects.toThrow('stopp_efter_bindning')
    const binding = JSON.parse(JSON.stringify(io.binding)) as Record<string, unknown>
    const frozen = {
      ...binding, base_price_components_snapshot: (binding.base_components as unknown[]).length ? binding.base_components : undefined,
      price_components_snapshot: binding.price_components,
    }
    const first = await bill(frozen, true)
    expect(first.errors).toEqual([])
    expect(first.totalExVat).toBeCloseTo(firstMonth, 2)
    expect((await bill(frozen, false)).totalExVat).toBeCloseTo(laterMonth, 2)
  })
})
