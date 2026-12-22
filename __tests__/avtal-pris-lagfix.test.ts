// Plan 3.3 (20261219): N20/AVT-009, N23/AVT-048, N24/AVT-012, N25/AVT-056,
// AVT-013, row 17, and the one-time/event fees of manual contracts.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, ledger: [] as unknown[] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const query: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'order', 'limit']) query[name] = () => query
      query.in = async () => ({ data: io.ledger, error: null })
      query.maybeSingle = async () => ({ data: io.rows[table] ?? null, error: null })
      return query
    },
  },
}))

import { requireFrozenFeesForSigning } from '@/lib/customer-contracts/frozenFeeGate'
import { catalogPricesOverridden } from '@/lib/customer-contracts/pricingValidation'
import { chargesInFirstYear, firstYearEstimate } from '@/lib/pricing/annualEstimate'
import { exampleInvoiceForRows } from '@/lib/pricing/exampleInvoice'
import { missingFrozenFees } from '@/lib/pricing/frozenFeeCompleteness'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { campaignCoversPeriod, resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import { normalizePriceComponent } from '@/lib/pricing/snapshotComponents'
import type { BillingUnderlayInput, PriceComponent } from '@/lib/pricing/types'

const base = [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1, price_area: 'SE3', label: 'Fast pris' }]
const invoiceMarker = { component_code: 'invoice_fee', component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 0, calculation_type: 'per_invoice', unit: 'sek_invoice' }
const monthly = { component_code: 'monthly_fee', component_type: 'monthly_fee', name: 'Månadsavgift', amount: 39, calculation_type: 'per_month', unit: 'sek_month' }

function underlay(snapshot: Record<string, unknown>, extra: Partial<BillingUnderlayInput> = {}): BillingUnderlayInput {
  return {
    companyId: 'bolag-a', billingUnderlayId: 'underlag-1', customerId: null, meteringPointId: null,
    priceArea: 'SE3', quantityKwh: 1000, periodStart: '2026-09-01', periodEnd: '2026-10-01',
    activeFrom: '2026-01-01', isFirstContractPeriod: false, pricingSnapshot: snapshot, ...extra,
  }
}
const resolve = (input: BillingUnderlayInput, contract: Record<string, unknown> | null = null) =>
  resolvePricingConfiguration({ companyId: 'bolag-a', underlay: input, contract })

beforeEach(() => { io.rows = {}; io.ledger = [] })

