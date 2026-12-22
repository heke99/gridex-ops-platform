// The pre-contract information of a quote: prices with VAT for a private customer, the company's
// details, the withdrawal information and the button text, as data the website and partner can show.
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { SIGN_BUTTON_LABEL } from '@/app/sign/contract/[token]/SignSubmitButton'
import { buildPreContractInformation, ORDER_BUTTON_TEXT, readPreContractInformation } from '@/lib/customer-contracts/preContractInformation'
import PRE_CONTRACT_INFORMATION_SCHEMA from '@/lib/customer-contracts/preContractInformation.schema.json'
import { projectPublicWebsiteQuoteData } from '@/lib/pricing/publicWebsiteQuote'
import { PRICE_ROWS, summaryInput } from './helpers/agreementSummaryFixture'

const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')
const input = (customerKind: 'private' | 'business', phone: string | null = '010-000 00 00') => summaryInput({
  customerKind, company: { phone }, contract: { contractType: 'fixed', bindingMonths: 12, automaticRenewal: true },
  pricingSnapshot: { vat_rate: 0.25, price_components: PRICE_ROWS,
    base_price_components: [{ source_type: 'manual', label: 'Fastpris SE3', weight_percent: 100, fixed_price_sek_per_kwh: 0.8, price_area: 'SE3' }] },
})
const textOf = (value: unknown) => JSON.stringify(value)

describe('pre-contract information', () => {
  it('has the same button text as our own signing page', () => {
    expect(ORDER_BUTTON_TEXT).toBe('Teckna elavtal med betalningsskyldighet')
    expect(SIGN_BUTTON_LABEL).toBe(ORDER_BUTTON_TEXT)
  })

  it('shows a private customer prices including VAT and a business prices excluding VAT', () => {
    const consumer = buildPreContractInformation(input('private'))
    expect(consumer).toMatchObject({ prices_include_vat: true, price_type: 'fixed', withdrawal: { applies_to: 'consumer' } })
    expect(textOf(consumer.summary)).toContain('50 kr/mån')
    expect(textOf(consumer.summary)).toContain('inkl. moms')
    const business = buildPreContractInformation(input('business'))
    expect(business).toMatchObject({ prices_include_vat: false, withdrawal: { applies_to: 'sole_trader_only' } })
    expect(textOf(business.summary)).toContain('40 kr/mån')
  })

  it('holds the company, terms, withdrawal right and form, and what is missing', () => {
    const information = buildPreContractInformation(input('private', null))
    expect(information.missing_company_details).toEqual(['phone'])
    expect(information.withdrawal.information.text).toContain('Exempel Energi AB')
    expect(information.withdrawal.form.title).toBe('Ångerblankett')
    expect(textOf(information.withdrawal)).not.toContain('{{')
    expect(textOf(information.summary.items)).toContain('12 månader bindningstid')
    expect(information.fixed_price_information?.lines.length).toBeGreaterThan(0)
    expect(validateSchema({}, information, PRE_CONTRACT_INFORMATION_SCHEMA)).toEqual([])
  })

  it('is read back only when unchanged, also after a database round trip with other key order', () => {
    const information = buildPreContractInformation(input('private'))
    const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(information))).reverse())
    expect(readPreContractInformation(reordered)).toEqual(information)
    expect(readPreContractInformation({ ...information, prices_include_vat: false })).toBeNull()
    expect(readPreContractInformation(null)).toBeNull()
  })

  it('is part of the public quote answer', () => {
    const information = buildPreContractInformation(input('private'))
    const quote = { quote_reference: 'QUOTE-1', offer_reference: 'OFFER-1', valid_until: '2027-01-01T00:00:00Z', input: { resolution_id: 'resolution_1' },
      price_option_reference: 'option-1', invoice_delivery_method: 'email', site_count: 1, offer: { contract_type: 'fixed' }, lines: [] }
    expect(projectPublicWebsiteQuoteData({ ...quote, pre_contract_information: information }).pre_contract_information).toEqual(information)
    expect(projectPublicWebsiteQuoteData(quote).pre_contract_information).toBeNull()
  })
})
