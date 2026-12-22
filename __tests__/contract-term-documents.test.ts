// Plan 20261219 AVT-015, AVT-016, AVT-037 and AVT-039: the agreement PDF and the
// contract terms read the term from one source (contractTerm) and name the legal
// party apart from the brand. PDF text is read back from the rendered document.
// Two companies, one of which sells under a brand.
import { describe, expect, it } from 'vitest'
import { buildAgreementPdfBuffer, renderAgreementPdfBuffer, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { contractBillingEndText } from '@/lib/customer-contracts/contractDocumentTerms'
import { customerFacingLegalParty, legalPartyLines, legalPartySentence } from '@/lib/tenant/customerFacingSupport'

/** Text lines of a standard-font (Helvetica) PDF. */
function pdfLines(pdf: Buffer): string[] {
  return [...pdf.toString('latin1').matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped))
}

const companyA: AgreementPdfInput = {
  companyName: 'Alfa Elhandel AB',
  brandName: 'Alfa El',
  organizationNumber: '559111-1111',
  companyAddress: 'Alfagatan 1, 111 11 Stockholm',
  companySupportEmail: 'kundservice@alfa.example',
  customerName: 'Anna Andersson',
  customerNumber: 'A-1',
  contractNumber: 'AVT-A-1',
  contractName: 'Rörligt elpris',
  contractType: 'variable_monthly',
  signedAt: '2027-01-10T10:00:00Z',
  offerReference: 'offer-a',
  bindingMonths: 12,
  noticeDays: 30,
  automaticRenewal: true,
  legalVersions: [{ id: 'poa-a', type: 'power_of_attorney', title: 'Fullmakt', version: '1' }],
  powerOfAttorney: 'given',
  includeBillingEnd: true,
}

const companyB: AgreementPdfInput = {
  companyName: 'Beta Energi AB',
  brandName: 'beta energi ab',
  organizationNumber: '559222-2222',
  companyAddress: 'Betavägen 2, 222 22 Göteborg',
  customerName: 'Bo Berg',
  customerNumber: 'B-1',
  contractNumber: 'AVT-B-1',
  contractName: 'Fast pris',
  contractType: 'fixed',
  signedAt: '2027-01-10T10:00:00Z',
  offerReference: 'offer-b',
  bindingMonths: 24,
  noticeMonths: 1,
  automaticRenewal: false,
  legalVersions: [],
  includeBillingEnd: true,
}

describe('AVT-015/016/037: the agreement PDF prints the term from one source', () => {
  it('prints the notice period in days and a renewing binding as tillsvidare with a binding, not an end date', async () => {
    const text = pdfLines(await renderAgreementPdfBuffer(companyA)).join(' ')
    expect(text).toContain('Bindningstid: 12 månader')
    expect(text).toContain('Uppsägningstid: 30 dagar')
    expect(text).toContain('Avtalet gäller tills vidare med 12 månader bindningstid räknat från leveransstart.')
    expect(text).toContain('under uppsägningstiden på 30 dagar')
    expect(text).not.toContain('Avtalet gäller till och med')
  })

  it('prints a binding without renewal as a fixed term in months, for another company', async () => {
    const text = pdfLines(await renderAgreementPdfBuffer(companyB)).join(' ')
    expect(text).toContain('Uppsägningstid: 1 månad')
    expect(text).toContain('Avtalet är tecknat för 24 månader räknat från leveransstart.')
    expect(text).not.toContain('Alfa')
  })

  it('a stored last day wins and is printed as the end date', () => {
    const text = pdfLines(buildAgreementPdfBuffer({ ...companyB, endsAt: '2029-01-31' })).join(' ')
    expect(text).toContain('Avtalet gäller till och med 31 januari 2029.')
  })

  it('terms text: days win over months, zero notice means billing to the confirmed end, and a known start dates the binding end', () => {
    expect(contractBillingEndText({ bindingMonths: 0, noticeDays: 14, noticeMonths: 3 })[0]).toContain('uppsägningstiden på 14 dagar')
    expect(contractBillingEndText({ noticeDays: 1 })[0]).toContain('uppsägningstiden på 1 dag,')
    expect(contractBillingEndText({ noticeDays: 0 })[0]).toContain('Säger du upp avtalet faktureras elen fram till den dag leveransen bekräftat har upphört.')
    expect(contractBillingEndText({ bindingMonths: 1, startsOn: '2027-01-31', automaticRenewal: true })[0])
      .toContain('med 1 månad bindningstid räknat från leveransstart (till och med 27 februari 2027).')
    expect(contractBillingEndText({ bindingMonths: 12, startsOn: '2027-03-15', automaticRenewal: false })[0])
      .toContain('Avtalet är tecknat för 12 månader räknat från leveransstart, till och med 14 mars 2028.')
  })
})

describe('AVT-039: the legal party is not the brand', () => {
  it('names the legal company with org.nr and address, and the brand only as a brand', async () => {
    const lines = pdfLines(await renderAgreementPdfBuffer(companyA))
    const text = lines.join(' ')
    expect(text).toContain('Tack för att du har valt Alfa El.')
    expect(text).toContain('Avtalsparten är Alfa Elhandel AB (org.nr 559111-1111), som säljer el under varumärket Alfa El.')
    expect(text).toContain('Du gav Alfa Elhandel AB fullmakt enligt Fullmakt (version 1).')
    const party = lines.slice(lines.indexOf('AVTALSPART OCH KONTAKT') + 1, lines.indexOf('AVTALSPART OCH KONTAKT') + 6)
    expect(party).toEqual([
      'Avtalspart: Alfa Elhandel AB',
      'Org.nr: 559111-1111',
      'Adress: Alfagatan 1, 111 11 Stockholm',
      'Varumärke: Alfa El',
      'Kundservice: kundservice@alfa.example',
    ])
    expect(text).not.toContain('Du gav Alfa El fullmakt')
  })

  it('shows no separate brand when the brand is the legal name, and never another company', async () => {
    const lines = pdfLines(await renderAgreementPdfBuffer(companyB))
    const text = lines.join(' ')
    expect(text).toContain('Avtalsparten är Beta Energi AB (org.nr 559222-2222).')
    expect(text).toContain('Avtalspart: Beta Energi AB')
    expect(text).not.toContain('Varumärke:')
    expect(text).not.toMatch(/Alfa|559111-1111/)
  })

  it('the party helper keeps the legal name and uses the brand only without a legal name', () => {
    expect(customerFacingLegalParty({ legalName: ' Alfa  Elhandel AB ', brandName: 'Alfa El', organizationNumber: ' ', address: null }))
      .toEqual({ legalName: 'Alfa Elhandel AB', brandName: 'Alfa El', organizationNumber: null, address: null })
    const onlyBrand = customerFacingLegalParty({ legalName: '', brandName: 'Alfa El' })
    expect(onlyBrand).toEqual({ legalName: 'Alfa El', brandName: null, organizationNumber: null, address: null })
    expect(legalPartySentence(onlyBrand)).toBe('Avtalsparten är Alfa El.')
    expect(legalPartyLines(onlyBrand)).toEqual(['Avtalspart: Alfa El', 'Org.nr: -', 'Adress: -'])
  })
})