describe('N20/AVT-009: avgifter får inte tyst försvinna', () => {
  const contract = { spot_markup_ore_per_kwh: 5, monthly_fee_sek: 39, green_fee_mode: 'none', green_fee_value: null }

  it('stoppar fakturan när det låsta priset bara har baspris (och fakturaavgiftens nolla)', async () => {
    for (const rows of [[], [invoiceMarker]]) {
      const snapshot = { base_price_components_snapshot: base, price_components_snapshot: rows }
      await expect(resolve(underlay(snapshot), contract)).rejects.toThrow(/Fakturan stoppas.*Månadsavgift, Påslag/)
    }
  })

  it('stoppar även när avgiften bara står som fält i det låsta priset', async () => {
    const snapshot = { monthlyFeeSek: 39, base_price_components_snapshot: base, price_components_snapshot: [invoiceMarker] }
    await expect(resolve(underlay(snapshot))).rejects.toThrow(/Månadsavgift/)
  })

  it('fakturerar som förut när raderna finns, avgiften är 0 eller beloppet är ett annat', async () => {
    const snapshot = { base_price_components_snapshot: base, price_components_snapshot: [{ ...monthly, amount: 49 }] }
    const config = await resolve(underlay(snapshot), { monthly_fee_sek: 39, spot_markup_ore_per_kwh: 0 })
    expect(config.priceComponents.map((row) => row.amount)).toEqual([49])
  })

  it('räknar inte ett valbart tillägg som kunden inte valt som saknat', () => {
    expect(missingFrozenFees({ snapshot: { green_fee_mode: 'sek_month', green_fee_value: 10, price_components_snapshot: [monthly] } })).toEqual([])
    expect(missingFrozenFees({ contract: { optional_fee_lines: [{ name: 'Elbil', amount: 20, selected: false }] }, snapshot: { price_components_snapshot: [monthly] } })).toEqual([])
  })

  it('namnger ett tillägg som saknas i det låsta priset', () => {
    expect(missingFrozenFees({ contract: { optional_fee_lines: [{ name: 'Elbil', amount: 20, unit: 'sek_month' }] }, snapshot: { price_components_snapshot: [monthly] } })).toEqual(['Elbil'])
  })

  it('rör inte en kreditering av tidigare rader', async () => {
    const snapshot = { base_price_components_snapshot: base, price_components_snapshot: [] }
    await expect(resolve(underlay(snapshot, { energyDirection: 'consumption_correction' }), contract)).resolves.toBeTruthy()
  })

  it('stoppar signeringslänken mot det bundna låsta priset', async () => {
    const ids = { companyId: 'bolag-a', customerId: 'kund', contractId: 'avtal' }
    io.rows.customer_contracts = { ...contract, contract_price_snapshot_id: 'pris', price_snapshot: {} }
    io.rows.contract_price_snapshots = { base_price_components_snapshot: base, price_components_snapshot: [], snapshot_json: {} }
    await expect(requireFrozenFeesForSigning(ids)).rejects.toThrow(/kan inte skickas för signering.*Månadsavgift, Påslag/)
    io.rows.contract_price_snapshots = { base_price_components_snapshot: base, snapshot_json: {}, price_components_snapshot: [monthly, { component_code: 'spot_markup', name: 'Påslag', amount: 5, unit: 'ore_per_kwh' }] }
    await expect(requireFrozenFeesForSigning(ids)).resolves.toBeUndefined()
  })

  it('stoppar ett uppladdat signerat avtal på samma sätt, men inte ett där importen själv gör prisraderna', async () => {
    const ids = { companyId: 'bolag-a', customerId: 'kund', contractId: 'avtal' }
    io.rows.customer_contracts = { ...contract, contract_price_snapshot_id: null, price_snapshot: { base_price_components_snapshot: base, price_components_snapshot: [] } }
    await expect(requireFrozenFeesForSigning(ids, 'import')).rejects.toThrow(/signerade avtalet kan inte registreras.*Månadsavgift, Påslag/)
    io.rows.customer_contracts = { ...contract, contract_price_snapshot_id: null, price_snapshot: { contract_type: 'variable_monthly' } }
    await expect(requireFrozenFeesForSigning(ids, 'import')).resolves.toBeUndefined()
    await expect(requireFrozenFeesForSigning(ids)).rejects.toThrow(/kan inte skickas för signering/)
  })
})

describe('N23/AVT-048: blanksteg är inget belopp', () => {
  it.each([[' ', null], ['', null], ['\t', null], [null, null], [undefined, null], ['0', 0], [' 12,5 ', 12.5], ['abc', null], [NaN, null]])('%j blir %j', (value, expected) => {
    expect(priceNumber(value)).toBe(expected)
  })
  it('en prisrad med blankt belopp stoppar i stället för att bli 0 kr', async () => {
    expect(normalizePriceComponent({ ...monthly, amount: '  ' })).toBeNull()
    await expect(resolve(underlay({ base_price_components_snapshot: base, price_components_snapshot: [{ ...monthly, amount: ' ' }] }))).rejects.toThrow(/Månadsavgift.*kan inte läsas/)
  })
})

