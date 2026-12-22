// Owner decision D16 (2026-12-19): staff may explicitly rebind the archived
// fullmakt original when the approval record changed only in fields the PDF
// does not print. Explicit decision, reason, poa.write + documents.write,
// audit before and after, and the original is never overwritten: the archive
// record gets a new revision and keeps the earlier binding.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, permissions: ['poa.write', 'documents.write'] as string[], operable: true,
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
    if (needed && !needed.every((key) => io.permissions.includes(key))) return { response: NextResponse.json({ error: 'Saknar behörighet' }, { status: 403 }) }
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

import { HEAD, POST } from '@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'
import { readPoaOriginal } from '@/lib/customers/poaDocuments'
import { poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const P = '44444444-4444-4444-8444-444444444444', PB = '55555555-5555-4555-8555-555555555555'
const scope = { companyId: A, customerId: C, powerOfAttorneyId: P }
const reason = 'Juridikpaketets dokument-id rättades; texten är oförändrad.'

function seed() {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Tenant A', org_number: '559999-9984' }, { id: B, name: 'Tenant B', org_number: '559999-9976' }],
    customers: [{ id: C, company_id: A, full_name: 'Synthetic Alpha' }, { id: 'customer-b', company_id: B, full_name: 'Synthetic Beta' }],
    customer_sites: [], audit_logs: [], platform_usage_events: [],
    powers_of_attorney: [
      { id: P, company_id: A, customer_id: C, status: 'signed', source: 'website_api', reference: 'POA-A', method: 'website_acceptance',
        accepted_at: '2026-10-01T10:00:00Z', signer_name: 'Synthetic Alpha', signer_identity_number: 'synthetic-a', valid_to: '2027-10-01',
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant A', title: 'Fullmakt', version: 'v1' } },
        evidence_payload: { verification_reference: 'poa_verification_rebind-1234', ip_address: '192.0.2.10', ip_address_source: 'signer_reported' },
        metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z' },
      { id: PB, company_id: B, customer_id: 'customer-b', status: 'signed', reference: 'POA-B', accepted_at: '2026-10-01T10:00:00Z',
        fullmakt_snapshot: { legal_text: { body: 'Accepted terms for Tenant B' } }, evidence_payload: { verification_reference: 'poa_verification_b-1234' }, metadata: {} },
    ],
  })
}
const url = (id: string) => `https://ops.example/api/admin/powers-of-attorney/${id}/document`
const post = (body: unknown, id = P) => POST(new NextRequest(url(id), { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ powerOfAttorneyId: id }) })
const head = (id = P) => HEAD(new NextRequest(url(id), { method: 'HEAD' }), { params: Promise.resolve({ powerOfAttorneyId: id }) })
const poa = () => io.db.tables.powers_of_attorney[0]
const archive = () => (poa().metadata as Row).document_archive as Row
const snapshot = () => ({ rows: structuredClone(io.db.tables.powers_of_attorney), files: new Map(io.db.storageFiles), uploads: io.db.storageUploads.length })

beforeEach(async () => {
  seed()
  Object.assign(io, { permissions: ['poa.write', 'documents.write'], operable: true })
  Object.assign(io.guard, { companyId: A, isPlatformAdmin: false })
  expect((await post({ reason: 'Första arkivering av originalet.' })).status).toBe(200)
  io.db.tables.audit_logs.length = 0
})

