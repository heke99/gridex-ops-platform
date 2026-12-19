// AVT-057: the customer's own address is never shown as the
// company's customer service. Only approved company contacts are used, and a
// missing contact gives a neutral text, never the recipient.
import { describe, expect, it } from 'vitest'
import { customerFacingSupportEmail, customerSupportContactText } from '@/lib/tenant/customerFacingSupport'

describe('AVT-057: customer-facing support contact', () => {
  it('uses the first approved company contact', () => {
    expect(customerFacingSupportEmail({ companyContacts: [null, ' kundservice@elbolag-a.test ', 'svar@elbolag-a.test'], recipientEmails: ['kund@example.test'] }))
      .toBe('kundservice@elbolag-a.test')
  })

  it('never returns the recipient, also with other case or spaces', () => {
    expect(customerFacingSupportEmail({ companyContacts: ['Kund@Example.test'], recipientEmails: [' kund@example.test'] })).toBeNull()
    expect(customerFacingSupportEmail({ companyContacts: ['kund@example.test', 'support@elbolag-b.test'], recipientEmails: ['KUND@example.test'] }))
      .toBe('support@elbolag-b.test')
  })

  it('ignores values that are not e-mail addresses', () => {
    expect(customerFacingSupportEmail({ companyContacts: ['', '   ', 'inte en adress', undefined], recipientEmails: [] })).toBeNull()
  })

  it('gives a neutral text naming the company when no contact is approved', () => {
    expect(customerSupportContactText(null, 'Elbolag A AB')).toBe('kundservice hos Elbolag A AB')
    expect(customerSupportContactText(null, '  ')).toBe('kundservice hos ditt elbolag')
    expect(customerSupportContactText('support@elbolag-a.test', 'Elbolag A AB')).toBe('support@elbolag-a.test')
  })

  it('keeps two companies apart: one company contact is never used for the other', () => {
    const a = customerFacingSupportEmail({ companyContacts: ['support@elbolag-a.test'], recipientEmails: ['kund@example.test'] })
    const b = customerFacingSupportEmail({ companyContacts: [null], recipientEmails: ['kund@example.test'] })
    expect(a).toBe('support@elbolag-a.test')
    expect(b).toBeNull()
    expect(customerSupportContactText(b, 'Elbolag B AB')).toBe('kundservice hos Elbolag B AB')
  })
})
