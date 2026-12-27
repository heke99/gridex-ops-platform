// r4456, 25.23b: en engångsavgift tas ut en gång, årskostnaden räknas månad för månad och ett tillägg som slutar mitt i
// månaden stoppar inte fakturan. Prismotorn och offerten är de verkliga; bara mallen, databasen och sparandet är utbytta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { buildCanonicalContractSnapshot } from '@/lib/pricing/contractSnapshot'
import { commercialComponentSchema, commercialModelFromSnapshot, COMPONENT_LIFECYCLES, COMPONENT_UNITS } from '@/lib/pricing/commercialModel'
import { calculateOfferQuote } from '@/lib/pricing/offerQuote'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import type { BillingUnderlayInput } from '@/lib/pricing/types'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

const io = vi.hoisted(() => ({ offer: vi.fn(), persist: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => { throw new Error(`Oväntad läsning: ${table}`) } } }))
vi.mock('@/lib/website/publicContracts', async original => ({ ...await original<typeof import('@/lib/website/publicContracts')>(), resolvePublicContractOffer: io.offer }))
vi.mock('@/lib/pricing/websiteQuotes', () => ({ persistWebsiteQuote: io.persist }))

const client = { id: 'client', company_id: 'company-1', name: 'x', scopes: [] } as unknown as IntegrationApiClient
beforeEach(() => { io.persist.mockResolvedValue({ quoteReference: 'quote_test', validUntil: '2027-01-01T00:00:00.000Z' }) })

const component = (reference: string, unit: string, lifecycle: string, amount: number, more: Record<string, unknown> = {}) => ({
  component_reference: `${reference}_ref`, component_code: reference, internal_name: reference, customer_name: reference, internal_description: null, customer_description: null,
  component_type: 'addon', amount, unit, calculation_type: unit === 'percent' ? 'percentage' : 'fixed_once', calculation_base: unit === 'percent' ? 'invoice_subtotal' : null, vat_treatment: 'standard',
  selection_policy: 'mandatory', default_selected: true, customer_can_deselect: false, admin_must_select: false, informational_only: false, lifecycle, periodization_rule: 'none',
  invoice_line_name: reference, accounting_classification: 'electricity_revenue', sort_order: 500, valid_from: null, valid_to: null, conditions: {}, website_published: true, metadata: {}, ...more,
})
const MONTHLY = { component_code: 'monthly_fee', component_type: 'fixed_monthly_fee', name: 'Månadsavgift', calculation_type: 'per_month', unit: 'sek_month', priority: 120, status: 'active' }
const CAMPAIGN = { component_code: 'campaign_discount', component_type: 'campaign_discount', name: 'Kampanjrabatt', amount: 30, calculation_type: 'discount_fixed', unit: 'sek_month', priority: 300, status: 'active',
  metadata: { lifecycle: 'limited_campaign', duration_months: 3, starts_on: null, starts_on_mode: 'contract_start' } }

function snapshot(commercial: unknown[], rows: unknown[]) {
  return {
    schema_version: 'gridex_contract_pricing_v6_selection', snapshot_schema: 'gridex_contract_pricing_v6_selection', vat_rate: 0.25,
    price_options: [{ price_option_reference: 'standard', option_code: 'standard', customer_name: 'Standard', customer_type: 'both', default: true, selection_required: false, internal_description: null, contract_type: 'fixed',
      binding_months: 12, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null, valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 1, version_number: 1,
      area_prices: [{ price_row_reference: 'standard_se3', price_area: 'SE3', amount: 100, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }], metadata: {} }],
    commercial_components: commercial, invoice_delivery_methods: ['email'], base_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }],
    price_components: [{ component_code: 'invoice_fee', component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 0, calculation_type: 'per_invoice', unit: 'sek_invoice', status: 'active' }, ...rows],
  }
}
let warnings: string[] = []
async function quote(annualKwh: number, commercial: unknown[], rows: unknown[], offer: Record<string, unknown> = {}, startDate = '2026-10-01') {
  io.offer.mockResolvedValue({
    id: 'offer', company_id: 'company-1', price_plan_id: 'plan', price_plan_version_id: null, campaign_version_id: null, product_code: 'el', public_name: 'Fast', public_description: null, contract_type: 'fixed',
    energy_direction: 'consumption', billing_model: 'fixed', customer_type: 'both', monthly_fee_sek: null, invoice_fee_sek: 0, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null,
    fixed_price_ore_per_kwh: 100, green_fee_mode: null, green_fee_value: null, terms_version: null, valid_from: null, valid_to: null, sort_order: 1, metadata: {}, price_areas: ['SE3'],
    pricing_snapshot: snapshot(commercial, rows), ...offer,
  } as unknown as PublicContractOffer)
  const result = await calculateOfferQuote({ client, offerReference: 'offer_ref', priceArea: 'SE3', annualConsumptionKwh: annualKwh, startDate, customerType: 'private' })
  warnings = result.warnings
  return result.estimate as Record<string, number>
}