describe('rebinding the archived original', () => {
  it('binds the unchanged original to a record that changed outside the PDF, as a new revision', async () => {
    const path = poa().document_path as string
    const bytes = io.db.storageFiles.get(`customer-documents/${path}`)!
    const first = structuredClone(archive())
    // Not printed on the PDF.
    poa().legal_bundle_version_document_id = 'synthetic-corrected-document'
    expect(await readPoaOriginal(scope)).toMatchObject({ evidence: 'changed_since_archive' })
    expect((await post({ reason })).status).toBe(409)
    io.db.tables.audit_logs.length = 0

    const response = await post({ reason, decision: 'rebind' })
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({ decision: 'rebind', outcome: 'rebound', path, revision: 2 })
    expect(await readPoaOriginal(scope)).toMatchObject({ status: 'verified', evidence: 'current', path })
    // Same object, same bytes, no upload; the earlier binding is kept.
    expect(io.db.storageFiles.get(`customer-documents/${path}`)).toEqual(bytes)
    expect(io.db.storageUploads).toHaveLength(1)
    expect(archive()).toMatchObject({ path, sha256: first.sha256, revision: 2, rebound_by: 'admin-user-1', rebind_reason: reason, evidence_fingerprint_version: 2,
      previous_paths: first.previous_paths,
      previous_bindings: [{ path, sha256: first.sha256, evidence_sha256: first.evidence_sha256, evidence_fingerprint_version: 2, revision: 1, saved_at: first.saved_at }] })
    expect(archive().evidence_sha256).not.toBe(first.evidence_sha256)
    expect(poaMailEvidenceIssues(poa())).toEqual([])
    expect(io.db.tables.audit_logs.map((row) => [row.action, row.actor_user_id, row.company_id, row.entity_id, (row.metadata as Row).reason])).toEqual([
      ['power_of_attorney_archive_rebind_requested', 'admin-user-1', A, P, reason],
      ['power_of_attorney_archive_rebound', 'admin-user-1', A, P, reason],
    ])
    expect(io.db.tables.audit_logs[1]).toMatchObject({ old_values: { evidence_sha256: first.evidence_sha256, revision: 1 },
      new_values: { evidence_sha256: archive().evidence_sha256, revision: 2, archive_sha256: first.sha256 } })
    const status = await head()
    expect(status.headers.get('X-Poa-Evidence-Status')).toBe('current')
  })

  it('refuses when the change is printed on the PDF and leaves the original and its record untouched', async () => {
    poa().signer_name = 'Synthetic Edited'
    const before = snapshot()
    const response = await post({ reason, decision: 'rebind' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'poa_archive_rebind_refused', reason: 'printed_content_changed' })
    expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
    expect(io.db.storageFiles).toEqual(before.files)
    expect(io.db.tables.audit_logs.map((row) => row.action)).toEqual(['power_of_attorney_archive_rebind_requested', 'power_of_attorney_archive_rebind_refused'])
    expect(io.db.tables.audit_logs[1].new_values).toEqual({ outcome: 'printed_content_changed' })
  })

  it('refuses when the archive already binds the current record, and when there is no archive', async () => {
    expect(await (await post({ reason, decision: 'rebind' })).json()).toMatchObject({ reason: 'already_current' })
    seed()
    const before = snapshot()
    const response = await post({ reason, decision: 'rebind' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ reason: 'not_archived' })
    expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
    expect(io.db.storageUploads).toHaveLength(before.uploads)
  })

  it('refuses a tampered original', async () => {
    poa().legal_bundle_version_document_id = 'synthetic-corrected-document'
    const key = `customer-documents/${poa().document_path}`
    io.db.storageFiles.set(key, Buffer.from(io.db.storageFiles.get(key)!.toString('latin1').replace('Accepted terms', 'Modified terms'), 'latin1'))
    const before = snapshot()
    expect(await (await post({ reason, decision: 'rebind' })).json()).toMatchObject({ reason: 'integrity_failed' })
    expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
  })

  it('requires poa.write and documents.write, a reason, an operable tenant and a known decision', async () => {
    poa().legal_bundle_version_document_id = 'synthetic-corrected-document'
    const before = snapshot()
    io.permissions = ['poa.write']
    expect((await post({ reason, decision: 'rebind' })).status).toBe(403)
    io.permissions = ['poa.write', 'documents.write']
    expect((await post({ reason: 'kort', decision: 'rebind' })).status).toBe(400)
    expect((await post({ reason, decision: 'overwrite' })).status).toBe(400)
    expect((await post({ reason, decision: 'rebind', force: true })).status).toBe(400)
    io.operable = false
    expect((await post({ reason, decision: 'rebind' })).status).toBe(403)
    expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
    expect(io.db.tables.audit_logs).toHaveLength(0)
  })

  it('another company cannot rebind or read the status of the fullmakt', async () => {
    io.guard.companyId = B
    poa().legal_bundle_version_document_id = 'synthetic-corrected-document'
    const before = snapshot()
    expect((await post({ reason, decision: 'rebind' })).status).toBe(404)
    expect((await head()).status).toBe(404)
    expect(io.db.tables.powers_of_attorney).toEqual(before.rows)
    expect(io.db.tables.audit_logs).toHaveLength(0)
  })
})

describe('the status headers without the document', () => {
  it('HEAD reports archive and evidence status without a body', async () => {
    const response = await head()
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Poa-Archive-Status')).toBe('verified')
    expect(response.headers.get('X-Poa-Evidence-Status')).toBe('current')
    expect(response.body).toBeNull()
    seed()
    const missing = await head()
    expect(missing.status).toBe(404)
    expect(missing.headers.get('X-Poa-Archive-Status')).toBe('not_archived')
  })
})
