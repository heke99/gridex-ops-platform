// Staff compare the application with the customer card, because an application
// never overwrites an existing customer. Synthetic data.
import { describe, expect, it } from 'vitest'
import { applicationCustomerDifferences } from '@/lib/website/applicationCustomerDifferences'

const stored = {
  customer_type: 'private', full_name: 'Sparad Kund', first_name: 'Sparad', last_name: 'Kund', email: 'sparad@example.invalid', phone: '070-123 45 67',
  billing_street: 'Gatan 1', billing_postal_code: '111 11', billing_city: 'Stad',
}

describe('application compared with the customer card', () => {
  it('lists what the applicant wrote next to what is stored', () => {
    expect(applicationCustomerDifferences({ customer: {
      customer_type: 'private', first_name: 'Annan', last_name: 'Person', email: 'annan@example.invalid', phone: '0709999999', invoice_email: 'faktura@example.invalid',
      billing_street: 'Nya gatan 9', billing_postal_code: '22222', billing_city: 'Stad', personal_number: '191212121212',
    } }, stored)).toEqual([
      { label: 'Namn', submitted: 'Annan Person', stored: 'Sparad Kund' },
      { label: 'E-post', submitted: 'annan@example.invalid', stored: 'sparad@example.invalid' },
      { label: 'Telefon', submitted: '0709999999', stored: '070-123 45 67' },
      { label: 'Faktura-e-post', submitted: 'faktura@example.invalid', stored: 'sparad@example.invalid' },
      { label: 'Fakturaadress', submitted: 'Nya gatan 9, 22222 Stad', stored: 'Gatan 1, 111 11 Stad' },
    ])
  })

  it('ignores format differences and details the applicant left out', () => {
    expect(applicationCustomerDifferences({ customer: { first_name: 'SPARAD', last_name: 'kund ', email: 'Sparad@example.invalid', phone: '+46701234567', billing_postal_code: '11111' } }, stored)).toEqual([])
    expect(applicationCustomerDifferences({ customer: {} }, stored)).toEqual([])
    expect(applicationCustomerDifferences({ customer: { email: 'x@example.invalid' } }, null)).toEqual([])
  })

  it('reads the flat public contract form and a detail missing on the card', () => {
    expect(applicationCustomerDifferences({ customerType: 'business', companyName: 'Nytt AB', phone: '08123456' }, { customer_type: 'business', company_name: 'Sparat AB', phone: null }))
      .toEqual([{ label: 'Namn', submitted: 'Nytt AB', stored: 'Sparat AB' }, { label: 'Telefon', submitted: '08123456', stored: null }])
  })
})
