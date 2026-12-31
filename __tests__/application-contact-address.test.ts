import { expect, it, vi } from 'vitest'
import { eventVariables } from '@/lib/website/customerApplicationCommunication'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'
import { DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/emailTemplates'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: vi.fn() }))

// AVT-057. Kundens mottagaradress finns även när bolaget saknar kontaktuppgift.
it.each([null, 'support@example.invalid'])('håller isär support och mottagare med kontakt %s', supportEmail => {
  const email = 'kund@example.invalid'
  const vars = eventVariables({
    customer: { id: 'kund', customer_number: 'K1', email, full_name: 'Prov Kund', company_name: null },
    companyName: 'Provbolag', customerNumber: 'K1', supportEmail, contractNumber: 'A1',
    signedAt: '2026-12-01T10:00:00Z', withdrawalDeadline: '2026-12-15T10:00:00Z',
    startDate: '2027-01-01', priceSummary: 'Fast pris', legalVersionsSummary: 'Villkor 1', offerReference: 'E1',
  })
  expect(vars.customer_email).toBe(email)
  expect(vars.support_email).toBe(supportEmail ?? '')
  for (const eventKey of ['contract.application_received', 'contract.confirmation_sent', 'contract.cooling_off_sent']) {
    const row = DEFAULT_EMAIL_TEMPLATES.find(item => item.template_key === eventKey)!
    const rendered = renderEmailTemplate({
      ...row, id: 'mall', company_id: 'bolag', language: 'sv', is_active: true,
      created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
    }, vars, { eventKey })
    expect(rendered.html).toContain('Prov Kund')
    expect(rendered.html + rendered.text).not.toContain(email)
    if (supportEmail) expect(rendered.html).toContain('når du oss på ' + supportEmail)
    else expect(rendered.html).not.toContain('Har du frågor')
  }
})