describe('N24/AVT-012: alla prisfält jämförs', () => {
  const catalog = {
    start_fee_sek: 100, admin_fee_sek: 20, break_fee_sek: 500, green_fee_mode: 'sek_month', green_fee_value: 10,
    discount_value: 5, discount_unit: 'ore_per_kwh', discount_months: 6, optional_fee_lines: [{ name: 'Elbil', amount: 20, unit: 'sek_month' }],
  }
  it.each([
    { startFeeSek: 0 }, { adminFeeSek: 21 }, { breakFeeSek: 0 }, { greenFeeValue: 9 }, { greenFeeMode: 'ore_per_kwh' },
    { discountValue: 6 }, { discountUnit: 'sek_month' }, { discountMonths: 12 },
    { optionalFeeLines: [{ name: 'Elbil', amount: 25, unit: 'sek_month' }] },
    { optionalFeeLines: [{ name: 'Annat', amount: 20, unit: 'sek_month' }] },
  ])('%j är en avvikelse', (submitted) => expect(catalogPricesOverridden(catalog, submitted)).toBe(true))
  it.each([
    {}, { startFeeSek: 100, adminFeeSek: null, greenFeeMode: 'sek_month', discountUnit: 'ore_per_kwh' }, { optionalFeeLines: [] },
    { optionalFeeLines: [{ label: 'Elbil', value: '20', unit: 'sek_month' }] },
  ])('%j är samma pris', (submitted) => expect(catalogPricesOverridden(catalog, submitted)).toBe(false))

  const terms = { default_binding_months: 12, default_notice_months: 1, automatic_renewal: true, automatic_renewal_term_months: 6 }
  const inDays = { default_notice_months: null, commercial_snapshot: { notice_days: 30 } }
  it.each([
    [terms, { bindingMonths: 36 }], [terms, { bindingMonths: 0 }], [terms, { noticeMonths: 3 }], [terms, { noticeDays: 30 }], [inDays, { noticeDays: 14 }], [{}, { bindingMonths: 12 }],
    [terms, { autoRenewEnabled: false }], [terms, { autoRenewEnabled: true, autoRenewTermMonths: 12 }], [{}, { autoRenewEnabled: true }], [terms, { endsAt: '2028-01-01' }],
  ])('villkor %j → %j är en avvikelse', (offer, submitted) => expect(catalogPricesOverridden(offer, submitted)).toBe(true))
  it.each([
    [terms, { bindingMonths: 12, noticeMonths: 1 }], [terms, { bindingMonths: null, noticeMonths: null, noticeDays: null }], [inDays, { noticeDays: 30, noticeMonths: null }], [inDays, { noticeMonths: 0 }], [{}, { bindingMonths: 0, noticeMonths: 0 }],
    [terms, { autoRenewEnabled: true, autoRenewTermMonths: 6 }], [terms, { autoRenewEnabled: true, autoRenewTermMonths: null }], [{}, { autoRenewEnabled: false, autoRenewTermMonths: 12, endsAt: '' }],
  ])('villkor %j → %j är oförändrat', (offer, submitted) => expect(catalogPricesOverridden(offer, submitted)).toBe(false))
})

describe('N25/AVT-056: rabatt i månader kräver en startdag', () => {
  const discount = { component_code: 'campaign_discount', component_type: 'campaign_discount', name: 'Kampanjrabatt', amount: 10, calculation_type: 'discount_fixed', unit: 'sek_month', metadata: { lifecycle: 'limited_campaign', duration_months: 6, starts_on: null, starts_on_mode: 'contract_start' } }
  it('gäller aldrig i en period utan känd startdag', () => {
    expect(campaignCoversPeriod(discount, { activeFrom: null, periodStart: '2030-10-01' })).toBe(false)
  })
  it('stoppar fakturan och säger vad som ska fyllas i', async () => {
    const snapshot = { base_price_components_snapshot: base, price_components_snapshot: [discount] }
    await expect(resolve(underlay(snapshot, { activeFrom: null }))).rejects.toThrow(/saknar startdatum\. Fyll i leveransens startdatum/)
    expect((await resolve(underlay(snapshot, { activeFrom: '2026-04-15' }))).priceComponents).toHaveLength(1)
    expect((await resolve(underlay(snapshot, { activeFrom: '2026-03-15' }))).priceComponents).toHaveLength(0)
  })
})

describe('AVT-013: påslagets beräkningsgrund', () => {
  const markup = (metadata: Record<string, unknown>): PriceComponent => ({ componentType: 'spot_markup', name: 'Spotpåslag', calculationType: 'per_kwh', amount: 5, unit: 'ore_per_kwh', metadata })
  const calculate = (component: PriceComponent, rounding?: 'invoice_decimal_v1') => calculatePriceComponents({ underlay: underlay({}), components: [component], baseAmountExVat: 1000, vatRate: 0.25, rounding })

  it('tas ut på den rörliga andelen när raden säger det, annars på all förbrukning', () => {
    for (const rounding of [undefined, 'invoice_decimal_v1'] as const) {
      expect(calculate(markup({ markup_basis: 'spot_share_kwh', markup_share_percent: 40 }), rounding).lines[0]).toMatchObject({ quantity: 400, unitPriceExVat: 0.05, amountExVat: 20 })
      expect(calculate(markup({ markup_basis: 'all_kwh' }), rounding).lines[0]).toMatchObject({ quantity: 1000, amountExVat: 50 })
      expect(calculate(markup({}), rounding).lines[0]).toMatchObject({ quantity: 1000, amountExVat: 50 })
    }
  })
  it('gissar inte när andelen saknas', () => {
    const result = calculate(markup({ markup_basis: 'spot_share_kwh' }))
    expect(result.lines).toEqual([])
    expect(result.errors[0]).toMatch(/rörliga andel saknas/)
  })
})

