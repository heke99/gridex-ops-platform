// AVT-069: an uploaded original and a later supplement are assessed the same
// way, and each archived original is kept as its own version. Calls the
// archive writer and the version reader over the shared fake database and
// storage. Two companies.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async () => undefined }))

import { ensurePoaPdfArchive, poaArchiveVersions, readPoaOriginalVersions } from '@/lib/customers/poaDocuments'
import { completePoaCaptureEvidence } from '@/lib/customers/poaEvidenceCompletion'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const PA = '33333333-3333-4333-8333-333333333333', PB = '44444444-4444-4444-8444-444444444444'
const acceptedAt = '2026-10-01T10:00:00Z'
const scope = { companyId: A, customerId: 'customer-a', powerOfAttorneyId: PA }
beforeEach(() => {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Tenant A', org_number: '559999-9984' }, { id: B, name: 'Tenant B', org_number: '559999-9976' }],
    customers: [{ id: 'customer-a', company_id: A, customer_number: 'K-A', full_name: 'Synthetic Alpha' }, { id: 'customer-b', company_id: B, customer_number: 'K-B', full_name: 'Synthetic Beta' }],
    customer_sites: [], grid_owner_information_requests: [],
    powers_of_attorney: [
      { id: PA, company_id: A, customer_id: 'customer-a', status: 'signed', source: 'website_api', reference: 'POA-A', method: 'website_acceptance',
        accepted_at: acceptedAt, signer_name: 'Synthetic Alpha', signer_identity_number: 'synthetic-a',
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant A', title: 'Fullmakt', version: 'v1' }, scopes: ['facility_information_lookup'] },
        evidence_payload: { verification_reference: 'verification-a', source: 'website_api' }, metadata: {} },
      { id: PB, company_id: B, customer_id: 'customer-b', status: 'signed', reference: 'POA-B', accepted_at: acceptedAt,
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant B' } }, evidence_payload: { verification_reference: 'verification-b' }, metadata: {} },
    ],
  })
})

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const archiveOf = (index = 0) => (io.db.tables.powers_of_attorney[index].metadata as Row).document_archive as Row
const uploadPath = (name: string) => `companies/${A}/customers/customer-a/customer/power_of_attorney/${name}.pdf`

/** Two different readable PDFs of the same fullmakt: before and after an evidence completion. */
async function twoOriginals() {
  const first = await ensurePoaPdfArchive(scope)
  await completePoaCaptureEvidence(scope, { signerName: 'Synthetic Alpha', signerIdentity: 'synthetic-a', method: 'website_acceptance', acceptedAt, signerIp: '192.0.2.10' })
  const second = await ensurePoaPdfArchive(scope)
  expect(sha(first.pdf)).not.toBe(sha(second.pdf))
  return { first, second }
}

function upload(name: string, bytes: Buffer) {
  const path = uploadPath(name)
  io.db.storageFiles.set(`customer-documents/${path}`, bytes)
  io.db.tables.powers_of_attorney[0].document_path = path
  return path
}

describe('AVT-069: every archived original is its own version', () => {
  it('a supplement upload after an uploaded original keeps both originals as versions with their own checksums', async () => {
    const { first, second } = await twoOriginals()
    const originalUpload = upload('original', first.pdf)
    const archivedOriginal = await ensurePoaPdfArchive(scope)
    const supplementUpload = upload('supplement', second.pdf)
    const archivedSupplement = await ensurePoaPdfArchive(scope)

    expect(archivedSupplement.path).not.toBe(archivedOriginal.path)
    const archive = archiveOf()
    // The replaced archive is never lost from the record.
    expect(archive.previous_paths).toEqual(expect.arrayContaining([archivedOriginal.path, originalUpload, supplementUpload]))
    const versions = poaArchiveVersions(archive)
    expect(versions.slice(-2)).toEqual([
      expect.objectContaining({ path: archivedOriginal.path, sha256: sha(first.pdf), original_upload: true, source_path: originalUpload }),
      expect.objectContaining({ path: archivedSupplement.path, sha256: sha(second.pdf), original_upload: true, source_path: supplementUpload }),
    ])
    expect(versions.map((version) => version.version)).toEqual(versions.map((_, index) => index + 1))
    // Both bytes are still in storage, unchanged.
    expect(io.db.storageFiles.get(`customer-documents/${archivedOriginal.path}`)).toEqual(first.pdf)
    expect(io.db.storageFiles.get(`customer-documents/${archivedSupplement.path}`)).toEqual(second.pdf)
  })

  it('the original and the supplement are assessed by the same rule; a damaged earlier version is reported, not hidden', async () => {
    const { first, second } = await twoOriginals()
    upload('original', first.pdf)
    const archivedOriginal = await ensurePoaPdfArchive(scope)
    upload('supplement', second.pdf)
    const archivedSupplement = await ensurePoaPdfArchive(scope)

    const reads = await readPoaOriginalVersions(scope)
    const byPath = new Map(reads.map((read) => [read.path, read]))
    expect(byPath.get(archivedOriginal.path)).toMatchObject({ status: 'verified', reason: null, current: false, original_upload: true })
    expect(byPath.get(archivedSupplement.path)).toMatchObject({ status: 'verified', reason: null, current: true, original_upload: true })

    io.db.storageFiles.set(`customer-documents/${archivedOriginal.path}`, second.pdf)
    expect((await readPoaOriginalVersions(scope)).find((read) => read.path === archivedOriginal.path))
      .toMatchObject({ status: 'integrity_failed', reason: 'checksum_mismatch' })
    io.db.storageFiles.delete(`customer-documents/${archivedOriginal.path}`)
    expect((await readPoaOriginalVersions(scope)).find((read) => read.path === archivedOriginal.path))
      .toMatchObject({ status: 'missing', reason: 'stored_object_missing' })
  })

  it('a supplement that is not a readable PDF is refused like the first upload, and nothing is replaced', async () => {
    const { first } = await twoOriginals()
    upload('original', first.pdf)
    await ensurePoaPdfArchive(scope)
    const before = structuredClone(archiveOf())
    upload('broken', Buffer.from('not a pdf'))
    await expect(ensurePoaPdfArchive(scope)).rejects.toThrow()
    expect(archiveOf()).toEqual(before)
  })

  it('archiving the same bytes again adds no version', async () => {
    await ensurePoaPdfArchive(scope)
    const versions = poaArchiveVersions(archiveOf())
    await ensurePoaPdfArchive(scope)
    expect(poaArchiveVersions(archiveOf())).toEqual(versions)
    expect(versions).toHaveLength(1)
  })

  it('a record written before versions lists its own archive as version 1', () => {
    expect(poaArchiveVersions({ path: 'p.pdf', sha256: 'a'.repeat(64), original_upload: true })).toEqual([
      { version: 1, path: 'p.pdf', sha256: 'a'.repeat(64), saved_at: null, original_upload: true, source_path: null, evidence_sha256: null, evidence_fingerprint_version: null },
    ])
    expect(poaArchiveVersions({})).toEqual([])
  })

  it('never reads another company\'s fullmakt versions', async () => {
    await ensurePoaPdfArchive(scope)
    await expect(readPoaOriginalVersions({ companyId: B, customerId: 'customer-a', powerOfAttorneyId: PA })).rejects.toThrow('Fullmakten hittades inte.')
    expect(await readPoaOriginalVersions({ companyId: B, customerId: 'customer-b', powerOfAttorneyId: PB })).toEqual([])
  })
})