describe('engångsavgiften', () => {
  it('nekas i en ny mall när livscykeln inte hör till enheten, med en text som säger vad som ska väljas', () => {
    for (const unit of ['sek_once', 'sek_contract']) for (const lifecycle of COMPONENT_LIFECYCLES) {
      const read = commercialComponentSchema.safeParse(component('koppling', unit, lifecycle, 199))
      expect([unit, lifecycle, read.success]).toEqual([unit, lifecycle, ['once_per_contract', 'once_per_site'].includes(lifecycle)])
      if (!read.success) expect(read.error.issues[0]).toMatchObject({ path: ['lifecycle'], message: expect.stringContaining('koppling: Livscykeln passar inte enheten') })
    }
    expect(COMPONENT_UNITS.filter(unit => !COMPONENT_LIFECYCLES.some(lifecycle => commercialComponentSchema.safeParse(component('koppling', unit, lifecycle, 1)).success))).toEqual([])
  })

  it.each([['sek_once', 'recurring'], ['sek_contract', 'per_site']])('läses som en gång i en mall som redan är sparad med %s och %s', (unit, lifecycle) => {
    expect(commercialModelFromSnapshot(snapshot([component('koppling', unit, lifecycle, 199)], []))?.components.map(row => row.lifecycle)).toEqual(['once_per_contract'])
  })

  const billed = async (row: Record<string, unknown>, month: string, first: boolean) => {
    const underlay = { companyId: 'company-1', customerId: null, meteringPointId: null, pricePlanVersionId: null, priceArea: 'SE3', quantityKwh: 100, periodStart: `${month}-01`,
      periodEnd: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10), activeFrom: '2026-10-01', isFirstContractPeriod: first, isFirstSitePeriod: first, annualChargeDue: first,
      pricingSnapshot: { base_price_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }], price_components: [row] } } as unknown as BillingUnderlayInput
    const config = await resolvePricingConfiguration({ companyId: 'company-1', underlay, contract: null })
    return { amounts: calculatePriceComponents({ underlay, components: config.priceComponents, baseAmountExVat: 100, vatRate: 0.25 }).lines.map(line => line.amountExVat), warnings: config.warnings, components: config.priceComponents }
  }
  const frozen = (unit: string, lifecycle: string | undefined, more: Record<string, unknown> = {}) => ({ component_code: 'koppling', component_reference: 'koppling_ref', component_type: 'addon', name: 'Koppling', amount: 199, unit,
    calculation_type: 'fixed_once', selection_policy: 'mandatory', selected: true, lifecycle, metadata: { lifecycle, conditions: {} }, ...more })

  it.each([['sek_once', 'recurring'], ['sek_contract', 'per_site'], ['sek_once', undefined], ['sek_year', 'recurring']])('ger ingen rad månad 2 och 3 i ett redan fryst pris (%s, %s)', async (unit, lifecycle) => {
    const row = frozen(unit, lifecycle)
    expect([(await billed(row, '2026-10', true)).amounts, (await billed(row, '2026-11', false)).amounts, (await billed(row, '2026-12', false)).amounts]).toEqual([[199], [], []])
  })
  it('ändrar inte en äldre rabatt eller en avgift som bara tas ut vid en händelse', async () => {
    expect((await billed(frozen('sek_once', 'recurring', { component_type: 'discount', amount: -20 }), '2026-11', false)).amounts).toEqual([-20])
    expect((await billed(frozen('sek_once', 'event_only', { metadata: { lifecycle: 'event_only', event: 'early_termination' } }), '2026-10', true)).amounts).toEqual([])
  })
  it('kampanjen gäller i sina tre månader och inte i en fjärde', async () => {
    const amounts = await Promise.all(['2026-10', '2026-12', '2027-01'].map(async month => (await billed({ ...CAMPAIGN }, month, false)).amounts))
    expect(amounts).toEqual([[-30], [-30], []])
  })

  it('ett sparat tillägg som slutar mitt i månaden stoppar inte fakturan, utan en person får kontrollera det', async () => {
    const row = frozen('sek_month', 'recurring', { calculation_type: 'fixed_monthly', valid_to: '2026-11-15' })
    expect((await billed(row, '2026-10', true)).amounts).toEqual([199])
    const partial = await billed(row, '2026-11', false)
    expect(partial).toMatchObject({ amounts: [], warnings: [expect.stringMatching(/^Kontrollera fakturan\. .*Koppling \(utan startdatum till 2026-11-15\)/)] })
    expect(await billed(row, '2026-12', false)).toMatchObject({ amounts: [], warnings: [] })
    // Själva elpriset och de vanliga avgifterna får inte falla bort tyst. De stoppar raden med en text som namnger avgiften.
    await expect(billed({ ...MONTHLY, amount: 49, valid_to: '2026-11-15' }, '2026-11', false)).rejects.toMatchObject({ name: 'PricePeriodBoundaryError', message: expect.stringContaining('Månadsavgift slutar mitt i fakturaperioden (2026-11-15)') })
  })
  it('25.30: en ny mall nekar en referens som en annan avgift redan har', () => {
    const issue = (reference: string, code = 'koppling') => commercialComponentSchema.safeParse(component(code, 'sek_once', 'once_per_contract', 199, { component_reference: reference })).error?.issues.map(row => row.path[0])
    expect(['start_fee', 'optional_1', 'optional_fee_2', 'optional_extra', 'koppling_ref'].map(reference => issue(reference))).toEqual([['component_reference'], ['component_reference'], ['component_reference'], undefined, undefined])
  })
  it('en ny mall nekar datum mitt i månaden', () => {
    const issues = (dates: Record<string, unknown>) => commercialComponentSchema.safeParse(component('klimat', 'sek_month', 'recurring', 29, dates)).error?.issues.map(issue => issue.path[0])
    expect([issues({ valid_to: '2027-02-28' }), issues({ valid_from: '2026-11-01', valid_to: '2028-02-29' }), issues({ valid_to: '2028-02-28' }), issues({ valid_from: '2026-11-02' })]).toEqual([undefined, undefined, ['valid_to'], ['valid_from']])
    expect(commercialComponentSchema.safeParse(component('klimat', 'sek_month', 'recurring', 29, { valid_to: '2026-11-15' })).error?.issues[0].message).toContain('sluta den sista dagen i en månad')
  })
})

