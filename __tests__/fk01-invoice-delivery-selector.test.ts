// finding: FK-01 (C1, N5)
import { describe, expect, it, vi } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { frozenInvoiceDeliveryMethod, readFrozenInvoiceDelivery } from '@/lib/billing/invoiceDistribution'
import { buildInvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { capwayChannelCode, capwayInvoiceDelivery } from '@/lib/integrations/billing/capway/delivery'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

// The file builder module also loads server-only retention helpers; this test calls only pure builders.
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: async () => undefined }))

const config: CapwayConnectionConfig = {
  companyId: 'synthetic-company', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service', defaultPreferredChannel: 'Email',
}
const distribution = {
  id: 'item', invoice_recipient: 'Ekonomiavdelningen', invoice_email: 'rad@example.invalid', invoice_reference: 'Ref 42',
  invoice_address_snapshot: { recipient: 'Ekonomiavdelningen', email: 'faktura@example.invalid', reference: 'Ref 42',
    street: 'Avtalsgatan 7', postal_code: '33344', city: 'Göteborg', country: 'SE' },
}

describe('FK-01 one frozen delivery reader for file and Capway', () => {
  it('reads recipient, invoice e-mail, reference and complete address from the frozen distribution', () => {
    expect(readFrozenInvoiceDelivery({ distribution, deliveryMethod: 'email' })).toEqual({
      recipient: 'Ekonomiavdelningen', email: 'faktura@example.invalid', reference: 'Ref 42', street: 'Avtalsgatan 7',
      postalCode: '33344', city: 'Göteborg', country: 'SE', deliveryMethod: 'email', completePostalAddress: true,
    })
  })

  it('paper never carries an e-mail; a historical draft without a choice may use the row e-mail', () => {
    expect(readFrozenInvoiceDelivery({ distribution, deliveryMethod: 'paper' }).email).toBeNull()
    const withoutAddressEmail = { ...distribution, invoice_address_snapshot: { ...distribution.invoice_address_snapshot, email: null } }
    expect(readFrozenInvoiceDelivery({ distribution: withoutAddressEmail, deliveryMethod: null }).email).toBe('rad@example.invalid')
    expect(readFrozenInvoiceDelivery({ distribution: withoutAddressEmail, deliveryMethod: 'email' }).email).toBeNull()
  })

  it('reads the delivery method frozen in the calculation snapshot', () => {
    expect(frozenInvoiceDeliveryMethod({ invoice_delivery_method: 'paper' })).toBe('paper')
    expect(frozenInvoiceDeliveryMethod({ invoice_delivery_method: 'direct_debit' })).toBeNull()
    expect(frozenInvoiceDeliveryMethod(null)).toBeNull()
  })

  it('the invoice file row and the Capway delivery agree for the same frozen invoice', () => {
    const row = buildInvoiceFileRow({
      item: { id: 'item', total_kwh: 20, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 },
      invoice: { invoice_reference: 'INV-1', calculation_snapshot: { invoice_delivery_method: 'paper' } },
      customer: { id: 'customer', customer_type: 'private' }, underlay: { price_area: 'SE3' }, lines: [],
      legacyItem: distribution, billingMonth: '2026-11', now: new Date('2026-12-01T10:00:00Z'), provider: 'file_export',
    })
    const capway = capwayInvoiceDelivery({ ...config, rawSettings: { channel_codes: { paper: 'SYNTHETIC-PAPER' } } },
      readFrozenInvoiceDelivery({ distribution, deliveryMethod: 'paper' }))
    expect({ recipient: row.recipient, email: row.email, reference: row.reference, street: row.street, postalCode: row.postal_code,
      city: row.city, country: row.country }).toEqual({ recipient: capway.recipient, email: capway.email, reference: capway.reference,
      street: capway.street, postalCode: capway.postalCode, city: capway.city, country: capway.country })
  })
})

