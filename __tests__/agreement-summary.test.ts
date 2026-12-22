// N11/N36: ellagen 9 kap. 18 § och 23 a §, EIFS 2024:2 3 kap. 8 §, förordning 2023:242 19 a §.
import { describe, expect, it } from 'vitest'
import { buildAgreementSummary, type AgreementSummary } from '@/lib/customer-contracts/agreementSummary'
import { frozenPriceLines, frozenPriceSummary } from '@/lib/customer-contracts/customerPriceText'
import { PRICE_ROWS, summaryInput } from './helpers/agreementSummaryFixture'

const item = (summary: AgreementSummary, label: string) => summary.items.find((row) => row.label === label)?.lines.join('\n') ?? ''
const FIXED = {
  vat_rate: 25,
  base_price_components: [
    { source_type: 'manual', label: 'Fastpris SE3', weight_percent: 100, fixed_price_sek_per_kwh: 0.8, price_area: 'SE3' },
    { source_type: 'manual', label: 'Fastpris SE4', weight_percent: 100, fixed_price_sek_per_kwh: 1.2, price_area: 'SE4' },
  ],
  price_components: [PRICE_ROWS[0], { component_code: 'break_fee', component_type: 'break_fee', name: 'Brytavgift', amount: 400, unit: 'sek_event', calculation_type: 'event_only' }],
}

describe('the statutory agreement summary', () => {
  it('states every item of EIFS 2024:2 3 kap. 8 § and förordning 2023:242 19 a §', () => {
    const summary = buildAgreementSummary(summaryInput({ paymentMethod: 'Autogiro' }))
    expect(item(summary, 'Elhandlare')).toContain('Exempel Energi AB')
    expect(item(summary, 'Kundtjänst')).toBe('Telefon: 010-000 00 00\nE-post: kundservice@exempel.invalid\nWebbplats: https://exempel.invalid')
    expect(item(summary, 'Leveransstart')).toBe('1 februari 2027 (planerad).')
    expect(item(summary, 'Avtalstid')).toBe('Tills vidare, utan bindningstid.')
    expect(item(summary, 'Förlängning')).toContain('behöver inte förlängas')
    expect(item(summary, 'Uppsägning')).toContain('Uppsägningstiden är 1 månad.\nUppsägningen är avgiftsfri.')
    expect(item(summary, 'Pristyp')).toContain('Rörligt pris')
    expect(item(summary, 'Totalpris')).toContain('elbörsens pris plus 7,5 öre/kWh och 50 kr/mån inkl. moms')
    expect(item(summary, 'Totalpris')).toContain('Moms på 25 % tillkommer på marknadens pris.')
    expect(item(summary, 'Prisets delar')).toBe('Månadsavgift: 50 kr/mån inkl. moms\nSpotpåslag: 5 öre/kWh inkl. moms\nRörlig avgift: 2,5 öre/kWh inkl. moms')
    expect(item(summary, 'Rabatter och engångsbelopp')).toBe('Avtalet har inga rabatter eller engångsbelopp.')
    expect(item(summary, 'Betalningssätt')).toBe('Autogiro')
    expect(item(summary, 'Här hittar du våra priser')).toContain('https://exempel.invalid')
    expect(summary.rights.join(' ')).toContain('byta elleverantör kostnadsfritt')
    expect(summary.fixedPriceInformation).toBeNull()
  })

  it('a business gets the same summary with prices excluding VAT', () => {
    const summary = buildAgreementSummary(summaryInput({ customerKind: 'business' }))
    expect(item(summary, 'Totalpris')).toContain('plus 6 öre/kWh och 40 kr/mån exkl. moms')
    expect(item(summary, 'Prisets delar')).toContain('Månadsavgift: 40 kr/mån exkl. moms')
    expect(item(summary, 'Uppsägning')).toContain('avgiftsfri')
    expect(summary.items.map((row) => row.label)).toEqual(buildAgreementSummary(summaryInput()).items.map((row) => row.label))
  })

  it('a fixed price with binding: total, renewal, break fee and the information of 23 a §', () => {
    const summary = buildAgreementSummary(summaryInput({ contract: { contractType: 'fixed', bindingMonths: 12, automaticRenewal: true }, pricingSnapshot: FIXED }))
    expect(summary.priceType).toBe('fixed')
    expect(item(summary, 'Totalpris')).toContain('Du betalar 100 öre/kWh och 50 kr/mån inkl. moms.')
    expect(item(summary, 'Prisets delar')).toContain('Fastpris SE3: 1 kr/kWh inkl. moms')
    expect(item(summary, 'Prisets delar')).not.toMatch(/SE4|Brytavgift/)
    expect(item(summary, 'Avtalstid')).toBe('Tills vidare, med 12 månader bindningstid från leveransstart (till och med 31 januari 2028 vid planerad start).')
    expect(item(summary, 'Förlängning')).toContain('Det fasta priset gäller bara under bindningstiden')
    expect(item(summary, 'Uppsägning')).toMatch(/kan en brytavgift tas ut .*Brytavgift: 500 kr\/händelse inkl\. moms/)
    expect(item(summary, 'Uppsägning')).not.toContain('Uppsägningen är avgiftsfri.\n')
    const risk = summary.fixedPriceInformation?.join('\n') ?? ''
    expect(risk).toMatch(/Möjlighet:[\s\S]*Risk:[\s\S]*Kostnad:[\s\S]*brytavgift/)
  })

  it('a fixed term says that it is not renewed; a variable price with binding is free to terminate', () => {
    const fixedTerm = buildAgreementSummary(summaryInput({ contract: { contractType: 'fixed', endsOn: '2028-01-31', bindingMonths: 12, automaticRenewal: false }, pricingSnapshot: FIXED }))
    expect(item(fixedTerm, 'Avtalstid')).toContain('till och med 31 januari 2028')
    expect(item(fixedTerm, 'Förlängning')).toContain('förlängs inte automatiskt')
    const bound = buildAgreementSummary(summaryInput({ contract: { bindingMonths: 12, automaticRenewal: true } }))
    expect(item(bound, 'Uppsägning')).toContain('Uppsägningen är avgiftsfri.')
    expect(bound.fixedPriceInformation).toBeNull()
  })

  it('names a dynamic and a mixed price', () => {
    expect(item(buildAgreementSummary(summaryInput({ contract: { contractType: 'variable_quarterly' } })), 'Pristyp')).toContain('Dynamiskt pris')
    const mixed = buildAgreementSummary(summaryInput({ contract: { contractType: 'mixed' }, pricingSnapshot: { vat_rate: 25, price_components: PRICE_ROWS, base_price_components: [
      { source_type: 'spot', label: 'Spotpris', weight_percent: 50 }, { source_type: 'fixed', label: 'Fast pris', weight_percent: 50, fixed_price_sek_per_kwh: 0.8 }] } }))
    expect(mixed.priceType).toBe('mixed')
    expect(mixed.fixedPriceInformation).not.toBeNull()
  })

  it('shows discounts and one-off amounts, also those stored only on the contract', () => {
    const summary = buildAgreementSummary(summaryInput({ contract: { startFeeSek: 80 }, pricingSnapshot: { vat_rate: 0.25, price_components: [...PRICE_ROWS,
      { component_code: 'campaign_discount', component_type: 'campaign_discount', name: 'Kampanjrabatt', amount: 32, unit: 'sek_month', calculation_type: 'discount_fixed', metadata: { duration_months: 12 } }] } }))
    expect(item(summary, 'Rabatter och engångsbelopp')).toBe('Kampanjrabatt: 40 kr/mån inkl. moms i 12 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt\nStartavgift: 100 kr/avtal inkl. moms')
    expect(item(summary, 'Prisets delar')).not.toContain('Kampanjrabatt')
  })

  it('says what is missing and invents nothing', () => {
    const summary = buildAgreementSummary(summaryInput({
      company: { phone: null, website: null, email: null }, contract: { startsOn: null, noticeMonths: null }, pricingSnapshot: {},
    }))
    expect(item(summary, 'Kundtjänst')).toBe('Telefonnummer saknas i avtalet.\nE-postadress till kundtjänst saknas i avtalet.\nWebbplats saknas i avtalet.')
    expect(item(summary, 'Leveransstart')).toBe('Startdatum är inte bestämt i avtalet.')
    expect(item(summary, 'Uppsägning')).toContain('Uppsägningstid: uppgiften saknas i avtalet.')
    expect(item(summary, 'Prisets delar')).toContain('Uppgiften saknas')
    expect(summary.items.some((row) => row.label === 'Betalningssätt')).toBe(false)
  })
})

