// Contract review 2026-12-17, AVT-068: viewing an original never completes
// evidence or creates an archive. A missing original is reported as missing.
// Creating or restoring the archive is a separate, authorized and audited action.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, denied: false, permissions: ['poa.read'] as string[], operable: true,
  guard: { companyId: '', isPlatformAdmin: false, userId: 'admin-user-1', permissions: [] as string[], roles: [], email: null, isAdmin: true } }))
// Skyddade kunder prövas i r443-sviterna; kunden här är inte skyddad.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return {
  ...io.db.client, storage: { from: (bucket: string) => ({ ...io.db.client.storage.from(bucket), download: async (path: string) => {
    const bytes = io.db.storageFiles.get(`${bucket}/${path}`)
    return { data: bytes ? new Blob([new Uint8Array(bytes)]) : null, error: null }
  } }) } } } }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: async (required: string[] | { allOf: string[] }) => {
    const needed = Array.isArray(required) ? null : required.allOf
    if (io.denied || (needed && !needed.every((key) => io.permissions.includes(key)))) return { response: NextResponse.json({ error: 'Saknar behörighet' }, { status: 403 }) }
    return { guard: { ...io.guard, permissions: io.permissions } }
  },
  jsonError: (error: string, status: number) => NextResponse.json({ error }, { status }),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, guard: { companyId: string; isPlatformAdmin: boolean }) => {
  if (!guard.isPlatformAdmin && companyId !== guard.companyId) throw new Error('Denied')
  return companyId
} }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_user: string, companyId: string) => {
  if (!io.operable) throw new Error('paused')
  return companyId
} }))
vi.mock('@/lib/http/apiError', () => ({ internalApiError: ({ code, status = 500 }: { code: string; status?: number }) => NextResponse.json({ error: code }, { status }) }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: async () => undefined }))

import { GET, POST } from '@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'
import { readPoaOriginal } from '@/lib/customers/poaDocuments'
import { readCustomerPoaArchive } from '@/lib/customer-portal/poaArchiveRead'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const P = '44444444-4444-4444-8444-444444444444', PB = '55555555-5555-4555-8555-555555555555'
const reference = 'poa_verification_synthetic-read-only-1234'
const scope = { companyId: A, customerId: C, powerOfAttorneyId: P }

function seed() {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Tenant A', org_number: '559999-9984' }, { id: B, name: 'Tenant B', org_number: '559999-9976' }],
    customers: [{ id: C, company_id: A, full_name: 'Synthetic Alpha' }, { id: 'customer-b', company_id: B, full_name: 'Synthetic Beta' }],
    customer_sites: [], audit_logs: [], platform_usage_events: [],
    powers_of_attorney: [
      { id: P, company_id: A, customer_id: C, status: 'signed', source: 'website_api', reference: 'POA-A', method: 'website_acceptance',
        accepted_at: '2026-10-01T10:00:00Z', signer_name: 'Synthetic Alpha', signer_identity_number: 'synthetic-a',
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant A', title: 'Fullmakt', version: 'v1' } },
        evidence_payload: { verification_reference: reference, ip_address: '192.0.2.10', ip_address_source: 'signer_reported' }, metadata: {}, document_path: null },
      { id: PB, company_id: B, customer_id: 'customer-b', status: 'signed', reference: 'POA-B', accepted_at: '2026-10-01T10:00:00Z',
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant B' } }, evidence_payload: { verification_reference: 'poa_verification_b-1234' }, metadata: {} },
    ],
  })
}
const get = (id = P) => GET(new NextRequest(`https://ops.example/api/admin/powers-of-attorney/${id}/document`), { params: Promise.resolve({ powerOfAttorneyId: id }) })
const post = (body: unknown, id = P) => POST(new NextRequest(`https://ops.example/api/admin/powers-of-attorney/${id}/document`,
  { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ powerOfAttorneyId: id }) })
const reason = 'Original saknades i arkivet efter migreringen.'
function untouched() {
  return { writes: io.db.writes.length, uploads: io.db.storageUploads.length, files: new Map(io.db.storageFiles), rows: structuredClone(io.db.tables.powers_of_attorney) }
}
function expectNoWrites(before: ReturnType<typeof untouched>) {
  expect(io.db.writes).toHaveLength(before.writes)
  expect(io.db.storageUploads).toHaveLength(before.uploads)
  expect(io.db.storageFiles).toEqual(before.files)
  expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
}
async function restore() {
  io.permissions = ['poa.write', 'documents.write']
  const response = await post({ reason })
  io.permissions = ['poa.read']
  return response
}

beforeEach(() => {
  seed()
  Object.assign(io, { denied: false, permissions: ['poa.read'], operable: true })
  Object.assign(io.guard, { companyId: A, isPlatformAdmin: false })
})

