// Related to review 2026-12-16 round 2, section 5 (V2): a contract may be
// signed before its delivery start is known. The confirmation e-mail writes the
// unknown start out; the confirmation PDF must say the same, not "-".
import { describe, expect, it } from 'vitest'
import { buildAgreementPdfBuffer, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { contractStartDateForEmail } from '@/lib/email/contractStartDate'

function pdfLines(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped))
}

const input = (startsAt: string | null): AgreementPdfInput => ({
  companyName: 'Exempel Energi AB', customerName: 'Anna Andersson', customerNumber: 'KUND-77', contractNumber: 'AVT-1001',
  contractName: 'Rörligt elpris', signedAt: '2026-12-05T10:00:00Z', offerReference: 'offer-a', startsAt, legalVersions: [],
})

describe('confirmation PDF start date', () => {
  it('writes out an unknown start exactly as the confirmation e-mail does', () => {
    const lines = pdfLines(buildAgreementPdfBuffer(input(null)))
    expect(lines).toContain(`Önskat startdatum: ${contractStartDateForEmail(null)}`)
    expect(lines).not.toContain('Önskat startdatum: -')
  })

  it('still shows a known start date as a Swedish date', () => {
    expect(pdfLines(buildAgreementPdfBuffer(input('2026-11-01')))).toContain('Önskat startdatum: 1 november 2026')
  })
})
