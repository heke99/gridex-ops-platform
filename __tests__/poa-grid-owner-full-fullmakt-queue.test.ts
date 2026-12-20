// Owner decision 2026-12-20: the grid owner always gets the whole fullmakt with
// its signing evidence. Queue side: the attachment is the archived original,
// byte for byte, and the mail body carries the signing evidence read from the
// stored records. Two companies over the shared fake database and storage.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown } }))

vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', async (orig) => ({
  ...(await orig<object>()),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', fromEmail: 'ops@gridex.example', replyToEmail: null }),
}))

import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { buildPoaSigningEvidence, poaSigningEvidenceIntact, poaSigningEvidenceText, stockholmTimestamp } from '@/lib/customers/poaSigningEvidence'
import { POA_PURPOSE_LABELS, poaPurposeLabels } from '@/lib/customers/poaPurposes'
import { manualEmailHtmlFromText } from '@/lib/email/manualGridOwnerTemplates'

const A = '11111111-1111-4111-8111-111111111111', B = '99999999-9999-4999-8999-999999999999'
const GO = '44444444-4444-4444-8444-444444444444'
const POA_A = '55555555-5555-4555-8555-555555555555', POA_B = '66666666-6666-4666-8666-666666666666'
const IP_A = '192.0.2.10', IP_B = '198.51.100.20'
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

function poa(id: string, company: string, customer: string, ip: string, extra: Row = {}): Row {
  return {
    id, company_id: company, customer_id: customer, site_id: 'site-1', status: 'signed', scope: 'facility_information_lookup',
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], scope_summary: {},
    accepted_at: '2026-09-01T10:00:00Z', signer_name: `Signer ${company.slice(0, 1)}`, signer_identity_number: '199001011234',
    method: 'email_link', source: 'admin', reference: `POA-${company.slice(0, 4)}`,
    fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text', version: 'v1' } },
    evidence_payload: { ip_address: ip, ip_address_source: 'signer_reported' }, accepted_ip: ip, accepted_ip_hash: sha(ip),
    valid_from: '2026-09-01', valid_to: '2027-08-31', revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...extra,
  }
}