describe('årskostnaden i offerten', () => {
  it('räknar rabatten bara i de tre månader den gäller', async () => {
    // 12 kWh à 1 kr och 49,95 kr i månaden minus 30 kr i tre månader: 12 + 599,40 - 90. Momsen avrundas per månad, som på fakturorna: 3 * 5,24 + 9 * 12,74.
    expect(await quote(12, [], [{ ...MONTHLY, amount: 49.95 }, CAMPAIGN])).toMatchObject({ monthly_ex_vat: 20.95, annual_ex_vat: 521.4, annual_vat: 130.38, annual_inc_vat: 651.78 })
  })
  it('räknar startavgift, årsavgift, rabatt, procent på delsumman och moms månad för månad', async () => {
    const additions = [component('start', 'sek_contract', 'recurring', 200, { sort_order: 400 }), component('year', 'sek_year', 'annual', 120, { sort_order: 410 }), component('service', 'percent', 'recurring', 10, { sort_order: 900 })]
    // Månad 1: (100 + 50 - 30 + 200 + 120) * 1,1 = 484. Månad 2-3: 120 * 1,1 = 132. Månad 4-12: 150 * 1,1 = 165.
    expect(await quote(1200, additions, [{ ...MONTHLY, amount: 50 }, CAMPAIGN])).toMatchObject({ monthly_ex_vat: 484, annual_ex_vat: 2233, annual_vat: 558.25, annual_inc_vat: 2791.25 })
  })
  it('följer datumen på avgifterna, men mallens sista säljdag är inte avgiftens slut', async () => {
    const rows = [{ ...MONTHLY, amount: 50, valid_to: '2026-12-31' }, { ...MONTHLY, component_code: 'monthly_fee_2', name: 'Ny månadsavgift', amount: 60, valid_from: '2027-01-01' }]
    expect(await quote(12, [], rows)).toMatchObject({ annual_ex_vat: 12 + 3 * 50 + 9 * 60 })
    expect(await quote(12, [], [rows[0]], { valid_to: '2026-12-31' })).toMatchObject({ annual_ex_vat: 612 })
  })
})

