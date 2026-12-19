// Contract review 2026-12-17, AVT-065/AVT-024: names outside WinAnsi (for
// example "Sök Žan Łódź") cannot be drawn with the standard PDF font. Until the
// owner decides on an embedded Unicode font, the failure is explicit and safe:
// the accepted POA and its approval stay untouched and archiving can resume.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))

import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { FullmaktPdfUnsupportedCharactersError, renderFullmaktPdf } from '@/lib/email/fullmaktPdf'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'

const A = '11111111-1111-4111-8111-111111111111'
const P = '33333333-3333-4333-8333-333333333333'
const scope = { companyId: A, customerId: 'customer-a', powerOfAttorneyId: P }
const NAME = 'Sök Žan Łódź'

beforeEach(() => {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Synthetic El AB', org_number: '559999-9984' }],
    customers: [{ id: 'customer-a', company_id: A, full_name: NAME }], customer_sites: [],
    powers_of_attorney: [{ id: P, company_id: A, customer_id: 'customer-a', status: 'signed', source: 'website_api', reference: 'POA-U',
      method: 'website_acceptance', accepted_at: '2026-10-01T10:00:00Z', signer_name: NAME, signer_identity_number: '19900101-0000',
      fullmakt_snapshot: { legal_text: { body: 'Approved text.', title: 'Fullmakt', version: 'v1' }, customer: { name: NAME, identity: '19900101-0000' } },
      evidence_payload: { verification_reference: 'poa_verification_unicode-1234', ip_address: '192.0.2.10', ip_address_source: 'signer_reported' },
      metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z' }],
  })
})

describe('Unicode names in a fullmakt PDF', () => {
  it('names every unsupported character in one explicit, typed error', () => {
    const error = (() => { try { renderFullmaktPdf({ customerName: NAME, signerName: NAME }) } catch (caught) { return caught } })()
    expect(error).toBeInstanceOf(FullmaktPdfUnsupportedCharactersError)
    expect(error).toMatchObject({ code: 'poa_pdf_unsupported_characters', codePoints: ['U+0141', 'U+017A'] })
    expect((error as Error).message).toMatch(/Unicode-tecken \(U\+0141, U\+017A\).*Godkännandet och originaltexten har inte ändrats/)
  })

  it('still renders the WinAnsi subset of the same name', () => {
    expect(inspectPdfStructure(renderFullmaktPdf({ customerName: 'Sök Žan Ó' }))).toEqual({ ok: true })
  })

  it('leaves the accepted POA untouched and archiving resumable', async () => {
    const before = structuredClone(io.db.tables.powers_of_attorney[0])
    for (const attempt of [1, 2]) {
      const error = await ensurePoaPdfArchive(scope).catch((caught: unknown) => caught)
      expect(error, `attempt ${attempt}`).toMatchObject({ code: 'poa_pdf_unsupported_characters' })
      expect(io.db.tables.powers_of_attorney[0]).toEqual(before)
      expect((io.db.tables.powers_of_attorney[0].metadata as Row).pending_pdf_archive).toBeUndefined()
      expect(io.db.storageUploads).toHaveLength(0)
    }
    // Once the name is drawable (e.g. a Unicode font), the same POA archives normally.
    io.db.tables.powers_of_attorney[0].signer_name = 'Sok Zan Lodz'
    io.db.tables.powers_of_attorney[0].fullmakt_snapshot = { ...(before.fullmakt_snapshot as Row), customer: { name: 'Sok Zan Lodz', identity: '19900101-0000' } }
    expect((await ensurePoaPdfArchive(scope)).pdf.toString('latin1')).toContain('Sok Zan Lodz')
  })
})
