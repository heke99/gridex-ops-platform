// Related fix to contract review 2026-12-17, AVT-064: a website capture is
// archived while it awaits manual verification. The verification RPC
// (gridex_verify_power_of_attorney_v1) then sets status 'signed' and
// signed_at = coalesce(signed_at, now()). Neither is part of the approval, so
// the archived original must stay bound: the customer can still read it and
// no second archive is written.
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
import { readCustomerPoaArchive } from '@/lib/customer-portal/poaArchiveRead'

const A = '11111111-1111-4111-8111-111111111111'
const C = '22222222-2222-4222-8222-222222222222'
const P = '33333333-3333-4333-8333-333333333333'
const acceptedAt = '2026-10-01T10:00:00Z'
const reference = 'poa_verification_synthetic-verify-binding-1234'
const scope = { companyId: A, customerId: C, powerOfAttorneyId: P }

beforeEach(() => {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Synthetic Tenant', org_number: '559999-9984' }],
    customers: [{ id: C, company_id: A, full_name: 'Synthetic Signer' }],
    customer_sites: [{ id: 'site-a', company_id: A, customer_id: C, street: 'Synthetic Street 1' }],
    powers_of_attorney: [{
      id: P, company_id: A, customer_id: C, customer_site_id: 'site-a', site_id: 'site-a',
      status: 'pending_verification', source: 'website_api', scope: 'supplier_switch', reference: 'POA-V', method: 'website_acceptance',
      accepted_at: acceptedAt, signed_at: null, signer_name: 'Synthetic Signer', signer_identity_number: '19900101-0000',
      valid_from: '2026-10-01', signed_scope_snapshot: ['supplier_switch'],
      fullmakt_snapshot: { legal_text: { body: 'Approved authorization text.', title: 'Fullmakt', version: 'v1' }, accepted_at: acceptedAt },
      evidence_payload: { verification_reference: reference, ip_address: '192.0.2.10', ip_address_source: 'signer_reported' },
      metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z',
    }],
  })
})

/** What the verification RPC changes on the row. */
function verify(poa: Row) {
  Object.assign(poa, { status: 'signed', signed_at: '2026-10-03T08:15:00Z', updated_at: '2026-10-03T08:15:00Z' })
}

describe('manual verification after the original was archived', () => {
  it('keeps the customer portal original readable after verification', async () => {
    const archived = await ensurePoaPdfArchive(scope)
    verify(io.db.tables.powers_of_attorney[0])
    const read = await readCustomerPoaArchive({ companyId: A, customerId: C }, reference, null)
    expect(read.pdf).toEqual(archived.pdf)
    expect(read.data.archive_integrity).toBe('verified')
  })

  it('reuses the archived original instead of writing a second archive', async () => {
    const archived = await ensurePoaPdfArchive(scope)
    const poa = io.db.tables.powers_of_attorney[0]
    verify(poa)
    const metadata = structuredClone(poa.metadata)
    const writes = io.db.writes.length, uploads = io.db.storageUploads.length
    expect(await ensurePoaPdfArchive(scope)).toEqual(archived)
    expect(io.db.writes).toHaveLength(writes)
    expect(io.db.storageUploads).toHaveLength(uploads)
    expect(poa.metadata).toEqual(metadata)
  })
})
