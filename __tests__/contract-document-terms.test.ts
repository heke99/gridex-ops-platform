// Owner decisions 2026-12-19: withdrawal right per customer type, billing end
// per contract kind, the fullmakt period, and the dynamic agreement PDF
// (non-Latin-1 names drawn with Noto Sans, never replaced by "?").
import { describe, expect, it } from 'vitest'
import {
  contractBillingEndText,
  powerOfAttorneyValidityText,
  swedishCalendarDate,
  withdrawalRightText,
  NO_WITHDRAWAL_RIGHT_TEXT,
  EARLY_START_NOT_REQUESTED_TEXT,
  EARLY_START_REQUESTED_TEXT,
} from '@/lib/customer-contracts/contractDocumentTerms'
import {
  AgreementPdfUnsupportedCharactersError,
  buildAgreementPdfBuffer,
  renderAgreementPdfBuffer,
  type AgreementPdfInput,
} from '@/lib/customer-contracts/agreementPdf'
import { frozenPriceLines } from '@/lib/customer-contracts/customerPriceText'
import { manualContractDiscountComponent } from '@/lib/pricing/manualContractDiscount'

describe('withdrawal right text per customer type', () => {
  it('a consumer reads 14 days, the last day and the early-start choice', () => {
    const text = withdrawalRightText({ right: 'consumer', lastDay: '2026-12-21', earlyStartRequested: false })!.join(' ')
    expect(text).toContain('inom 14 dagar')
    expect(text).toContain('till och med 21 december 2026')
    expect(text).toContain(EARLY_START_NOT_REQUESTED_TEXT)
    expect(text).not.toContain('enskild firma')
  })

  it('a sole trader has the same right and is told so', () => {
    const text = withdrawalRightText({ right: 'sole_trader', lastDay: '2026-12-21', earlyStartRequested: true })!.join(' ')
    expect(text).toContain('inom 14 dagar')
    expect(text).toContain('enskild firma')
    expect(text).toContain(EARLY_START_REQUESTED_TEXT)
  })

  it('an AB has no withdrawal right and no early-start text', () => {
    const text = withdrawalRightText({ right: 'none', lastDay: '2026-12-21', earlyStartRequested: true })
    expect(text).toEqual([NO_WITHDRAWAL_RIGHT_TEXT])
  })

  it('nothing is said when neither the holder nor a last day is known', () => {
    expect(withdrawalRightText({ right: null, lastDay: null, earlyStartRequested: null })).toBeNull()
  })
})

describe('billing end per contract kind', () => {
  it('a fixed-term contract is billed until supply ends, never after its last day', () => {
    const [text] = contractBillingEndText({ endsAt: '2027-12-31', bindingMonths: 12, noticeMonths: 1 })
    expect(text).toContain('till och med 31 december 2027')
    expect(text).toContain('aldrig efter avtalets sista dag')
    expect(text).toContain('flyttdagen')
  })

  it('a stored end instant is read as its Swedish calendar day', () => {
    expect(swedishCalendarDate('2027-12-31T22:59:59.999Z')).toBe('2027-12-31')
    expect(contractBillingEndText({ endsAt: '2027-12-31T22:59:59.999Z' })[0]).toContain('31 december 2027')
  })

  it('a binding period without renewal is a fixed term counted from delivery start', () => {
    const [text] = contractBillingEndText({ bindingMonths: 24, noticeMonths: 0, automaticRenewal: false })
    expect(text).toContain('24 månader räknat från leveransstart')
    // F2: no end date is stored, so billing does not stop at the end of the binding.
    expect(text).toContain('Fortsätter leveransen efter avtalstiden gäller det som avtalsvillkoren säger om priset därefter.')
    expect(text).not.toContain('aldrig efter avtalets sista dag')
  })

  it('an open-ended contract is billed through the notice period or to the confirmed end', () => {
    const [text] = contractBillingEndText({ endsAt: null, bindingMonths: 0, noticeMonths: 1 })
    expect(text).toContain('tills vidare')
    expect(text).toContain('uppsägningstiden på 1 månad')
    expect(text).toContain('bekräftat har upphört')
    expect(text).toContain('flyttdagen')
  })

  it('an open-ended contract with binding names the binding period', () => {
    expect(contractBillingEndText({ bindingMonths: 12, noticeMonths: 3 })[0]).toContain('tills vidare med 12 månader bindningstid')
  })
})

describe('fullmakt period', () => {
  it('prints the stored valid_from and valid_to', () => {
    expect(powerOfAttorneyValidityText({ validFrom: '2026-12-19', validTo: '2027-12-18' }))
      .toBe('Fullmakten gäller från och med 19 december 2026 till och med 18 december 2027.')
  })
  it('prints nothing without stored dates', () => {
    expect(powerOfAttorneyValidityText(null)).toBeNull()
  })
})

const base: AgreementPdfInput = {
  companyName: 'Exempel Energi AB',
  organizationNumber: '559999-9999',
  customerName: 'Anna Andersson',
  customerNumber: 'K-1',
  contractNumber: 'AVT-1',
  contractName: 'Rörligt elpris',
  contractType: 'variable_monthly',
  signedAt: '2026-12-05T10:00:00Z',
  offerReference: 'offer-a',
  bindingMonths: 0,
  noticeMonths: 1,
  legalVersions: [],
  includeBillingEnd: true,
}

/** Text lines of a standard-font (Helvetica) PDF. */
function pdfText(pdf: Buffer): string {
  return [...pdf.toString('latin1').matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped)).join(' ')
}

