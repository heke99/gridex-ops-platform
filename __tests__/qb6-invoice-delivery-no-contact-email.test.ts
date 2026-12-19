// finding: QB6-7, owner decision 2026-12-19 (supersedes OPS-1811B-01)
// The customer's general contact e-mail is never an invoice-delivery fallback. Billing readiness
// uses the same e-mail rule as the invoice document that dispatch later reads frozen
// (invoiceDistribution.ts): the contract's invoice e-mail, then the customer's invoice e-mail.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evaluateContractBillingAccountReadiness } from '@/lib/billing/billingReadiness'
import { resolveInvoiceDeliveryFor } from '@/lib/billing/effectiveInvoiceDelivery'
import { readFrozenInvoiceDelivery } from '@/lib/billing/invoiceDistribution'

const contactOnly = { full_name: 'Syntetisk kund', email: 'kontakt@example.test', invoice_email: null }
const modes = ['legacy', 'shared'] as const
const consumers = ['readiness', 'document'] as const

describe('QB6-7 invoice delivery never falls back to the contact e-mail', () => {
  beforeEach(() => { delete process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER })
  afterEach(() => { delete process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER })

  it('resolves no invoice e-mail from the contact e-mail for any consumer or mode', () => {
    for (const mode of modes) {
      for (const consumer of consumers) {
        expect(resolveInvoiceDeliveryFor(consumer, { contract: {}, customer: contactOnly }, mode)).toMatchObject({ email: null, emailSource: null })
      }
    }
  })

  it('keeps the contract invoice e-mail first and the customer invoice e-mail second', () => {
    const customer = { ...contactOnly, invoice_email: 'faktura@example.test' }
    for (const mode of modes) {
      for (const consumer of consumers) {
        expect(resolveInvoiceDeliveryFor(consumer, { contract: {}, customer }, mode))
          .toMatchObject({ email: 'faktura@example.test', emailSource: 'customer_billing_profile' })
        expect(resolveInvoiceDeliveryFor(consumer, { contract: { invoice_email: 'avtal@example.test' }, customer }, mode))
          .toMatchObject({ email: 'avtal@example.test', emailSource: 'contract_override' })
      }
    }
  })

  it('blocks readiness when only the contact e-mail exists, in the default mode as well', () => {
    for (const mode of [undefined, 'shared'] as const) {
      if (mode) process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER = mode
      const readiness = evaluateContractBillingAccountReadiness({ contract: { vat_rate: 25 }, customer: contactOnly, paymentTerms: { dueDays: 30 } })
      expect(readiness.evidence.invoice_email).toBeNull()
      expect(readiness.blockers.map(blocker => blocker.code)).toContain('invoice_distribution_missing')
    }
  })

  it('readiness reports the same e-mail as the frozen delivery dispatch reads after preparation', () => {
    for (const customer of [contactOnly, { ...contactOnly, invoice_email: 'faktura@example.test' }]) {
      const readiness = evaluateContractBillingAccountReadiness({ contract: { vat_rate: 25 }, customer, paymentTerms: { dueDays: 30 } })
      const document = resolveInvoiceDeliveryFor('document', { contract: {}, customer })
      const frozen = readFrozenInvoiceDelivery({
        distribution: { invoice_address_snapshot: { recipient: 'Syntetisk kund', email: document.email } },
        deliveryMethod: 'email',
      })
      expect(readiness.evidence.invoice_email).toBe(frozen.email)
    }
  })
})