describe('Start-, administrations- och brytavgift från äldre manuella avtal', () => {
  const old = (code: string, unit: string, type: string) => ({ component_code: code, component_type: 'fee', name: code, amount: 100, unit, calculation_type: type })
  it('tas ut en gång respektive bara vid händelsen, inte varje månad', async () => {
    const snapshot = { base_price_components_snapshot: base, price_components_snapshot: [old('start_fee', 'sek_contract', 'fixed_once'), old('administration_fee', 'sek_contract', 'fixed_once'), old('break_fee', 'sek_event', 'event_only')] }
    const bill = async (extra: Partial<BillingUnderlayInput>) => {
      const input = underlay(snapshot, extra)
      const config = await resolve(input)
      return calculatePriceComponents({ underlay: input, components: config.priceComponents, baseAmountExVat: 0, vatRate: 0.25 }).lines.map((line) => line.description)
    }
    expect(await bill({ isFirstContractPeriod: true })).toEqual(['start_fee', 'administration_fee'])
    expect(await bill({ isFirstContractPeriod: false })).toEqual([])
  })
})

describe('Årskostnad i offerten', () => {
  it('räknar startavgift en gång och rabatten bara de månader den gäller', () => {
    expect([{ lifecycle: 'once_per_contract' }, { lifecycle: 'limited_campaign', duration_months: 6 }, { lifecycle: 'limited_campaign', duration_months: 24 }, {}].map(chargesInFirstYear)).toEqual([1, 6, 12, 12])
    const line = (amountExVat: number, vatAmount: number, metadata = {}) => ({ lineType: 'x', description: 'x', quantity: 1, unit: 'st', unitPriceExVat: amountExVat, amountExVat, vatRate: 0.25, vatAmount, amountIncVat: amountExVat + vatAmount, sortOrder: 1, metadata })
    expect(firstYearEstimate({
      lines: [line(100, 25), line(200, 50, { lifecycle: 'once_per_contract' }), line(-10, -2.5, { lifecycle: 'limited_campaign', duration_months: 6 })],
      totalExVat: 290, vatAmount: 72.5,
    })).toEqual({ annual_ex_vat: 1340, annual_vat: 335, annual_inc_vat: 1675 })
  })
})

describe('Rad 17: exempelfakturan med 0 % och tom andel', () => {
  const percentOfSpot = { component_reference: 'r', component_code: 'spot_pct', customer_name: 'Spotavgift', internal_name: 'Spotavgift', invoice_line_name: 'Spotavgift', component_type: 'fee', amount: 10, unit: 'percent', calculation_type: 'percentage', calculation_base: 'spot_cost', vat_treatment: 'standard', selection_policy: 'mandatory', default_selected: true, lifecycle: 'recurring', informational_only: false, sort_order: 1, metadata: {} } as unknown as Parameters<typeof exampleInvoiceForRows>[0]['components'][number]
  const run = (spotWeightPercent: number | null) => exampleInvoiceForRows({ components: [percentOfSpot], quantityKwh: 1000, energyPriceOrePerKwh: 100, contractType: 'mixed', shares: { spotWeightPercent, portfolioWeightPercent: null } })
  it('0 % rörligt ger ingen spotbas, tom andel räknas som de 50 % som sparas', () => {
    expect(run(0).status).toBe('failed')
    expect(run(null).lines.find((line) => line.description === 'Spotavgift')?.amountExVat).toBe(50)
    expect(run(40).lines.find((line) => line.description === 'Spotavgift')?.amountExVat).toBe(40)
  })
})