describe('25.23c: mallens sista säljdag i ett äldre erbjudande utan sparat grundpris', () => {
  const LAST_DAY = '2026-12-31', WARNING = expect.stringMatching(/^Erbjudandets sista säljdag är 2026-12-31\. .*priset slutar inte gälla då/)
  const invoice = async (month: string, more: Record<string, unknown> = {}, lastSaleDay: string | null = LAST_DAY) => {
    const snapshot = buildCanonicalContractSnapshot({ contractType: 'fixed', billingModel: 'fixed', productCode: 'el', fixedPriceOrePerKwh: 100, monthlyFeeSek: 50, validFrom: '2026-10-01', validTo: LAST_DAY } as never)
    const underlay = { companyId: 'company-1', customerId: null, meteringPointId: null, pricePlanVersionId: null, billingUnderlayId: 'underlag', priceArea: 'SE3', quantityKwh: 1, periodStart: `${month}-01`,
      periodEnd: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10), activeFrom: '2026-10-01', offerLastSaleDay: lastSaleDay,
      pricingSnapshot: { snapshot_schema: 'x', base_price_components: snapshot.basePriceComponents, price_components: snapshot.priceComponents, ...more } } as unknown as BillingUnderlayInput
    const config = await resolvePricingConfiguration({ companyId: 'company-1', underlay, contract: null })
    return { base: config.baseComponents.map(row => row.fixedPriceSekPerKwh), components: config.priceComponents.map(row => row.amount), warnings: config.warnings }
  }
  it('offerten och fakturan räknar båda vidare efter dagen, med samma varning', async () => {
    const estimate = await quote(12, [], [], { valid_to: LAST_DAY, monthly_fee_sek: 50, pricing_snapshot: { vat_rate: 0.25, price_components: [...snapshot([], []).price_components, { ...MONTHLY, amount: 50, valid_to: LAST_DAY }] } })
    expect(estimate).toMatchObject({ annual_ex_vat: 12 * 51 })
    expect(warnings).toEqual([WARNING])
    expect(await invoice('2026-12')).toEqual({ base: [1], components: [50], warnings: [] })
    expect(await invoice('2027-01')).toEqual({ base: [1], components: [50], warnings: [WARNING] })
  })
  it('elområdet läses på raden efter dagen, så att bara kundens område faktureras', async () => {
    const area = (price_area: string, price: number) => ({ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: price, price_area, valid_to: LAST_DAY })
    expect(await invoice('2027-01', { base_price_components: [area('SE1', 0.5), area('SE3', 1)] })).toMatchObject({ base: [1] })
  })
  it('utan sista säljdag, eller med ett annat datum, gäller radens eget slutdatum', async () => {
    await expect(invoice('2027-01', {}, null)).rejects.toThrow('saknar en giltig baskomponent')
    await expect(invoice('2027-01', {}, '2026-11-30')).rejects.toThrow('saknar en giltig baskomponent')
  })
  it('ett tillägg från mallen med eget slutdatum slutar på dagen i både offert och faktura', async () => {
    const addition = component('klimat', 'sek_month', 'recurring', 29, { valid_to: LAST_DAY })
    expect(await quote(12, [addition], [], { valid_to: LAST_DAY })).toMatchObject({ annual_ex_vat: 12 + 3 * 29 })
    const frozenAddition = { component_code: 'klimat', component_reference: 'klimat_ref', component_type: 'addon', name: 'Klimat', amount: 29, unit: 'sek_month', calculation_type: 'fixed_monthly', selection_policy: 'mandatory', selected: true, lifecycle: 'recurring', valid_to: LAST_DAY, metadata: { conditions: {} } }
    expect([(await invoice('2026-12', { price_components: [frozenAddition] })).components, (await invoice('2027-01', { price_components: [frozenAddition] })).components]).toEqual([[29], []])
  })
})
