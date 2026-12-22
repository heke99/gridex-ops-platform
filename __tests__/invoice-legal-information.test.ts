// N18 / FK-07: ellagen 9 kap. + förordning 2023:242 9, 10, 16 §§; from 2027 elmarknadslagen 12 kap. + förordning 2026:1522 12, 13, 19 §§
import { describe, expect, it } from 'vitest'
import {
  blockingInvoiceInformation, buildInvoiceLegalInformation, energyMixForInvoice, freezeInvoiceLegalInformation,
  invoiceLegalInformationText, missingInvoiceInformationMessage, readFrozenInvoiceLegalInformation,
  type CompanyEnergyMix, type InvoiceLegalInformationInput,
} from '@/lib/billing/invoiceLegalInformation'

const mix = (year: number): CompanyEnergyMix => ({ year, noSales: false, fossilPercent: 20.5, renewablePercent: 49.5, nuclearPercent: 30,
  co2GramsPerKwh: 150.4, nuclearWasteGramsPerKwh: 0.8, guaranteesOfOriginPercent: 60, basis: 'guarantees_of_origin' as const, source: 'Annullerade ursprungsgarantier' })
const base: InvoiceLegalInformationInput = {
  invoiceDate: '2026-12-22', customerKind: 'consumer', annualConsumptionKwh: 15000,
  company: { legalName: 'Testel AB', slug: 'testel', phone: '010-000 00 00', email: 'kund@example.invalid', serviceHours: 'vardagar 9-16',
    otherServices: 'Vi erbjuder inga övriga tjänster.', compensationTerms: 'Du får tillbaka det du har betalat för mycket.',
    averageConsumerKwhPerYear: 20000, averageBusinessKwhPerYear: null, averageUserBasis: 'villa med elvärme, bolagets kunder 2025' },
  energyMix: [mix(2025)], salesYears: [2025],
  contract: { name: 'Rörligt elpris', number: 'A-1', startsOn: '2026-01-01', endsOn: null, assigned: false },
  facility: { facilityId: '735999100000000001', gridAreaCode: 'STH', priceArea: 'SE3' },
  period: { start: '2026-11-01', end: '2026-11-30', kwh: 1000 }, previousYearKwh: 500, actualConsumption: true, baseUrl: 'https://ops.example.invalid/',
}
const text = (input: InvoiceLegalInformationInput) => buildInvoiceLegalInformation(input).lines.map(line => `${line.label}: ${line.text}`).join('\n')

