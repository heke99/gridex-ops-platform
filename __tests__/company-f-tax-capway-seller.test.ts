// Owner decision A (2026-12-19): F-skatt is a company setting; the Capway seller details read it
// and fall back to the old connection setting only while the company field is unset.
import { describe, expect, it } from 'vitest'
import { capwaySeller, capwaySellerFTax, CAPWAY_F_TAX_STATEMENT } from '@/lib/integrations/billing/capway/seller'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'b1000000-0000-4000-8000-000000000001', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service',
}
const issuer = {
  id: config.companyId, name: 'Varumärket El', legal_name: 'Syntetisk Elhandel AB', org_number: '559999-0000',
  normalized_org_number: null, vat_number: 'SE559999000001', address_line_1: 'Säljgatan 1', postal_code: '11120',
  city: 'Stockholm', country_code: 'SE', legal_company_id: null,
}
const connectionApproved = { ...config, rawSettings: { seller_f_tax_approved: true } }

function printedFTax(seller: ReturnType<typeof capwaySeller>) {
  const sent = buildCapwayInvoicePayload({
    config, seller, customer: { id: 'customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'pricing', total_inc_vat: 125 }, invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ description: 'El', amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
  })
  return sent.extraFields?.find((field) => field.name === 'seller_f_tax')?.value ?? null
}

describe('F-skatt från bolagets inställning', () => {
  it('ett bolag som är godkänt för F-skatt får uppgiften utskriven, även utan anslutningsinställning', () => {
    const seller = capwaySeller({ ...issuer, f_tax_approved: true }, config)
    expect(seller).toMatchObject({ fTaxStatement: CAPWAY_F_TAX_STATEMENT, fTaxSource: 'company' })
    expect(printedFTax(seller)).toEqual([CAPWAY_F_TAX_STATEMENT])
  })

  it('ett uttryckligt Nej på bolaget vinner över den gamla anslutningsinställningen', () => {
    const seller = capwaySeller({ ...issuer, f_tax_approved: false }, connectionApproved)
    expect(seller).toMatchObject({ fTaxStatement: null, fTaxSource: 'company' })
    expect(printedFTax(seller)).toBeNull()
  })

  it('bara när bolagets uppgift saknas läses anslutningens seller_f_tax_approved som reserv, och det rapporteras', () => {
    expect(capwaySellerFTax({ ...issuer, f_tax_approved: null }, connectionApproved))
      .toEqual({ statement: CAPWAY_F_TAX_STATEMENT, source: 'connection_fallback' })
    expect(capwaySeller(issuer, connectionApproved).fTaxSource).toBe('connection_fallback')
    expect(capwaySellerFTax({ ...issuer, f_tax_approved: null }, config)).toEqual({ statement: null, source: 'unset' })
  })

  it('godkännandet antas aldrig: text eller annat värde räknas inte som Ja', () => {
    expect(capwaySellerFTax({ ...issuer, f_tax_approved: 'true' }, config)).toEqual({ statement: null, source: 'unset' })
    expect(capwaySellerFTax({ ...issuer, f_tax_approved: 1 }, config).statement).toBeNull()
  })

  it('två bolag med olika uppgift påverkar inte varandra', () => {
    const a = capwaySeller({ ...issuer, f_tax_approved: true }, config)
    const b = capwaySeller({ ...issuer, id: 'b2', f_tax_approved: false }, { ...config, companyId: 'b2' })
    expect([a.fTaxStatement, b.fTaxStatement]).toEqual([CAPWAY_F_TAX_STATEMENT, null])
  })
})
