// masterplan: G2-ANGERFUNKTION, AVT-045
// Samlad åtgärdsplan 2026-12-19 §8.1: the customer texts say 14 days from
// signing (ägarbeslut 1), show the early-start choice (ägarbeslut 2), name the
// attachment exactly (kö c) and carry no technical reference (kö d).
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { buildAgreementPdfBuffer, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/emailTemplates'
import { eventVariables } from '@/lib/website/customerApplicationCommunication'

function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped)).join(' ')
}

const input = (extra: Partial<AgreementPdfInput>): AgreementPdfInput => ({
  companyName: 'Exempel Energi AB', customerName: 'Anna Andersson', customerNumber: 'KUND-77', contractNumber: 'AVT-1001',
  contractName: 'Rörligt elpris', signedAt: '2026-12-05T10:00:00Z', offerReference: 'offer-a', legalVersions: [],
  withdrawalDeadline: '2026-12-19T22:59:59.999Z', ...extra,
})

describe('the confirmation PDF', () => {
  it('states 14 days from signing and the shifted last day, never one year', () => {
    const text = pdfText(buildAgreementPdfBuffer(input({})))
    expect(text).toContain('Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det.')
    expect(text).toContain('Din ångerfrist gäller till och med 21 december 2026.')
    expect(text).not.toMatch(/ett år|12 månader/)
  })

  it('shows the early-start request only when the customer asked for it', () => {
    const requested = pdfText(buildAgreementPdfBuffer(input({ earlyStartRequested: true })))
    expect(requested).toContain('Du begärde att leveransen ska kunna börja innan ångerfristen har gått ut.')
    expect(requested).toContain('2 kap. 15 §')
    const notRequested = pdfText(buildAgreementPdfBuffer(input({ earlyStartRequested: false })))
    expect(notRequested).toContain('Du begärde inte att leveransen ska börja innan ångerfristen har gått ut.')
    expect(notRequested).not.toContain('Du begärde att leveransen')
    const unknown = pdfText(buildAgreementPdfBuffer(input({})))
    expect(unknown).not.toContain('Du begärde')
  })
})

describe('the default e-mail templates', () => {
  const template = (key: string) => DEFAULT_EMAIL_TEMPLATES.find(t => t.template_key === key)!

  it('the confirmation has no technical reference and the heading "Villkor och information:"', () => {
    const confirmation = template('contract.confirmation_sent')
    for (const body of [confirmation.body_html, confirmation.body_text ?? '']) {
      expect(body).toContain('Villkor och information: {{legal_versions_summary}}')
      expect(body).not.toContain('Referens')
      expect(body).not.toContain('{{offer_reference}}')
      expect(body).not.toContain('Juridiska versioner')
    }
  })

  it('the withdrawal information says 14 days from signing', () => {
    const coolingOff = template('contract.cooling_off_sent')
    for (const body of [coolingOff.body_html, coolingOff.body_text ?? '']) {
      expect(body).toContain('inom 14 dagar från den dag du tecknade det')
      expect(body).toContain('till och med {{cancellation_deadline}}')
    }
  })
})

describe('the website confirmation e-mail', () => {
  it('names exactly the attached agreement confirmation, with no evidence claim', () => {
    const variables = eventVariables({ companyName: 'Exempel Energi', customer: { email: 'anna@example.test' } } as Parameters<typeof eventVariables>[0])
    expect(variables.agreement_pdf_note).toBe('Din avtalsbekräftelse bifogas som PDF.')
    expect(variables.agreement_pdf_note).not.toMatch(/bevis|frysta/)
  })
})
