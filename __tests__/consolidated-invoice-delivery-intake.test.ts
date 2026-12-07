// No Ediel masterplan ID: billing scenario regression
// Finding/scenario IDs: OPS-1811B-16 / SITE01.05 — a saved consolidated-invoice choice requires an explicit invoice delivery
// method (email/paper, the values the consolidated invoice owner accepts), stored in the intake price snapshot; it is never
// derived from an e-mail address or postal address. Import parses the explicit column/label.
import { describe, expect, it } from 'vitest'
import {
  CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE,
  consolidatedIntakePriceSnapshotFields,
  normalizeInvoiceDeliveryMethod,
  requireConsolidatedInvoiceDelivery,
} from '@/lib/customers/consolidatedInvoiceDelivery'
import { parseDelimitedCustomerRows } from '@/lib/customers/importParser'

describe('consolidated invoice delivery method (intake validation)', () => {
  it.each([
    ['email', 'email'], ['E-post', 'email'], ['epost', 'email'], [' e-mail ', 'email'],
    ['paper', 'paper'], ['Papper', 'paper'], ['pappersfaktura', 'paper'],
  ])('normalizes the explicit choice %s to %s', (raw, expected) => {
    expect(normalizeInvoiceDeliveryMethod(raw)).toBe(expected)
  })

  it.each([null, undefined, '', '  ', 'e_invoice', 'direct_debit', 'sms', 'true'])('does not accept %s as a consolidated delivery method', raw => {
    expect(normalizeInvoiceDeliveryMethod(raw)).toBeNull()
  })

  it('requires an explicit method when consolidated invoicing is chosen and returns it for the snapshot', () => {
    expect(requireConsolidatedInvoiceDelivery({ consolidatedInvoice: true, invoiceDeliveryMethod: 'E-post' })).toBe('email')
    expect(consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: true, invoiceDeliveryMethod: 'papper' })).toEqual({ invoice_delivery_method: 'paper' })
  })

  it.each([
    { invoiceDeliveryMethod: null }, { invoiceDeliveryMethod: '' }, { invoiceDeliveryMethod: 'e_invoice' },
    // An e-mail or postal address is not a delivery choice: nothing is derived from it.
    { invoiceDeliveryMethod: null, invoiceEmail: 'kund@example.invalid', billingStreet: 'Testgatan 1' },
  ])('refuses consolidated invoicing without an explicit method (%o) with a Swedish validation error', input => {
    expect(() => requireConsolidatedInvoiceDelivery({ consolidatedInvoice: true, ...input })).toThrow(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
    expect(() => consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: true, ...input })).toThrow(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
    expect(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE).toMatch(/Samlingsfaktura kräver/)
  })

  it('leaves non-consolidated intake unchanged: no requirement and no snapshot field added', () => {
    expect(requireConsolidatedInvoiceDelivery({ consolidatedInvoice: false, invoiceDeliveryMethod: null })).toBeNull()
    expect(consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: false, invoiceDeliveryMethod: null })).toEqual({})
    // An explicit method on a separate invoice is still recorded when valid, never invented when absent.
    expect(consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: false, invoiceDeliveryMethod: 'email' })).toEqual({ invoice_delivery_method: 'email' })
  })
})

describe('customer import parses the explicit invoice delivery method', () => {
  it.each(['fakturaleverans', 'Fakturaleveranssätt', 'invoice_delivery_method'])('maps the %s column', header => {
    const parsed = parseDelimitedCustomerRows(`förnamn;efternamn;samlingsfaktura;${header}\nAnna;Test;ja;E-post\n`)
    expect(parsed.rows[0]).toMatchObject({ consolidated_invoice: 'ja', invoice_delivery_method: 'E-post' })
  })

  it('keeps a consolidated row without the column visibly without a method (validation refuses it at intake)', () => {
    const parsed = parseDelimitedCustomerRows('förnamn;efternamn;samlingsfaktura\nAnna;Test;ja\n')
    expect(parsed.rows[0].invoice_delivery_method).toBeUndefined()
    expect(() => requireConsolidatedInvoiceDelivery({ consolidatedInvoice: true, invoiceDeliveryMethod: parsed.rows[0].invoice_delivery_method })).toThrow(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
  })
})