function seed(): FakeDb {
  return createFakeDb({
    customer_sites: [
      { id: 'site-1', company_id: A, customer_id: 'cu-a', grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' },
      { id: 'site-1', company_id: B, customer_id: 'cu-b', grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Vägen 2', postal_code: '22233', city: 'Lund' },
    ],
    customers: [
      { id: 'cu-a', company_id: A, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' },
      { id: 'cu-b', company_id: B, customer_number: 'K2', full_name: 'Bo Kund', personal_number: '198502023456' },
    ],
    companies: [{ id: A, legal_name: 'Elbolaget A AB', org_number: '559999-9984' }, { id: B, legal_name: 'Elbolaget B AB', org_number: '556677-8899' }],
    powers_of_attorney: [poa(POA_A, A, 'cu-a', IP_A), poa(POA_B, B, 'cu-b', IP_B, { signer_identity_number: '198502023456' })],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: [], manual_email_outbox: [], power_of_attorney_events: [], ediel_mailboxes: [],
  })
}

const run = (companyId: string, customerId: string) => requestMissingFacilityInformation({ companyId, customerId, siteId: 'site-1', actorUserId: null })
const outboxFor = (db: FakeDb, companyId: string) => db.tables.manual_email_outbox.find((row) => row.company_id === companyId)!
const poaOf = (db: FakeDb, id: string) => db.tables.powers_of_attorney.find((row) => row.id === id)!

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('queue: the whole archived fullmakt and its signing evidence go to the grid owner', () => {
  it('attaches each company its own archived original, byte for byte, and never the other company\'s', async () => {
    const db = seed(); port.db = db
    expect((await run(A, 'cu-a')).status).toBe('manual_email_queued')
    expect((await run(B, 'cu-b')).status).toBe('manual_email_queued')
    for (const [company, poaId, other] of [[A, POA_A, POA_B], [B, POA_B, POA_A]] as const) {
      const row = outboxFor(db, company), stored = poaOf(db, poaId), otherPoa = poaOf(db, other)
      const attachments = row.attachments as Row[]
      expect(attachments).toHaveLength(1)
      const bytes = Buffer.from(String(attachments[0].content), 'base64')
      const archived = db.storageFiles.get(`customer-documents/${String(stored.document_path)}`)!
      expect(bytes.equals(archived)).toBe(true)
      expect(attachments[0]).toMatchObject({ poa_id: poaId, poa_document_path: stored.document_path, expected_sha256: sha(archived) })
      expect(String(stored.document_path).startsWith(`companies/${company}/`)).toBe(true)
      expect(bytes.equals(db.storageFiles.get(`customer-documents/${String(otherPoa.document_path)}`)!)).toBe(false)
      expect(attachments[0].poa_document_path).not.toBe(otherPoa.document_path)
    }
  })

  it('puts the signing evidence from the stored records in the text and HTML body and records it on the send', async () => {
    const db = seed(); port.db = db
    await run(A, 'cu-a')
    const row = outboxFor(db, A), stored = poaOf(db, POA_A)
    const evidence = buildPoaSigningEvidence(stored)
    const text = String(row.body_text)
    expect(text).toContain(poaSigningEvidenceText(evidence))
    expect(row.body_html).toBe(manualEmailHtmlFromText(text))
    expect((row.recipient_resolution as Row).poa_signing_evidence).toEqual(evidence)
    expect(evidence.document_sha256).toBe((stored.metadata as Row & { document_archive: Row }).document_archive.sha256)
    // The raw IP as stored, the masked personal number, never the full number; nothing of it in the subject.
    expect(text).toContain(`Undertecknarens registrerade IP-adress: ${IP_A}`)
    expect(text).toContain('19900101-****')
    // The request names the customer as before; the evidence block shows the signer's number masked only.
    expect(poaSigningEvidenceText(evidence)).not.toContain('199001011234')
    expect(text).not.toContain(IP_B)
    expect(String(row.subject)).not.toContain(IP_A)
    const event = db.tables.power_of_attorney_events.find((entry) => entry.power_of_attorney_id === POA_A && entry.event_type === 'attached_to_email')!
    expect(event.payload).toMatchObject({ signing_evidence_sha256: evidence.evidence_sha256, attachment_sha256: evidence.document_sha256 })
  })
})

describe('the signing-evidence document', () => {
  const archived = (extra: Row = {}): Row => {
    const path = `companies/${A}/customers/cu-a/powers-of-attorney/${POA_A}/fullmakt-${'a'.repeat(64)}.pdf`
    return poa(POA_A, A, 'cu-a', IP_A, { document_path: path, evidence_payload: { ip_address: IP_A, ip_address_source: 'signer_reported', verification_reference: 'poa_verification_a' },
      metadata: { document_archive: { storage_bucket: 'customer-documents', path, sha256: 'a'.repeat(64), saved_at: '2026-09-01T10:05:00Z',
        versions: [{ version: 1, path: 'older.pdf', sha256: 'b'.repeat(64) }, { version: 2, path, sha256: 'a'.repeat(64) }] } }, ...extra })
  }

  it('states every stored value without recalculating it', () => {
    const evidence = buildPoaSigningEvidence(archived())
    expect(evidence).toMatchObject({
      power_of_attorney_reference: `POA-${A.slice(0, 4)}`, verification_reference: 'poa_verification_a',
      signed_at: '2026-09-01T10:00:00Z', signed_at_stockholm: '2026-09-01 12:00:00 CEST', signing_method: 'email_link',
      signer_name: 'Signer 1', signer_identity_masked: '19900101-****',
      ip_evidence: { address: IP_A, source: 'signer_reported', sha256: sha(IP_A) },
      document_sha256: 'a'.repeat(64), archive_reference: `fullmakt-${'a'.repeat(64)}.pdf`, archive_version: 2,
      archive_saved_at_stockholm: '2026-09-01 12:05:00 CEST', original_upload: false,
      valid_from: '2026-09-01', valid_to: '2027-08-31',
    })
    // The purposes are the shared labels of the signed scopes (poaPurposes), all of them: the grid owner gets the whole fullmakt.
    expect(evidence.purposes).toEqual(poaPurposeLabels(['supplier_switch', 'facility_information_lookup']))
    expect(evidence.purposes).toEqual(expect.arrayContaining([POA_PURPOSE_LABELS.supplier_switch, POA_PURPOSE_LABELS.grid_owner_data]))
    expect(JSON.stringify(evidence)).not.toContain('199001011234')
    expect(poaSigningEvidenceIntact(evidence)).toBe(true)
    expect(poaSigningEvidenceIntact({ ...evidence, signer_name: 'Someone else' })).toBe(false)
    const text = poaSigningEvidenceText(evidence)
    for (const line of ['Signerad (svensk tid): 2026-09-01 12:00:00 CEST', 'Signeringsmetod: Signeringslänk via e-post (email_link)',
      'Undertecknare: Signer 1', 'Undertecknarens personnummer (maskerat): 19900101-****', `Undertecknarens registrerade IP-adress: ${IP_A}`,
      `IP-adressens lagrade SHA-256: ${sha(IP_A)}`, `Fullmaktsdokumentets SHA-256 (bifogad fil): ${'a'.repeat(64)}`,
      `- ${POA_PURPOSE_LABELS.supplier_switch}`, `- ${POA_PURPOSE_LABELS.grid_owner_data}`]) {
      expect(text).toContain(line)
    }
  })

  it('uses the stored hash and reports a missing one rather than computing it', () => {
    const evidence = buildPoaSigningEvidence(archived({ accepted_ip_hash: null }))
    expect(evidence.ip_evidence.sha256).toBeNull()
    expect(poaSigningEvidenceText(evidence)).not.toContain(sha(IP_A))
  })

  it('shows an IP address only when the archive stores it as reported by the signer', () => {
    const evidence = buildPoaSigningEvidence(archived({ evidence_payload: { ip_address: '203.0.113.5', ip_address_source: 'api_server' } }))
    expect(evidence.ip_evidence.address).toBeNull()
    expect(poaSigningEvidenceText(evidence)).toContain('Undertecknarens registrerade IP-adress: saknas i arkivet')
  })

  it('marks an uploaded original and names the archive record\'s checksum', () => {
    const base = archived()
    const archive = (base.metadata as Row & { document_archive: Row }).document_archive
    const evidence = buildPoaSigningEvidence({ ...base, metadata: { document_archive: { ...archive, original_upload: true, source_path: 'cu-a/upload.pdf' } } })
    expect(evidence.original_upload).toBe(true)
    expect(evidence.document_sha256).toBe('a'.repeat(64))
    expect(poaSigningEvidenceText(evidence)).toContain('uppladdat dokument')
  })

  it.each([
    ['no archive record', { metadata: {} }],
    ['an archive record for another file', { document_path: `companies/${A}/customers/cu-a/powers-of-attorney/${POA_A}/other.pdf` }],
    ['a malformed checksum', { metadata: { document_archive: { path: 'x', sha256: 'nope' } }, document_path: 'x' }],
  ])('is refused for %s', (_name, change) => {
    expect(() => buildPoaSigningEvidence(archived(change))).toThrow('poa_signing_evidence_archive_missing')
  })

  it('formats winter time as CET', () => {
    expect(stockholmTimestamp('2026-12-20T08:30:00Z')).toBe('2026-12-20 09:30:00 CET')
    expect(stockholmTimestamp('not a time')).toBeNull()
  })
})
