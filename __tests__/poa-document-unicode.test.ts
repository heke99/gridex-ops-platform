// Contract review 2026-12-17, AVT-065/AVT-024, owner decision D6 (2026-12-19):
// names outside WinAnsi (for example "Sök Žan Łódź") are drawn with the
// embedded Noto Sans font (SIL OFL). Only a character Noto Sans lacks is
// refused, explicitly and safely: the accepted POA and its approval stay
// untouched and archiving can resume.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { embeddedPdfText } from './helpers/pdfText'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))

import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { FULLMAKT_UNICODE_FONT_PATH, FullmaktPdfUnsupportedCharactersError, renderFullmaktPdf } from '@/lib/email/fullmaktPdf'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'

const A = '11111111-1111-4111-8111-111111111111'
const P = '33333333-3333-4333-8333-333333333333'
const scope = { companyId: A, customerId: 'customer-a', powerOfAttorneyId: P }
const NAME = 'Sök Žan Łódź'

function seed(name: string) {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Synthetic El AB', org_number: '559999-9984' }],
    customers: [{ id: 'customer-a', company_id: A, full_name: name }], customer_sites: [],
    powers_of_attorney: [{ id: P, company_id: A, customer_id: 'customer-a', status: 'signed', source: 'website_api', reference: 'POA-U',
      method: 'website_acceptance', accepted_at: '2026-10-01T10:00:00Z', signer_name: name, signer_identity_number: '19900101-0000',
      fullmakt_snapshot: { legal_text: { body: 'Approved text.', title: 'Fullmakt', version: 'v1' }, customer: { name, identity: '19900101-0000' } },
      evidence_payload: { verification_reference: 'poa_verification_unicode-1234', ip_address: '192.0.2.10', ip_address_source: 'signer_reported' },
      metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z' }],
  })
}
beforeEach(() => seed(NAME))

describe('Unicode names in a fullmakt PDF', () => {
  it('ships the font with its licence', () => {
    expect(fs.existsSync(FULLMAKT_UNICODE_FONT_PATH)).toBe(true)
    expect(fs.readFileSync(path.join(path.dirname(FULLMAKT_UNICODE_FONT_PATH), 'OFL.txt'), 'utf8')).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/)
  })

  it('draws a name outside WinAnsi with the whole embedded Noto Sans font', async () => {
    const pdf = await renderFullmaktPdf({ customerName: NAME, signerName: NAME, verificationReference: 'poa_verification_unicode-1234' })
    expect(inspectPdfStructure(pdf)).toEqual({ ok: true })
    const source = pdf.toString('latin1')
    expect(source).toMatch(/\/BaseFont \/NotoSans-Regular-\d+/)
    expect(source).toMatch(/\/FontFile2/)
    expect(source).not.toMatch(/\/BaseFont \/Helvetica/)
    // Layout 4 embeds the whole font (QB23: the fontkit subset breaks glyphs
    // such as Ł and Ž); layouts 1–3 keep their subset, see qb23-noto-font-full-embed.
    expect(pdf.length).toBeGreaterThan(300_000)
    expect(pdf.length).toBeLessThan(400_000)
    const text = embeddedPdfText(pdf)
    expect(text).toContain(`  Namn: ${NAME}`)
    expect(text).toContain(`  Undertecknare: ${NAME}`)
    expect(text).toContain('Verifikatsnummer: poa_verification_unicode-1234')
  })

  it('gives the same bytes for the same document', async () => {
    const input = { customerName: NAME, legalText: Array.from({ length: 120 }, (_, i) => `Klausul ${i + 1} för Łukasz`).join('\n') }
    const [first, second] = await Promise.all([renderFullmaktPdf(input), renderFullmaktPdf(input)])
    expect(createHash('sha256').update(first).digest('hex')).toBe(createHash('sha256').update(second).digest('hex'))
    const text = embeddedPdfText(first)
    expect(text.filter((line) => line.startsWith('Verifikatsnummer:')).length).toBe(text.filter((line) => /^Sida \d+ av \d+$/.test(line)).length)
    expect(text).toContain('Klausul 120 för Łukasz')
  })

  it('wraps by measured width so wide glyphs stay on the page', async () => {
    const pdf = await renderFullmaktPdf({ customerName: NAME, legalText: 'Ш'.repeat(200) })
    const lines = embeddedPdfText(pdf).filter((line) => line.startsWith('Ш'))
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.join('')).toBe('Ш'.repeat(200))
  })

  it('keeps the standard-font bytes for a document that fits WinAnsi', async () => {
    const pdf = await renderFullmaktPdf({ customerName: 'Sök Žan Ó' })
    expect(inspectPdfStructure(pdf)).toEqual({ ok: true })
    expect(pdf.toString('latin1')).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding')
    expect(pdf.toString('latin1')).toContain('S\xf6k \x8ean \xd3')
  })

  it('names every character the embedded font lacks in one explicit, typed error', async () => {
    const error = await renderFullmaktPdf({ customerName: NAME, signerName: '客戶 Łódź', legalText: 'Text \u0001' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(FullmaktPdfUnsupportedCharactersError)
    expect(error).toMatchObject({ code: 'poa_pdf_unsupported_characters', codePoints: ['U+0001', 'U+5BA2', 'U+6236'] })
    expect((error as Error).message).toMatch(/Unicode-tecken \(U\+0001, U\+5BA2, U\+6236\).*Godkännandet och originaltexten har inte ändrats/)
  })

  it('archives an accepted POA whose names need the embedded font', async () => {
    const archived = await ensurePoaPdfArchive(scope)
    expect(embeddedPdfText(archived.pdf)).toContain(`  Namn: ${NAME}`)
    expect(io.db.storageUploads).toHaveLength(1)
    expect(record(record(io.db.tables.powers_of_attorney[0].metadata).document_archive)).toMatchObject({ path: archived.path })
  })

  it('leaves the accepted POA untouched and archiving resumable when the font lacks a character', async () => {
    seed('客戶 Łódź')
    const before = structuredClone(io.db.tables.powers_of_attorney[0])
    for (const attempt of [1, 2]) {
      const error = await ensurePoaPdfArchive(scope).catch((caught: unknown) => caught)
      expect(error, `attempt ${attempt}`).toMatchObject({ code: 'poa_pdf_unsupported_characters' })
      expect(io.db.tables.powers_of_attorney[0]).toEqual(before)
      expect((io.db.tables.powers_of_attorney[0].metadata as Row).pending_pdf_archive).toBeUndefined()
      expect(io.db.storageUploads).toHaveLength(0)
    }
    io.db.tables.powers_of_attorney[0].signer_name = NAME
    io.db.tables.powers_of_attorney[0].fullmakt_snapshot = { ...(before.fullmakt_snapshot as Row), customer: { name: NAME, identity: '19900101-0000' } }
    expect(embeddedPdfText((await ensurePoaPdfArchive(scope)).pdf)).toContain(`  Namn: ${NAME}`)
  })
})

function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}
