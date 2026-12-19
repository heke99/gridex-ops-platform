// Contract review 2026-12-17, AVT-064: the evidence fingerprint must cover the
// whole immutable approval record. V2 is versioned; stored V1 hashes are never
// rewritten and keep verifying through version dispatch.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return {
  ...io.db.client, storage: { from: (bucket: string) => ({ ...io.db.client.storage.from(bucket), download: async (path: string) => {
    const bytes = io.db.storageFiles.get(`${bucket}/${path}`)
    return { data: bytes ? new Blob([new Uint8Array(bytes)]) : null, error: null }
  } }) } } } }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: async () => undefined }))

import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { completePoaCaptureEvidence } from '@/lib/customers/poaEvidenceCompletion'
import { readCustomerPoaArchive } from '@/lib/customer-portal/poaArchiveRead'
import { poaMailEvidence, poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { renderFullmaktPdf } from '@/lib/email/fullmaktPdf'

const A = '11111111-1111-4111-8111-111111111111'
const C = '22222222-2222-4222-8222-222222222222'
const P = '33333333-3333-4333-8333-333333333333'
const acceptedAt = '2026-10-01T10:00:00Z'
const reference = 'poa_verification_synthetic-fingerprint-1234'
const scope = { companyId: A, customerId: C, powerOfAttorneyId: P }

/** The V1 formula exactly as stored by every archive written before V2. */
function storedV1(poa: Row): string {
  return createHash('sha256').update(JSON.stringify({ ...poaMailEvidence(poa), accepted_at: poa.accepted_at,
    signed_at: poa.signed_at, signer_name: poa.signer_name, signer_identity_number: poa.signer_identity_number, method: poa.method })).digest('hex')
}
function base(): Row {
  return {
    id: P, company_id: A, customer_id: C, customer_site_id: 'site-a', site_id: 'site-a', metering_point_id: 'meter-a',
    status: 'signed', source: 'website_api', scope: 'supplier_switch', reference: 'POA-1', method: 'website_acceptance',
    accepted_at: acceptedAt, signed_at: acceptedAt, signer_name: 'Synthetic Signer', signer_identity_number: '19900101-0000',
    valid_from: '2026-10-01', valid_to: '2027-09-30', legal_text_version_id: 'legal-doc-a', signed_scope_snapshot: ['supplier_switch'],
    fullmakt_snapshot: { legal_text: { body: 'Approved authorization text.', title: 'Fullmakt', version: 'v1' }, customer: { name: 'Synthetic Signer', identity: '19900101-0000' } },
    evidence_payload: { verification_reference: reference, ip_address: '192.0.2.10', ip_address_source: 'signer_reported' },
    metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z',
  }
}

describe('V2 covers the whole immutable approval record', () => {
  const mutations: Array<[string, (poa: Row) => void]> = [
    ['company id', (poa) => { poa.company_id = '99999999-9999-4999-8999-999999999999' }],
    ['customer id', (poa) => { poa.customer_id = 'another-customer' }],
    ['facility', (poa) => { poa.customer_site_id = 'site-b'; poa.site_id = 'site-b' }],
    ['metering point', (poa) => { poa.metering_point_id = 'meter-b' }],
    ['frozen customer name', (poa) => { poa.fullmakt_snapshot = { ...(poa.fullmakt_snapshot as Row), customer: { name: 'Someone Else', identity: '19900101-0000' } } }],
    ['last valid day', (poa) => { poa.valid_to = '2028-09-30' }],
    ['legal text version', (poa) => { poa.legal_text_version_id = 'legal-doc-b' }],
    ['signer', (poa) => { poa.signer_identity_number = '19800101-0000' }],
    ['signed scope', (poa) => { poa.signed_scope_snapshot = ['supplier_switch', 'facility_information_lookup'] }],
    ['frozen holder', (poa) => { poa.evidence_payload = { ...(poa.evidence_payload as Row), acceptance_parties: {
      schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger', holder: { name: 'Other Holder AB', organization_number: '556000-0000' } } } }],
  ]
  it.each(mutations)('changes when the %s changes', (_label, mutate) => {
    const original = base(), changed = base()
    mutate(changed)
    expect(poaMailEvidenceFingerprint(changed)).not.toBe(poaMailEvidenceFingerprint(original))
  })

  it('ignores lifecycle fields that are not part of the approval', () => {
    const original = base(), later = { ...base(), status: 'revoked', revoked_at: '2026-11-01T10:00:00Z', notes: 'Note', updated_at: '2026-11-01T10:00:00Z' }
    expect(poaMailEvidenceFingerprint(later)).toBe(poaMailEvidenceFingerprint(original))
  })

  it('is independent of JSON key order in the stored snapshot', () => {
    const reordered = base()
    reordered.fullmakt_snapshot = { customer: { identity: '19900101-0000', name: 'Synthetic Signer' }, legal_text: { version: 'v1', title: 'Fullmakt', body: 'Approved authorization text.' } }
    expect(poaMailEvidenceFingerprint(reordered)).toBe(poaMailEvidenceFingerprint(base()))
  })
})

describe('stored V1 bindings keep verifying', () => {
  let historicPdf: Buffer, historicPath: string
  beforeEach(async () => {
    const poa = base()
    historicPdf = await renderFullmaktPdf({ reference: 'POA-1', legalText: 'Historic original bytes rendered before V2.' })
    const sha = createHash('sha256').update(historicPdf).digest('hex')
    historicPath = `companies/${A}/customers/${C}/powers-of-attorney/${P}/fullmakt-${sha}.pdf`
    poa.document_path = historicPath
    poa.metadata = { document_archive: { storage_bucket: 'customer-documents', path: historicPath, sha256: sha, saved_at: acceptedAt,
      verification_number: reference, evidence_sha256: storedV1(poa), previous_paths: [] } }
    io.db = createFakeDb({ companies: [{ id: A, name: 'Synthetic Tenant', org_number: '559999-9984' }],
      customers: [{ id: C, company_id: A, full_name: 'Synthetic Signer' }],
      customer_sites: [{ id: 'site-a', company_id: A, customer_id: C, street: 'Synthetic Street 1' }], powers_of_attorney: [poa] })
    io.db.storageFiles.set(`customer-documents/${historicPath}`, historicPdf)
  })

  it('reuses the historic archive without re-rendering or rewriting its hash', async () => {
    const before = structuredClone(io.db.tables.powers_of_attorney[0].metadata)
    expect(poaMailEvidenceFingerprint(io.db.tables.powers_of_attorney[0])).toBe(storedV1(io.db.tables.powers_of_attorney[0]))
    const archive = await ensurePoaPdfArchive(scope)
    expect(archive).toEqual({ path: historicPath, pdf: historicPdf })
    expect(io.db.storageUploads).toHaveLength(0)
    expect(io.db.tables.powers_of_attorney[0].metadata).toEqual(before)
  })

  it('serves the historic archive to the customer portal as verified', async () => {
    const read = await readCustomerPoaArchive({ companyId: A, customerId: C }, reference, null)
    expect(read.pdf).toEqual(historicPdf)
    expect(read.data.archive_integrity).toBe('verified')
    expect(io.db.writes.filter((write) => write.op !== 'select')).toHaveLength(0)
  })

  it('binds a revision after changed evidence to V2 and keeps the V1 original', async () => {
    const poa = io.db.tables.powers_of_attorney[0]
    poa.evidence_payload = { verification_reference: reference }
    ;(poa.metadata as Row).document_archive = { ...((poa.metadata as Row).document_archive as Row), evidence_sha256: storedV1(poa) }
    await completePoaCaptureEvidence(scope, { signerName: 'Synthetic Signer', signerIdentity: '19900101-0000', method: 'website_acceptance', acceptedAt, signerIp: '192.0.2.10' })
    const revision = await ensurePoaPdfArchive(scope)
    const archive = (poa.metadata as Row).document_archive as Row
    expect(revision.path).not.toBe(historicPath)
    expect(archive).toMatchObject({ evidence_fingerprint_version: 2, evidence_customer_id: C, previous_paths: [historicPath] })
    expect(archive.evidence_sha256).toBe(poaMailEvidenceFingerprint(poa))
    expect(archive.evidence_sha256).not.toBe(storedV1(poa))
    expect(io.db.storageFiles.get(`customer-documents/${historicPath}`)).toEqual(historicPdf)
  })

  it('gives callers the same fingerprint before and after a stale V1 original is re-archived', async () => {
    // Callers take the fingerprint before ensurePoaPdfArchive and compare it with
    // the archive afterwards (manual supplier request, queued mail, online signing).
    io.db.tables.powers_of_attorney[0].signed_at = '2026-10-03T08:15:00Z' // verified after the V1 archive
    const before = poaMailEvidenceFingerprint(io.db.tables.powers_of_attorney[0])
    const revision = await ensurePoaPdfArchive(scope)
    const poa = io.db.tables.powers_of_attorney[0], archive = (poa.metadata as Row).document_archive as Row
    expect(revision.path).not.toBe(historicPath)
    expect(archive.evidence_sha256).toBe(before)
    expect(poaMailEvidenceFingerprint(poa)).toBe(before)
    expect(io.db.storageFiles.get(`customer-documents/${historicPath}`)).toEqual(historicPdf)
  })

  it('honours an interrupted reservation recorded with a V1 hash and keeps its first upload', async () => {
    const poa = io.db.tables.powers_of_attorney[0]
    const firstSha = createHash('sha256').update(historicPdf).digest('hex')
    poa.document_path = null
    poa.metadata = { pending_pdf_archive: { sha256: firstSha, evidence_sha256: storedV1(poa) } }
    const archived = await ensurePoaPdfArchive(scope)
    expect(archived).toEqual({ path: historicPath, pdf: historicPdf })
    expect(io.db.storageUploads).toHaveLength(0)
    expect((poa.metadata as Row).document_archive).toMatchObject({ path: historicPath, evidence_fingerprint_version: 2 })
  })
})