describe('invoice legal information', () => {
  it('chooses the rulebook by invoice date', () => {
    expect(buildInvoiceLegalInformation({ ...base, invoiceDate: '2026-12-31' }).regulation).toBe('ellagen_2023_242')
    expect(buildInvoiceLegalInformation({ ...base, invoiceDate: '2027-01-01', energyMix: [mix(2025)] }).regulation).toBe('elmarknadslagen_2026_1522')
  })

  it('states every fact required on the invoice and refers to the named page', () => {
    const information = buildInvoiceLegalInformation(base)
    expect(information.missing).toEqual([])
    const printed = text(base)
    for (const expected of ['Testel AB, telefon 010-000 00 00, e-post kund@example.invalid', 'Områdesidentitet STH, anläggningsidentitet 735999100000000001',
      'Elområde: SE3', 'Rörligt elpris (avtalsnummer A-1), gäller från 2026-01-01 tills vidare', 'energiochklimatradgivningen.se', 'elpriskollen.se',
      'ei.se/kundflex', 'förnybara energikällor 49,5 %, kärnkraft 30 % och fossila energikällor 20,5 %', 'koldioxid 150,4 g/kWh och använt kärnbränsle 0,800 g/kWh',
      'https://ops.example.invalid/fakturainformation/testel', '1 000 kWh', '500 kWh', '20 000 kWh per år']) expect(printed).toContain(expected)
  })

  it('compares with the previous year in graphic form, proportionally', () => {
    const lines = buildInvoiceLegalInformation(base).lines
    const bars = lines.filter(line => line.text.startsWith('|')).map(line => line.text.split(' ')[0].length)
    expect(bars).toEqual([40, 20])
    const estimated = buildInvoiceLegalInformation({ ...base, actualConsumption: false })
    expect(estimated.lines.some(line => line.text.startsWith('|'))).toBe(false)
    expect(estimated.missing).toEqual([])
  })

  it('names each missing fact and where it is filled in, and never fills the gap', () => {
    const information = buildInvoiceLegalInformation({ ...base, energyMix: [], previousYearKwh: null,
      company: { ...base.company, phone: null, otherServices: ' ', compensationTerms: null, averageUserBasis: null },
      facility: { facilityId: null, gridAreaCode: null, priceArea: 'SE3' } })
    expect(blockingInvoiceInformation(information).map(item => item.key)).toEqual(['customer_service_phone', 'facility_id', 'grid_area_code',
      'energy_mix', 'other_services', 'compensation_terms'])
    expect(information.missing.filter(item => !item.blocking).map(item => item.key)).toEqual(['previous_year_consumption', 'average_user'])
    expect(information.missing.every(item => item.where.length > 0)).toBe(true)
    expect(information.lines.some(line => line.label.startsWith('Energikällor'))).toBe(false)
    expect(missingInvoiceInformationMessage(blockingInvoiceInformation(information))).toContain('Kundtjänstens telefonnummer (fylls i under Bolagsinställningar)')
    expect(() => freezeInvoiceLegalInformation(information)).toThrow()
  })

  it('uses the previous year\'s mix from 1 July and allows the year before until then', () => {
    expect(energyMixForInvoice([mix(2025)], '2027-07-01')?.year).toBe(2025)
    expect(energyMixForInvoice([mix(2025)], '2027-07-02')).toBeNull()
    expect(energyMixForInvoice([mix(2025), mix(2026)], '2027-05-01')?.year).toBe(2026)
    expect(energyMixForInvoice([{ ...mix(2025), fossilPercent: 40 }], '2026-12-22')).toBeNull()
  })

  it('does not stop a new company that sold nothing the year the mix concerns', () => {
    const missingFor = (invoiceDate: string, salesYears: number[]) => buildInvoiceLegalInformation({ ...base, invoiceDate, energyMix: [], salesYears })
      .missing.find(item => item.key === 'energy_mix')
    expect(missingFor('2026-12-22', [])).toMatchObject({ blocking: false })
    expect(missingFor('2026-12-22', [2026])).toMatchObject({ blocking: false })
    expect(missingFor('2026-12-22', [2025])).toMatchObject({ blocking: true })
    // Until 1 July the previous year's figures are not due yet; the year before them is.
    expect(missingFor('2027-07-01', [2026])).toMatchObject({ blocking: false })
    expect(missingFor('2027-07-02', [2026])).toMatchObject({ blocking: true })
    const none = { ...mix(2025), noSales: true, renewablePercent: null, nuclearPercent: null, fossilPercent: null, co2GramsPerKwh: null, nuclearWasteGramsPerKwh: null, guaranteesOfOriginPercent: null, basis: null }
    expect(text({ ...base, energyMix: [none] })).toContain('sålde ingen el under 2025')
  })

  it('shows Elpriskollen to consumers and small users only, and explains an assigned contract', () => {
    expect(text({ ...base, customerKind: 'business', annualConsumptionKwh: 250_000 })).not.toContain('elpriskollen.se')
    expect(text({ ...base, customerKind: 'business', annualConsumptionKwh: 90_000 })).toContain('elpriskollen.se')
    expect(text(base)).not.toContain('anvisat')
    expect(text({ ...base, contract: { ...base.contract, assigned: true } })).toContain('ditt elnätsföretag har anvisat oss')
  })

  it('freezes and reads back the same text, and leaves older approvals alone', () => {
    const frozen = freezeInvoiceLegalInformation(buildInvoiceLegalInformation(base))
    expect(invoiceLegalInformationText(readFrozenInvoiceLegalInformation(JSON.parse(JSON.stringify(frozen)))!)).toBe(text(base))
    expect(readFrozenInvoiceLegalInformation(undefined)).toBeNull()
    expect(() => readFrozenInvoiceLegalInformation({ schema: 'x' })).toThrow()
  })
})
