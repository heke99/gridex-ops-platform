// masterplan: G2-ANGERFUNKTION
// Samlad åtgärdsplan 2026-12-19, avsnitt 13 "2v": the contract confirmation
// e-mail showed signed_at as the raw stored ISO timestamp. Every template
// rendering now shows it in Swedish local time (Europe/Stockholm), whichever
// producer passed it (online signing, website intake, company templates).
import { describe, expect, it } from 'vitest'
import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { formatEmailStockholmDateTime } from '@/lib/email/emailDateTime'
import { sampleEmailVariablesForEvent } from '@/lib/email/eventVariableContracts'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

function template(key: string): CompanyEmailTemplate {
  const row = DEFAULT_EMAIL_TEMPLATES.find(item => item.template_key === key)!
  return { ...row, id: 'default', company_id: 'company', language: 'sv', is_active: true, created_at: 'x', updated_at: 'x' }
}

describe('signed_at in customer e-mails', () => {
  it('the confirmation e-mail shows the Swedish local signing time, not the stored ISO instant', () => {
    const variables = { ...sampleEmailVariablesForEvent('contract.confirmation_sent'), signed_at: '2026-12-05T10:00:00.000Z' }
    const rendered = renderEmailTemplate(template('contract.confirmation_sent'), variables, { eventKey: 'contract.confirmation_sent' })
    for (const body of [rendered.text, rendered.html]) {
      expect(body).toContain('Tecknat: 5 december 2026 kl. 11:00')
      expect(body).not.toContain('2026-12-05T10:00')
    }
  })

  it('uses summer time and any stored offset form', () => {
    expect(formatEmailStockholmDateTime('2026-07-01T10:00:00Z')).toBe('1 juli 2026 kl. 12:00')
    expect(formatEmailStockholmDateTime('2026-12-31T23:30:00+00:00')).toBe('1 januari 2027 kl. 00:30')
    expect(formatEmailStockholmDateTime('2026-12-05 10:00:00+00')).toBe('2026-12-05 10:00:00+00')
  })

  it('leaves already formatted text and bare dates unchanged', () => {
    expect(formatEmailStockholmDateTime('5 december 2026 kl. 11:00')).toBe('5 december 2026 kl. 11:00')
    expect(formatEmailStockholmDateTime('2026-12-05')).toBe('2026-12-05')
    expect(formatEmailStockholmDateTime(null)).toBe('')
    const variables = { ...sampleEmailVariablesForEvent('contract.confirmation_sent'), signed_at: '5 december 2026 kl. 11:00' }
    expect(renderEmailTemplate(template('contract.confirmation_sent'), variables).text).toContain('Tecknat: 5 december 2026 kl. 11:00.')
  })

  it('only signed_at is reformatted; other variables are rendered as given', () => {
    const variables = { ...sampleEmailVariablesForEvent('contract.confirmation_sent'), signed_at: '2026-12-05T10:00:00Z', start_date: '2026-12-05T10:00:00Z' }
    expect(renderEmailTemplate(template('contract.confirmation_sent'), variables).text).toContain('Önskat startdatum: 2026-12-05T10:00:00Z.')
  })
})
