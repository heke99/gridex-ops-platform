// The agreement summary the signing page needs before it offers the button. Tests of other parts
// of the page mock lib/customer-contracts/agreementSummaryData with this:
//   vi.mock('@/lib/customer-contracts/agreementSummaryData', async () =>
//     (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
import { buildAgreementSummary, type AgreementSummaryInput } from '@/lib/customer-contracts/agreementSummary'

type Overrides = {
  customerKind?: AgreementSummaryInput['customerKind']
  company?: Partial<AgreementSummaryInput['company']>
  contract?: Partial<AgreementSummaryInput['contract']>
  pricingSnapshot?: Record<string, unknown>
  paymentMethod?: string | null
}

export const PRICE_ROWS = [
  { component_code: 'monthly_fee', component_type: 'monthly_fee', name: 'Månadsavgift', amount: 40, unit: 'sek_month', calculation_type: 'fixed_monthly' },
  { component_code: 'spot_markup', component_type: 'spot_markup', name: 'Spotpåslag', amount: 4, unit: 'ore_per_kwh', calculation_type: 'consumption_based' },
  { component_code: 'variable_fee', component_type: 'variable_fee', name: 'Rörlig avgift', amount: 2, unit: 'ore_per_kwh', calculation_type: 'consumption_based' },
]

export function summaryInput(overrides: Overrides = {}): AgreementSummaryInput {
  return {
    customerKind: overrides.customerKind === undefined ? 'private' : overrides.customerKind,
    company: {
      name: 'Exempel Energi AB', organizationNumber: '559999-9999', address: 'Exempelvägen 1, 111 11 Provstad',
      phone: '010-000 00 00', website: 'https://exempel.invalid', email: 'kundservice@exempel.invalid', ...overrides.company,
    },
    contract: {
      contractType: 'variable_monthly', startsOn: '2027-02-01', endsOn: null, bindingMonths: null, noticeDays: null,
      noticeMonths: 1, automaticRenewal: null, priceArea: 'SE3', ...overrides.contract,
    },
    pricingSnapshot: overrides.pricingSnapshot ?? { vat_rate: 25, price_components: PRICE_ROWS },
    paymentMethod: overrides.paymentMethod ?? null,
  }
}

export function agreementSummaryDataMock(overrides: Overrides = {}) {
  return {
    loadAgreementSummary: async () => ({
      contractName: 'Provavtal', contractNumber: 'AVT-1', summary: buildAgreementSummary(summaryInput(overrides)),
    }),
  }
}
