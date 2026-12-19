// AVT-070 and AVT-074: an extract of a signed fullmakt per recipient, bound to
// the archived original by its checksum and verifiable against it. Calls the
// extract builder, the send evidence of the manual outbox and the customer
// archive verification over the shared fake database and storage. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async () => undefined }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: async () => undefined }))

import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { buildPoaRecipientExtract, poaRecipientExtractText, verifyPoaRecipientExtract } from '@/lib/customers/poaRecipientExtract'
import { POA_PURPOSE_LABELS } from '@/lib/customers/poaPurposes'
import { manualPoaRecipientExtractEvidence } from '@/lib/email/manualEmailOutbox'
import { verifyCustomerPoaExtract } from '@/lib/customer-portal/poaArchiveRead'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_A = 'c1111111-1111-4111-8111-111111111111', CUSTOMER_B = 'c2222222-2222-4222-8222-222222222222'
const PA = '33333333-3333-4333-8333-333333333333', PB = '44444444-4444-4444-8444-444444444444'
const ORIGINAL = 'a'.repeat(64)
const acceptedAt = '2026-12-01T10:00:00Z'

function frozenPoa(id: string, company: string, customer: string, verification: string, extra: Row = {}): Row {
  return {
    id, company_id: company, customer_id: customer, status: 'signed', source: 'website_api', method: 'website_acceptance', reference: `POA-${id.slice(0, 4)}`,
    power_of_attorney_reference: `poa_${id.slice(0, 8)}`, accepted_at: acceptedAt, signed_at: acceptedAt,
    signer_name: 'Synthetic Signer', signer_identity_number: '191212121212', valid_from: '2026-12-01', valid_to: '2027-11-30',
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    fullmakt_snapshot: { legal_text: { body: 'Signed legal text body', title: 'Fullmakt', version: 'v1' }, customer: { name: 'Synthetic Customer', identity: '191212121212' } },
    evidence_payload: { verification_reference: verification, ip_address: '192.0.2.10', ip_address_source: 'signer_reported',
      verified_signature: { provider: 'bankid', status: 'completed', verification_source: 'server_callback', reference: 'bankid-ref-1' },
      acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger',
        holder: { name: 'Synthetic Energy AB', organization_number: '559999-9984' },
        customer: { name: 'Synthetic Customer', identity: '191212121212' },
        facility: { site_id: null, found: false, facility_id: '735999000000000001', street: 'Testgatan 1', postal_code: '11122', city: 'Teststad' },
        metering_point: { id: null, found: false, metering_point_id: '735999000000000002' } } },
    metadata: {}, ...extra,
  }
}

beforeEach(() => {
  io.db = createFakeDb({
    companies: [{ id: A, name: 'Tenant A' }, { id: B, name: 'Tenant B' }],
    customers: [{ id: CUSTOMER_A, company_id: A, full_name: 'Synthetic Customer', status: 'active' }, { id: CUSTOMER_B, company_id: B, full_name: 'Other', status: 'active' }],
    customer_sites: [], grid_owner_information_requests: [],
    powers_of_attorney: [frozenPoa(PA, A, CUSTOMER_A, 'poa_verification_synthetic-a-12345678'), frozenPoa(PB, B, CUSTOMER_B, 'poa_verification_synthetic-b-12345678')],
  })
})

describe('AVT-070: each recipient gets only what it needs', () => {
  it('the grid owner gets the customer, the facility and the grid-owner purposes, nothing of the signing evidence', () => {
    const extract = buildPoaRecipientExtract({ poa: io.db.tables.powers_of_attorney[0], recipient: 'grid_owner', originalSha256: ORIGINAL })
    expect(extract.purposes).toEqual([POA_PURPOSE_LABELS.grid_owner_data, POA_PURPOSE_LABELS.metering_data])
    expect(extract.facility).toEqual({ facility_id: '735999000000000001', metering_point_id: '735999000000000002', street: 'Testgatan 1', postal_code: '11122', city: 'Teststad' })
    expect(extract.customer).toEqual({ name: 'Synthetic Customer', identity: '191212121212' })
    const text = JSON.stringify(extract) + poaRecipientExtractText(extract)
    for (const secret of ['192.0.2.10', 'bankid-ref-1', 'Signed legal text body', POA_PURPOSE_LABELS.current_supplier_contract, POA_PURPOSE_LABELS.supplier_switch]) {
      expect(text).not.toContain(secret)
    }
  })

  it('the current supplier gets the customer, the anläggnings-id and the contract purpose only', () => {
    const extract = buildPoaRecipientExtract({ poa: io.db.tables.powers_of_attorney[0], recipient: 'current_supplier', originalSha256: ORIGINAL })
    expect(extract.purposes).toEqual([POA_PURPOSE_LABELS.current_supplier_contract])
    expect(extract.facility).toEqual({ facility_id: '735999000000000001', metering_point_id: null, street: null, postal_code: null, city: null })
    const text = JSON.stringify(extract) + poaRecipientExtractText(extract)
    for (const secret of ['192.0.2.10', 'bankid-ref-1', 'Testgatan', '735999000000000002', POA_PURPOSE_LABELS.metering_data]) expect(text).not.toContain(secret)
  })

  it.each([
    ['a fullmakt that does not cover the recipient', { signed_scope_snapshot: ['grid_owner_data'] }, 'current_supplier', ORIGINAL, 'poa_extract_purpose_not_covered'],
    ['no archived original', {}, 'grid_owner', 'not-a-hash', 'poa_extract_original_missing'],
    ['no verification reference', { evidence_payload: {} }, 'grid_owner', ORIGINAL, 'poa_extract_reference_missing'],
  ] as const)('is refused for %s', (_name, change, recipient, original, code) => {
    expect(() => buildPoaRecipientExtract({ poa: { ...io.db.tables.powers_of_attorney[0], ...change }, recipient, originalSha256: original })).toThrow(code)
  })
})