describe('dynamic agreement PDF', () => {
  it('Latin-1 text keeps the standard-font bytes', async () => {
    expect((await renderAgreementPdfBuffer(base)).equals(buildAgreementPdfBuffer(base))).toBe(true)
  })

  it('an AB customer reads that there is no withdrawal right', async () => {
    const text = pdfText(await renderAgreementPdfBuffer({ ...base, withdrawalRight: 'none', withdrawalDeadline: null }))
    expect(text).toContain('ÅNGERRÄTT')
    expect(text).toContain('inte är en enskild firma')
    expect(text).not.toContain('inom 14 dagar')
  })

  it('a sole trader without a stored deadline gets the period counted from signing', async () => {
    const text = pdfText(await renderAgreementPdfBuffer({
      ...base, withdrawalRight: 'sole_trader', withdrawalDeadline: null, withdrawalLastDay: '2026-12-21', earlyStartRequested: false,
    }))
    expect(text).toContain('inom 14 dagar')
    expect(text).toContain('21 december 2026')
    expect(text).toContain('enskild firma')
    expect(text).toContain('tidigast dagen efter')
  })

  it('prints the billing end of an open-ended contract and the given fullmakt period', async () => {
    const text = pdfText(await renderAgreementPdfBuffer({
      ...base,
      legalVersions: [{ id: 'poa', type: 'power_of_attorney', title: 'Fullmakt', version: '1' }],
      powerOfAttorney: 'given',
      powerOfAttorneyValidity: { validFrom: '2026-12-05', validTo: '2027-12-04' },
    }))
    expect(text).toContain('tills vidare')
    expect(text).toContain('uppsägningstiden på 1 månad')
    expect(text).toContain('Fullmakten gäller från och med 5 december 2026 till och med 4 december 2027.')
  })

  it('AVT-022: the fullmakt comes right after the contract data and the withdrawal information last', async () => {
    const text = pdfText(await renderAgreementPdfBuffer({
      ...base, withdrawalRight: 'consumer', withdrawalLastDay: '2026-12-21', earlyStartRequested: false,
      legalVersions: [{ id: 'poa', type: 'power_of_attorney', title: 'Fullmakt', version: '1' }, { id: 't', type: 'terms', title: 'Allmänna villkor', version: '1' }],
      powerOfAttorney: 'given',
    }))
    const order = ['DITT AVTAL', 'FULLMAKT', 'PRIS', 'ACCEPTERADE VILLKOR OCH DOKUMENT', 'ÅNGERRÄTT', 'AVTALSPART OCH KONTAKT'].map((heading) => text.indexOf(heading))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(text.split('Anna Andersson').length - 1).toBe(1)
  })

  it('a declined fullmakt prints no period', async () => {
    const text = pdfText(await renderAgreementPdfBuffer({
      ...base,
      legalVersions: [{ id: 'poa', type: 'power_of_attorney', title: 'Fullmakt', version: '1' }],
      powerOfAttorney: 'not_given',
      powerOfAttorneyValidity: { validFrom: '2026-12-05', validTo: '2027-12-04' },
    }))
    expect(text).toContain('Du lämnade ingen fullmakt')
    expect(text).not.toContain('Fullmakten gäller')
  })

  it('prints the frozen discount with campaign name and period, the monthly fee and no invoice fee', async () => {
    const discount = manualContractDiscountComponent({ value: 10, unit: 'ore_per_kwh', months: 6, campaignName: 'Vinter' })!
    const snapshot = {
      price_components_snapshot: [
        { component_code: 'monthly_fee', component_type: 'monthly_fee', name: 'Fast månadsavgift', amount: 39, unit: 'sek_month', calculation_type: 'fixed_monthly' },
        { component_code: 'invoice_fee', component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 0, unit: 'sek_invoice', calculation_type: 'fixed_invoice' },
        discount,
      ],
    }
    const text = pdfText(await renderAgreementPdfBuffer({ ...base, priceLines: frozenPriceLines(snapshot) }))
    expect(text).toContain('Rabatt Vinter: 10 öre/kWh')
    expect(text).toContain('i 6 månader räknat från den månad leveransen startar')
    expect(text).toContain('Fast månadsavgift: 39 kr/mån')
    expect(text).not.toMatch(/fakturaavgift/i)
  })

  it('a non-Latin-1 name is drawn with the embedded Noto Sans font, not replaced', async () => {
    const pdf = await renderAgreementPdfBuffer({ ...base, customerName: 'Łucja Wójcik', companyAddress: 'ul. Łódź 1' })
    const raw = pdf.toString('latin1')
    expect(raw.startsWith('%PDF-')).toBe(true)
    expect(raw).toContain('/FontFile2')
    expect(raw).toMatch(/NotoSans/)
    // The standard-font writer would have written "?ucja".
    expect(raw).not.toContain('?ucja')
    const { PDFDocument } = await import('pdf-lib')
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1)
    // Same input, same bytes.
    expect((await renderAgreementPdfBuffer({ ...base, customerName: 'Łucja Wójcik', companyAddress: 'ul. Łódź 1' })).equals(pdf)).toBe(true)
  })

  it('a character no font can draw is refused, never replaced', async () => {
    await expect(renderAgreementPdfBuffer({ ...base, customerName: 'Anna \u{1F600}' }))
      .rejects.toBeInstanceOf(AgreementPdfUnsupportedCharactersError)
  })
})