describe('FK-01 Capway channel codes (B1c)', () => {
  it('uses Capway\'s known e-mail code and the connection default for a draft without a choice', () => {
    expect(capwayChannelCode(config, 'email')).toBe('Email')
    expect(capwayChannelCode({ ...config, defaultPreferredChannel: 'SYNTHETIC-DEFAULT' }, null)).toBe('SYNTHETIC-DEFAULT')
  })

  it('reads paper and e-invoice codes only from the connection settings and never invents one', () => {
    const configured = { ...config, rawSettings: { channel_codes: { paper: 'SYNTHETIC-PAPER', e_invoice: 'SYNTHETIC-EINV' } } }
    expect(capwayChannelCode(configured, 'paper')).toBe('SYNTHETIC-PAPER')
    expect(capwayChannelCode(configured, 'e_invoice')).toBe('SYNTHETIC-EINV')
    expect(() => capwayChannelCode(config, 'paper')).toThrow(expect.objectContaining({ code: 'capway_channel_code_missing' }))
    expect(() => capwayChannelCode(config, 'e_invoice')).toThrow(expect.objectContaining({ code: 'capway_channel_code_missing' }))
  })

  it('refuses a delivery that does not satisfy the chosen method before anything is sent', () => {
    const paperConfig = { ...config, rawSettings: { channel_codes: { paper: 'SYNTHETIC-PAPER' } } }
    const incomplete = { ...distribution, invoice_address_snapshot: { ...distribution.invoice_address_snapshot, city: null } }
    expect(() => capwayInvoiceDelivery(paperConfig, readFrozenInvoiceDelivery({ distribution: incomplete, deliveryMethod: 'paper' })))
      .toThrow(expect.objectContaining({ code: 'invoice_distribution_paper_address_missing' }))
    const noEmail = { ...distribution, invoice_address_snapshot: { ...distribution.invoice_address_snapshot, email: null } }
    expect(() => capwayInvoiceDelivery(config, readFrozenInvoiceDelivery({ distribution: noEmail, deliveryMethod: 'email' })))
      .toThrow(expect.objectContaining({ code: 'invoice_distribution_email_missing' }))
    expect(() => capwayInvoiceDelivery(config, readFrozenInvoiceDelivery({ distribution: null, deliveryMethod: 'email' })))
      .toThrow(expect.objectContaining({ code: 'invoice_distribution_recipient_missing' }))
  })
})

describe('FK-01 Capway payload carries the frozen delivery', () => {
  const build = (deliveryMethod: 'email' | 'paper', customer: Record<string, unknown>) => buildCapwayInvoicePayload({
    config: { ...config, rawSettings: { channel_codes: { paper: 'SYNTHETIC-PAPER' } } }, seller: syntheticCapwaySeller, customer,
    pricingRun: { id: 'pricing', total_inc_vat: 125 }, underlay: { price_area: 'SE3' },
    pricingLines: [{ description: 'El', amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
    invoiceDate: '2026-12-01T12:00:00.000Z', dueDate: '2026-12-28T12:00:00.000Z',
    delivery: capwayInvoiceDelivery({ ...config, rawSettings: { channel_codes: { paper: 'SYNTHETIC-PAPER' } } },
      readFrozenInvoiceDelivery({ distribution, deliveryMethod })),
  })
  // Live customer columns differ from the frozen distribution and are never read for delivery.
  const liveCustomer = { id: 'customer', customer_number: 'K-1', first_name: 'Anna', last_name: 'Andersson',
    email: 'kontakt@example.invalid', invoice_email: 'levande@example.invalid', billing_street: 'Levande gatan 9' }

  it('e-mail: address, invoice e-mail, reference and channel in customer and debt fields', () => {
    const payload = build('email', liveCustomer)
    expect(payload).toMatchObject({ receiverReference: 'Ref 42', preferredChannel: 'Email',
      customer: { street: 'Avtalsgatan 7', zipCode: '33344', city: 'Göteborg', countryCode: 'SE', fullAddress: 'Avtalsgatan 7, 33344 Göteborg',
        email: 'faktura@example.invalid', preferredchannel: 'Email', invoiceChannel: 'Email' } })
    expect(payload.debts[0]).toMatchObject({ receiverFullName: 'Ekonomiavdelningen', receiverStreet: 'Avtalsgatan 7',
      receiverZipCode: '33344', receiverCity: 'Göteborg', receiverCountryCode: 'SE' })
  })

  it('paper: the configured paper code and no e-mail', () => {
    const payload = build('paper', liveCustomer)
    expect(payload.preferredChannel).toBe('SYNTHETIC-PAPER')
    expect(payload.customer?.email).toBeNull()
    expect(payload.customer?.invoiceChannel).toBe('SYNTHETIC-PAPER')
    expect(payload.debts[0].receiverStreet).toBe('Avtalsgatan 7')
  })
})
