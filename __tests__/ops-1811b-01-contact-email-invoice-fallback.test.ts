// finding: OPS-1811B-01
// Owner decision 2026-12-02 (docs/billing/invoice-delivery-contact-email-fallback.md):
// the customer's contact email stays the invoice-email fallback in billing readiness
// (default legacy mode) and on the invoice document.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evaluateContractBillingAccountReadiness } from '@/lib/billing/billingReadiness'
import { invoiceDeliveryMode, resolveInvoiceDeliveryFor } from '@/lib/billing/effectiveInvoiceDelivery'

const contactOnly = { full_name: 'Syntetisk kund', email: 'kontakt@example.test', invoice_email: null }

describe('contact email as invoice-email fallback (OPS-1811B-01)', () => {
  beforeEach(() => { delete process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER })
  afterEach(() => { delete process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER })

  it('runs in legacy mode when no rollout flag is set', () => {
    expect(invoiceDeliveryMode()).toBe('legacy')
  })

  it('lets readiness pass on the contact email alone, without a distribution blocker', () => {
    const readiness = evaluateContractBillingAccountReadiness({ contract: { vat_rate: 25 }, customer: contactOnly, paymentTerms: { dueDays: 30 } })

    expect(readiness.evidence.invoice_email).toBe('kontakt@example.test')
    expect(readiness.blockers.map(blocker => blocker.code)).not.toContain('invoice_distribution_missing')
  })

  it('uses the contact email only after the contract and the customer invoice email', () => {
    const customer = { ...contactOnly, invoice_email: 'faktura@example.test' }
    expect(resolveInvoiceDeliveryFor('readiness', { contract: {}, customer })).toMatchObject({
      email: 'faktura@example.test', emailSource: 'customer_billing_profile',
    })
    expect(resolveInvoiceDeliveryFor('readiness', { contract: { invoice_email: 'avtal@example.test' }, customer })).toMatchObject({
      email: 'avtal@example.test', emailSource: 'contract_override',
    })
    expect(resolveInvoiceDeliveryFor('readiness', { contract: {}, customer: contactOnly })).toMatchObject({
      email: 'kontakt@example.test', emailSource: 'customer_billing_profile',
    })
  })

  it('puts the contact email on the invoice document in legacy mode as well', () => {
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: contactOnly })).toMatchObject({
      email: 'kontakt@example.test', emailSource: 'customer_billing_profile',
    })
  })

  it('drops the fallback everywhere when the shared resolver is switched on', () => {
    process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER = 'shared'
    const readiness = evaluateContractBillingAccountReadiness({ contract: { vat_rate: 25 }, customer: contactOnly, paymentTerms: { dueDays: 30 } })

    expect(readiness.evidence.invoice_email).toBeNull()
    expect(readiness.blockers.map(blocker => blocker.code)).toContain('invoice_distribution_missing')
  })
})
