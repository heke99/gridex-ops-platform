import type { CapwaySeller } from '@/lib/integrations/billing/capway/seller'

// FK-11: a validated, synthetic issuing legal entity for payload-builder tests.
export const syntheticCapwaySeller: CapwaySeller = {
  legalName: 'Syntetisk Elhandel AB', orgNumber: '5599990000', creditorReference: '5599990000',
  vatNumber: 'SE559999000001', street: 'Säljgatan 1', postalCode: '11120', city: 'Stockholm', country: 'SE',
  fTaxStatement: null,
}

// The company columns capwaySeller reads, for dispatch fixtures.
export const syntheticSellerCompanyColumns = {
  legal_name: 'Syntetisk Elhandel AB', org_number: '559999-0000', vat_number: 'SE559999000001',
  address_line_1: 'Säljgatan 1', postal_code: '11120', city: 'Stockholm', country_code: 'SE',
}