describe('AVT-074: the extract is verifiable against the signed original', () => {
  const original = () => ({ sha256: ORIGINAL, powerOfAttorneyReference: `poa_${PA.slice(0, 8)}`, verificationReference: 'poa_verification_synthetic-a-12345678' })

  it('names the original checksum and references and verifies; the same input gives the same checksum', () => {
    const extract = buildPoaRecipientExtract({ poa: io.db.tables.powers_of_attorney[0], recipient: 'grid_owner', originalSha256: ORIGINAL })
    expect(extract).toMatchObject({ original_sha256: ORIGINAL, power_of_attorney_reference: `poa_${PA.slice(0, 8)}`, verification_reference: 'poa_verification_synthetic-a-12345678' })
    expect(extract.extract_sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(buildPoaRecipientExtract({ poa: io.db.tables.powers_of_attorney[0], recipient: 'grid_owner', originalSha256: ORIGINAL })).toEqual(extract)
    expect(verifyPoaRecipientExtract(extract, original())).toEqual({ ok: true })
    expect(poaRecipientExtractText(extract)).toContain(`(SHA-256): ${ORIGINAL}`)
  })

  it('detects a changed extract, another original and another fullmakt', () => {
    const extract = buildPoaRecipientExtract({ poa: io.db.tables.powers_of_attorney[0], recipient: 'grid_owner', originalSha256: ORIGINAL })
    expect(verifyPoaRecipientExtract({ ...extract, purposes: [...extract.purposes, POA_PURPOSE_LABELS.supplier_switch] }, original())).toEqual({ ok: false, issue: 'extract_changed' })
    expect(verifyPoaRecipientExtract(extract, { ...original(), sha256: 'b'.repeat(64) })).toEqual({ ok: false, issue: 'original_mismatch' })
    expect(verifyPoaRecipientExtract(extract, { ...original(), verificationReference: 'other' })).toEqual({ ok: false, issue: 'reference_mismatch' })
    expect(verifyPoaRecipientExtract({}, original())).toEqual({ ok: false, issue: 'schema_unknown' })
  })

  it('the customer verifies an extract against the archived original of their own company only', async () => {
    await ensurePoaPdfArchive({ companyId: A, customerId: CUSTOMER_A, powerOfAttorneyId: PA })
    await ensurePoaPdfArchive({ companyId: B, customerId: CUSTOMER_B, powerOfAttorneyId: PB })
    const poaA = io.db.tables.powers_of_attorney.find((row) => row.id === PA)!
    const archived = String(((poaA.metadata as Row).document_archive as Row).sha256)
    const extract = buildPoaRecipientExtract({ poa: poaA, recipient: 'grid_owner', originalSha256: archived })
    expect(await verifyCustomerPoaExtract({ companyId: A, customerId: CUSTOMER_A }, 'poa_verification_synthetic-a-12345678', extract)).toEqual({ ok: true })
    const forged = buildPoaRecipientExtract({ poa: poaA, recipient: 'grid_owner', originalSha256: ORIGINAL })
    expect(await verifyCustomerPoaExtract({ companyId: A, customerId: CUSTOMER_A }, 'poa_verification_synthetic-a-12345678', forged)).toEqual({ ok: false, issue: 'original_mismatch' })
    // Company B cannot reach company A's fullmakt by its verification reference.
    await expect(verifyCustomerPoaExtract({ companyId: B, customerId: CUSTOMER_B }, 'poa_verification_synthetic-a-12345678', extract)).rejects.toMatchObject({ code: 'poa_document_not_found' })
  })
})

describe('the manual outbox records which extract each recipient was entitled to', () => {
  it('binds the grid owner and current supplier sends to the archived original', async () => {
    await ensurePoaPdfArchive({ companyId: A, customerId: CUSTOMER_A, powerOfAttorneyId: PA })
    const poa = io.db.tables.powers_of_attorney.find((row) => row.id === PA)!
    const archived = String(((poa.metadata as Row).document_archive as Row).sha256)
    const grid = manualPoaRecipientExtractEvidence(poa, 'real_grid_owner_contact')
    expect(grid).toEqual({ poa_recipient_extract: expect.objectContaining({ recipient: 'grid_owner', original_sha256: archived,
      purposes: [POA_PURPOSE_LABELS.grid_owner_data, POA_PURPOSE_LABELS.metering_data] }) })
    expect(manualPoaRecipientExtractEvidence(poa, 'real_current_supplier_contact')).toEqual({ poa_recipient_extract: expect.objectContaining({
      recipient: 'current_supplier', original_sha256: archived, purposes: [POA_PURPOSE_LABELS.current_supplier_contract] }) })
    expect(manualPoaRecipientExtractEvidence(poa, 'test_mailbox')).toEqual({})
  })

  it('records why no extract could be made without stopping the send', () => {
    const poa = io.db.tables.powers_of_attorney[0]
    expect(manualPoaRecipientExtractEvidence(poa, 'real_grid_owner_contact')).toEqual({ poa_recipient_extract: { recipient: 'grid_owner', issue: 'poa_extract_original_missing' } })
  })
})