describe('customer price text with VAT', () => {
  it('converts every amount for a private customer and labels it for a business', () => {
    const snapshot = { vat_rate: 25, price_components: [...PRICE_ROWS,
      { component_code: 'management', component_type: 'fee', name: 'Förvaltning', amount: 5, unit: 'percentage', calculation_type: 'percentage', calculation_base: 'spot' },
      { component_code: 'x', component_type: 'fee', name: 'Momsfri del', amount: 10, unit: 'sek_month', calculation_type: 'fixed_monthly', vat_applicable: false }] }
    expect(frozenPriceLines(snapshot, { customerKind: 'private' }).slice(-2)).toEqual(['Förvaltning: 5 % av spotpriset', 'Momsfri del: 10 kr/mån momsfri'])
    expect(frozenPriceSummary(snapshot, { customerKind: 'business' })).toContain('Månadsavgift: 40 kr/mån exkl. moms')
    expect(snapshot.price_components[0].amount).toBe(40)
  })
  it('labels a price stored without rows, and an unknown customer sees VAT included', () => {
    expect(frozenPriceLines({ monthly_fee_sek: 40, spot_markup_ore_per_kwh: 4 }, { customerKind: null })).toEqual(['50 kr/mån inkl. moms', '5 öre/kWh spotpåslag inkl. moms'])
    expect(frozenPriceLines({ monthly_fee_sek: 40 }, { customerKind: 'business' })).toEqual(['40 kr/mån exkl. moms'])
  })
  it('never adds VAT to compensation for produced electricity', () => {
    const line = frozenPriceLines({ price_components: [{ component_code: 'production_compensation', component_type: 'production_compensation', name: 'Ersättning', amount: 60, unit: 'ore_per_kwh', calculation_type: 'consumption_based' }] }, { customerKind: 'private' })
    expect(line).toEqual(['Ersättning: 60 öre/kWh exkl. moms'])
  })
})
