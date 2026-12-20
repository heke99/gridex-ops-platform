// QB23 (avtalsmallar-plan avsnitt 7, steg A:s fynd): subsetting Noto Sans with
// @pdf-lib/fontkit 1.1.1 writes a font program whose glyphs for letters such as
// Ł, ó, ź, Æ, ø, Š and Ž cannot be decoded (the composite glyphs lose their
// components), so a viewer shows blank or wrong letters. pdftotext still reads
// the text through the ToUnicode map, which is why the defect is invisible to a
// text round trip alone. The invoice copy and the newest fullmakt layout now
// embed the whole font; the output stays deterministic. Fullmakt layouts 1–3
// re-render earlier archives byte for byte, so they keep the subset as it was.
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { embeddedGlyphReport, hasPdftotext, pdftotext } from './helpers/embeddedFontGlyphs'

vi.mock('server-only', () => ({}))

import { renderInvoiceCopyPdf, type InvoiceCopyInput } from '@/lib/billing/invoiceCopyPdf'
import { FULLMAKT_PDF_LAYOUTS, renderFullmaktPdf } from '@/lib/email/fullmaktPdf'

const NAME = 'Łódź Ærø ŠŽ'
const sha = (pdf: Buffer) => createHash('sha256').update(pdf).digest('hex')

function invoice(sellerName: string): InvoiceCopyInput {
  return {
    invoice: {
      id: 'invoice-a', invoice_number: 'F-1001', invoice_reference: 'REF-1001', currency: 'SEK',
      issued_at: '2026-12-01T10:00:00Z', due_date: '2026-12-31', period_start: '2026-11-01', period_end: '2026-11-30',
      price_area_code: 'SE3', total_kwh: 412.5, amount_ex_vat: 600, vat_amount: 150, amount_inc_vat: 750, metadata: {},
    },
    lines: [{ description: 'Elenergi november', line_type: 'energy', quantity: 412.5, unit: 'kWh', unit_price: 1.2, amount_ex_vat: 600,
      vat_amount: 150, amount_inc_vat: 750, vat_rate: 0.25 }],
    seller: { legalName: sellerName, orgNumber: '559999-9999', vatNumber: null, addressLines: ['Exempelvägen 1', '111 11 Stockholm'],
      fTaxApproved: true, supportEmail: 'kundservice@exempel.test' },
  } as InvoiceCopyInput
}

function roundTrip(pdf: Buffer): string | null {
  const file = join(mkdtempSync(join(tmpdir(), 'qb23-font-')), 'document.pdf')
  writeFileSync(file, pdf)
  return pdftotext(file)
}

describe('invoice copy with characters outside Latin-1', () => {
  it('embeds a font whose drawn glyphs all decode', async () => {
    const pdf = await renderInvoiceCopyPdf(invoice(`${NAME} AB`))
    const report = await embeddedGlyphReport(pdf)
    expect(report.fonts).toBe(1)
    expect(report.drawn).toBeGreaterThan(20)
    expect(report).toMatchObject({ broken: [], empty: [] })
  })

  it('gives the same bytes for the same frozen invoice', async () => {
    const [first, second] = await Promise.all([renderInvoiceCopyPdf(invoice(`${NAME} AB`)), renderInvoiceCopyPdf(invoice(`${NAME} AB`))])
    expect(sha(first)).toBe(sha(second))
  })

  it.skipIf(!hasPdftotext())('round-trips the text through pdftotext', async () => {
    expect(roundTrip(await renderInvoiceCopyPdf(invoice(`${NAME} AB`)))).toContain(`${NAME} AB`)
  })
})

describe('fullmakt with characters outside WinAnsi', () => {
  it('embeds a font whose drawn glyphs all decode in the default layout', async () => {
    const pdf = await renderFullmaktPdf({ customerName: NAME, signerName: NAME, verificationReference: 'poa_verification_unicode-1234' })
    const report = await embeddedGlyphReport(pdf)
    expect(report.fonts).toBe(1)
    expect(report).toMatchObject({ broken: [], empty: [] })
  })

  it('gives the same bytes for the same document', async () => {
    const input = { customerName: NAME, legalText: 'Godkänd text för Łukasz.' }
    const [first, second] = await Promise.all([renderFullmaktPdf(input), renderFullmaktPdf(input)])
    expect(sha(first)).toBe(sha(second))
  })

  it.skipIf(!hasPdftotext())('round-trips the text through pdftotext', async () => {
    const text = roundTrip(await renderFullmaktPdf({ customerName: NAME, signerName: NAME }))
    expect(text).toContain(`Namn: ${NAME}`)
    expect(text).toContain(`Undertecknare: ${NAME}`)
  })

  it('keeps layouts 1, 2 and 3 byte for byte, so earlier archives still re-render to the same bytes', async () => {
    expect(FULLMAKT_PDF_LAYOUTS.slice(1)).toEqual([3, 2, 1])
    // An input whose lines differ per layout: scopes with move_out, a 12-month
    // last day, the period in words and a company signer.
    const input = {
      customerName: NAME, signerName: NAME, verificationReference: 'poa_verification_unicode-1234',
      signedScopes: ['supplier_switch', 'facility_information_lookup', 'move_out'], validTo: '2027-12-31',
      validToRule: 'default_12_months' as const, validityText: 'Fullmakten gäller från och med 2026-12-31 till och med 2027-12-31.',
      signerRoleLabel: 'Firmatecknare', signerSignsFor: 'Ærø AB',
    }
    // Computed with the subset embedding before this change.
    expect(sha(await renderFullmaktPdf({ ...input, layout: 3 }))).toBe(LAYOUT_3_UNICODE_SHA256)
    expect(sha(await renderFullmaktPdf({ ...input, layout: 2 }))).toBe(LAYOUT_2_UNICODE_SHA256)
    expect(sha(await renderFullmaktPdf({ ...input, layout: 1 }))).toBe(LAYOUT_1_UNICODE_SHA256)
  })

  it('keeps the standard-font bytes for a document that fits WinAnsi in every layout', async () => {
    for (const layout of FULLMAKT_PDF_LAYOUTS) {
      const pdf = await renderFullmaktPdf({ customerName: 'Sök Ó', layout })
      expect(pdf.toString('latin1')).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding')
      expect(pdf.toString('latin1')).not.toContain('/FontFile2')
    }
  })
})

const LAYOUT_3_UNICODE_SHA256 = '2d58de9f1224752ce54e8cc89b5cc74180e42466426de53f6a7dc4abbd4deccb'
const LAYOUT_2_UNICODE_SHA256 = '8bf0b4170135904331c8f47a665b09d14ac1af30dec8c6969631521aff8080a1'
const LAYOUT_1_UNICODE_SHA256 = '87c7f78de1bff8da524c8f0b49c71d82f337deae1c15a93273f66a5e16251500'
