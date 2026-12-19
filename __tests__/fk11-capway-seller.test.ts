// masterplan: FK-11 (C5), owner decision B1b 2026-12-19
import { describe, expect, it } from 'vitest'
import { capwaySeller, CAPWAY_F_TAX_STATEMENT } from '@/lib/integrations/billing/capway/seller'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'b1000000-0000-4000-8000-000000000001', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service',
}
const standalone = {
  id: config.companyId, name: 'Varumärket El', legal_name: 'Syntetisk Elhandel AB', org_number: '559999-0000',
  normalized_org_number: null, vat_number: 'se 5599 9900 0001', address_line_1: 'Säljgatan 1', postal_code: '11120',
  city: 'Stockholm', country_code: 'SE', legal_company_id: null,
}

function payload(seller = capwaySeller(standalone, config)) {
  return buildCapwayInvoicePayload({
    config, seller, customer: { id: 'customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'pricing', total_inc_vat: 125 }, invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ description: 'El', amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
  })
}

function code(run: () => unknown) {
  try { run() } catch (error) { return error instanceof InvoiceProviderConfigError ? error.code : String(error) }
  return null
}

describe('FK-11 säljaruppgifter till Capway', () => {
  it('ett fristående bolag skickas med juridiskt namn, organisationsnummer, momsnummer och adress', () => {
    const sent = payload()
    expect(sent).toMatchObject({ claimantName: 'Syntetisk Elhandel AB', creditorReference: '5599990000' })
    expect(sent.extraFields).toEqual(expect.arrayContaining([
      { name: 'seller_legal_name', value: ['Syntetisk Elhandel AB'] },
      { name: 'seller_org_number', value: ['5599990000'] },
      { name: 'seller_vat_number', value: ['SE559999000001'] },
      { name: 'seller_address', value: ['Säljgatan 1, 11120 Stockholm', 'SE'] },
    ]))
    expect(sent.extraFields?.some(field => field.name === 'seller_f_tax')).toBe(false)
  })

  it('fordringsägarreferensen är aldrig bolagets UUID: utan organisationsnummer stoppas utskicket', () => {
    expect(code(() => capwaySeller({ ...standalone, org_number: null }, config))).toBe('capway_seller_org_number_missing')
    expect(code(() => capwaySeller({ ...standalone, org_number: config.companyId }, config))).toBe('capway_seller_org_number_missing')
    expect(payload().creditorReference).not.toBe(config.companyId)
    expect(capwaySeller(standalone, { ...config, rawSettings: { creditor_reference: 'CW-123' } }).creditorReference).toBe('CW-123')
  })

  it.each([
    ['utan juridiskt namn', { legal_name: ' ' }, 'capway_seller_legal_name_missing'],
    ['utan momsnummer', { vat_number: null }, 'capway_seller_vat_number_missing'],
    ['med ogiltigt momsnummer', { vat_number: 'SE123' }, 'capway_seller_vat_number_missing'],
    ['utan postort', { city: null }, 'capway_seller_address_missing'],
  ])('stoppar ett bolag %s', (_case, change, expected) => {
    expect(code(() => capwaySeller({ ...standalone, ...change }, config))).toBe(expected)
  })

  it('stoppar när utställaren saknas', () => {
    expect(code(() => capwaySeller(null, config))).toBe('capway_seller_missing')
  })

  it('fakturaadressen används som helhet när den finns, aldrig blandad med huvudadressen', () => {
    const seller = capwaySeller({ ...standalone, billing_address_line_1: 'Box 12', billing_postal_code: '10120',
      billing_city: 'Stockholm', billing_country_code: 'SE' }, config)
    expect(seller).toMatchObject({ street: 'Box 12', postalCode: '10120', city: 'Stockholm' })
    expect(code(() => capwaySeller({ ...standalone, billing_address_line_1: 'Box 12' }, config))).toBe('capway_seller_address_missing')
  })

  it('F-skatt skickas bara när anslutningen uttryckligen anger godkännandet', () => {
    const approved = capwaySeller(standalone, { ...config, rawSettings: { seller_f_tax_approved: true } })
    expect(payload(approved).extraFields).toContainEqual({ name: 'seller_f_tax', value: [CAPWAY_F_TAX_STATEMENT] })
    expect(capwaySeller(standalone, { ...config, rawSettings: { seller_f_tax_approved: 'true' } }).fTaxStatement).toBeNull()
  })
})