describe('viewing the original never writes', () => {
  it('reports a never-archived original as missing from admin and portal', async () => {
    const before = untouched()
    const response = await get()
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'poa_original_missing', archive_status: 'not_archived' })
    await expect(readCustomerPoaArchive({ companyId: A, customerId: C }, reference, null)).rejects.toMatchObject({ code: 'poa_archive_unavailable' })
    expect(await readPoaOriginal(scope)).toEqual({ status: 'missing', reason: 'not_archived' })
    expectNoWrites(before)
  })

  it('does not complete a missing verification reference when only viewing', async () => {
    io.db.tables.powers_of_attorney[0].evidence_payload = {}
    const before = untouched()
    expect((await get()).status).toBe(404)
    expectNoWrites(before)
  })

  it('serves a complete archive from admin and portal without writing', async () => {
    expect((await restore()).status).toBe(200)
    const stored = io.db.storageFiles.get(`customer-documents/${io.db.tables.powers_of_attorney[0].document_path}`)!
    const before = untouched()
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Poa-Archive-Status')).toBe('verified')
    expect(response.headers.get('X-Poa-Evidence-Status')).toBe('current')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(stored)
    expect((await readCustomerPoaArchive({ companyId: A, customerId: C }, reference, null)).pdf).toEqual(stored)
    expectNoWrites(before)
  })

  it('reports a tampered archive and leaves it untouched in admin and portal', async () => {
    await restore()
    const key = `customer-documents/${io.db.tables.powers_of_attorney[0].document_path}`
    io.db.storageFiles.set(key, Buffer.from(io.db.storageFiles.get(key)!.toString('latin1').replace('Accepted terms', 'Modified terms'), 'latin1'))
    const before = untouched()
    expect((await get()).status).toBe(422)
    expect(await readPoaOriginal(scope)).toEqual({ status: 'integrity_failed', reason: 'checksum_mismatch' })
    await expect(readCustomerPoaArchive({ companyId: A, customerId: C }, reference, null)).rejects.toMatchObject({ code: 'poa_archive_unavailable' })
    expectNoWrites(before)
  })

  it('serves the archived original unchanged but flags evidence edited after archiving', async () => {
    await restore()
    const stored = io.db.storageFiles.get(`customer-documents/${io.db.tables.powers_of_attorney[0].document_path}`)!
    io.db.tables.powers_of_attorney[0].signer_name = 'Synthetic Edited'
    const before = untouched()
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Poa-Evidence-Status')).toBe('changed_since_archive')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(stored)
    expect(await readPoaOriginal(scope)).toMatchObject({ status: 'verified', evidence: 'changed_since_archive' })
    expectNoWrites(before)
  })

  it('reports a pointer whose stored object disappeared as missing', async () => {
    await restore()
    io.db.storageFiles.delete(`customer-documents/${io.db.tables.powers_of_attorney[0].document_path}`)
    const before = untouched()
    const response = await get()
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ archive_status: 'stored_object_missing' })
    expectNoWrites(before)
  })

  it('still hides another tenant\'s POA', async () => {
    const before = untouched()
    expect((await get(PB)).status).toBe(404)
    expectNoWrites(before)
  })
})

describe('creating or restoring the archive is an explicit audited action', () => {
  it('requires write rights to POAs and documents', async () => {
    io.permissions = ['poa.read', 'poa.write']
    const before = untouched()
    expect((await post({ reason })).status).toBe(403)
    expectNoWrites(before)
  })

  it.each([[{}], [{ reason: 'short' }], [{ reason, force: true }], ['text']])('requires a reason and nothing else (%j)', async (body) => {
    io.permissions = ['poa.write', 'documents.write']
    const before = untouched()
    expect((await post(body)).status).toBe(400)
    expectNoWrites(before)
  })

  it('refuses a tenant that cannot be operated', async () => {
    io.permissions = ['poa.write', 'documents.write']; io.operable = false
    const before = untouched()
    expect((await post({ reason })).status).toBe(403)
    expectNoWrites(before)
  })

  it('creates the archive once and records the actor, reason and result', async () => {
    const response = await restore()
    expect(response.status).toBe(200)
    const { data } = await response.json()
    const poa = io.db.tables.powers_of_attorney[0]
    expect(data).toMatchObject({ outcome: 'archived', path: poa.document_path })
    expect(data.sha256).toBe(createHash('sha256').update(io.db.storageFiles.get(`customer-documents/${poa.document_path}`)!).digest('hex'))
    expect(io.db.storageUploads).toHaveLength(1)
    expect(io.db.tables.audit_logs.map((row) => [row.action, row.actor_user_id, row.company_id, row.entity_id, (row.metadata as Row).reason])).toEqual([
      ['power_of_attorney_archive_restore_requested', 'admin-user-1', A, P, reason],
      ['power_of_attorney_archive_restored', 'admin-user-1', A, P, reason],
    ])
    expect(io.db.tables.audit_logs[1].new_values).toMatchObject({ outcome: 'archived', document_path: poa.document_path })
    const again = await restore()
    expect((await again.json()).data.outcome).toBe('already_archived')
    expect(io.db.storageUploads).toHaveLength(1)
  })

  it('does not report success when the approval record changed after archiving and the original stays unbound', async () => {
    await restore()
    const poa = io.db.tables.powers_of_attorney[0]
    // Not printed on the PDF, so a re-render gives the same bytes as the original.
    poa.legal_bundle_version_document_id = 'synthetic-other-document'
    const archive = structuredClone((poa.metadata as Row).document_archive)
    const response = await restore()
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'poa_evidence_changed_since_archive' })
    expect((poa.metadata as Row).document_archive).toEqual(archive)
    expect(io.db.storageUploads).toHaveLength(1)
    expect(io.db.tables.audit_logs.at(-1)).toMatchObject({ action: 'power_of_attorney_archive_restore_refused',
      new_values: { outcome: 'evidence_changed_since_archive' } })
  })

  it('never replaces a tampered original', async () => {
    await restore()
    const key = `customer-documents/${io.db.tables.powers_of_attorney[0].document_path}`
    const tampered = Buffer.from(io.db.storageFiles.get(key)!.toString('latin1').replace('Accepted terms', 'Modified terms'), 'latin1')
    io.db.storageFiles.set(key, tampered)
    const response = await restore()
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'poa_archive_integrity_failed' })
    expect(io.db.storageFiles.get(key)).toEqual(tampered)
    expect(io.db.storageUploads).toHaveLength(1)
  })
})
