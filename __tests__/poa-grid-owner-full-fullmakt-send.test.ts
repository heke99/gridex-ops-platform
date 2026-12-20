// Owner decision 2026-12-20: the grid owner always gets the whole fullmakt with
// its signing evidence. Send side: right before handover the worker reads the
// archived original back and requires the attachment to be byte-identical and
// to match the stored checksum, and rebuilds the signing evidence from the
// stored records and requires it unchanged in the body. Each send records that
// the raw IP was disclosed and to whom. Two companies; the provider is a stub.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { minimalPdf } from './helpers/minimalPdf'
import { prepareGridOwnerFullPoa } from './helpers/gridOwnerFullPoa'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown }, sends: [] as Array<Record<string, unknown>> }))

vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'ok', company_status: 'active' }),
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    sendEmail: async (input: Record<string, unknown>) => {
      port.sends.push(input)
      return { providerMessageId: `msg-${port.sends.length}`, status: 'sent' as const }
    },
  }),
}))

import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { appendPoaSigningEvidence, buildPoaSigningEvidence } from '@/lib/customers/poaSigningEvidence'
import { manualEmailHtmlFromText } from '@/lib/email/manualGridOwnerTemplates'

const A = '11111111-1111-4111-8111-111111111111', B = '99999999-9999-4999-8999-999999999999'
const GO = '44444444-4444-4444-8444-444444444444'
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

type Tenant = { company: string; customer: string; poaId: string; request: string; outbox: string; ip: string; pdf: Buffer; org: string }
const TENANTS: Record<'A' | 'B', Tenant> = {
  A: { company: A, customer: 'cu-a', poaId: 'poa-a', request: '22222222-2222-4222-8222-222222222222', outbox: '33333333-3333-4333-8333-333333333333', ip: '192.0.2.10', pdf: minimalPdf('fullmakt A'), org: '559999-9984' },
  B: { company: B, customer: 'cu-b', poaId: 'poa-b', request: '77777777-7777-4777-8777-777777777777', outbox: '88888888-8888-4888-8888-888888888888', ip: '198.51.100.20', pdf: minimalPdf('fullmakt B'), org: '556677-8899' },
}
const archivePath = (t: Tenant) => `companies/${t.company}/customers/${t.customer}/powers-of-attorney/${t.poaId}/fullmakt-${sha(t.pdf)}.pdf`

function poa(t: Tenant): Row {
  return {
    id: t.poaId, company_id: t.company, customer_id: t.customer, site_id: 'site-1', customer_site_id: 'site-1', status: 'signed',
    accepted_at: '2026-09-01T10:00:00Z', signed_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null,
    signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['facility_information_lookup'] }, scope: 'supplier_switch',
    signer_name: `Signer ${t.customer}`, signer_identity_number: '199001011234', method: 'admin_recorded', source: 'admin',
    evidence_payload: { ip_address: t.ip, ip_address_source: 'signer_reported', verification_reference: `ver-${t.poaId}` }, accepted_ip_hash: sha(t.ip),
    document_path: archivePath(t), metadata: { document_archive: { path: archivePath(t), sha256: sha(t.pdf), saved_at: '2026-09-01T10:05:00Z' } },
  }
}

function rows(t: Tenant) {
  const p = poa(t)
  return {
    outbox: {
      id: t.outbox, company_id: t.company, request_id: t.request, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
      from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: `[GX-FIR-${t.customer}] Fullmakt – Nätuppgifter`, body_html: '<p>x</p>', body_text: 'Hej,',
      attachments: [{ filename: `fullmakt-${t.customer}.pdf`, content: t.pdf.toString('base64'), contentType: 'application/pdf', kind: 'power_of_attorney_archived_pdf',
        poa_id: t.poaId, poa_document_path: archivePath(t), poa_evidence_fingerprint: poaMailEvidenceFingerprint(p), expected_sha256: sha(t.pdf), size_bytes: t.pdf.length }],
      status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
      attempts: 0, idempotency_key: `manual-facility-request:${t.company}`, provider_idempotency_key: `manual-facility-request:${t.company}`, updated_at: '2026-10-01T00:00:00.000Z',
      recipient_resolution: {
        resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example',
        sender_binding: { mailbox_id: 'mbx-1', channel_type: 'facility_information_request', from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', environment: 'production', agent_company_id: t.company, agent_organization_number: t.org },
      },
    },
    request: {
      id: t.request, company_id: t.company, customer_id: t.customer, customer_site_id: 'site-1', request_type: 'facility_identifier_lookup',
      status: 'manual_email_queued', grid_owner_id: GO, poa_id: t.poaId, requires_poa: true,
      recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: 'cc-1', metadata: { channel_type: 'facility_information_request' },
    },
    poa: p,
  }
}

function seed(): FakeDb {
  const a = rows(TENANTS.A), b = rows(TENANTS.B)
  return prepareGridOwnerFullPoa(createFakeDb({
    manual_email_outbox: [a.outbox, b.outbox],
    grid_owner_information_requests: [a.request, b.request],
    powers_of_attorney: [a.poa, b.poa],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example',
      source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    customer_sites: [{ id: 'site-1', company_id: A, customer_id: 'cu-a' }, { id: 'site-1', company_id: B, customer_id: 'cu-b' }],
    customers: [{ id: 'cu-a', company_id: A }, { id: 'cu-b', company_id: B }],
    companies: [{ id: A, legal_name: 'Elbolaget A AB', org_number: TENANTS.A.org }, { id: B, legal_name: 'Elbolaget B AB', org_number: TENANTS.B.org }],
    manual_communication_mailboxes: [{ id: 'mbx-1', company_id: null, mailbox_type: 'facility_information_request', environment: 'production', from_email: 'ops@gridex.example', reply_to_email: 'ops@gridex.example', is_active: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    metering_points: [], customer_contracts: [], ediel_mailboxes: [],
  }))
}

const outboxOf = (db: FakeDb, t: Tenant) => db.tables.manual_email_outbox.find((row) => row.id === t.outbox)!
const requestOf = (db: FakeDb, t: Tenant) => db.tables.grid_owner_information_requests.find((row) => row.id === t.request)!
const poaOf = (db: FakeDb, t: Tenant) => db.tables.powers_of_attorney.find((row) => row.id === t.poaId)!

async function expectRefused(db: FakeDb, t: Tenant, code: string) {
  port.db = db
  await processManualEmailOutbox({ companyId: t.company })
  expect(port.sends).toHaveLength(0)
  expect(outboxOf(db, t)).toMatchObject({ status: 'failed', last_error_code: code })
  // Staff see the reason on the case.
  expect(requestOf(db, t)).toMatchObject({ status: 'needs_review', dispatch_error_code: code })
  expect(String(requestOf(db, t).dispatch_error_message)).not.toHaveLength(0)
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.sends = []
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('handover: each company sends its own whole archived fullmakt with its signing evidence', () => {
  it('sends exactly the archived bytes of each company and the evidence in the body', async () => {
    const db = seed(); port.db = db
    const result = await processManualEmailOutbox()
    expect(result.sent).toBe(2)
    for (const t of [TENANTS.A, TENANTS.B]) {
      const other = t === TENANTS.A ? TENANTS.B : TENANTS.A
      const send = port.sends.find((entry) => String(entry.subject).includes(t.customer))!
      const attachments = send.attachments as Row[]
      expect(attachments).toHaveLength(1)
      const bytes = Buffer.from(String(attachments[0].content), 'base64')
      expect(bytes.equals(db.storageFiles.get(`customer-documents/${archivePath(t)}`)!)).toBe(true)
      expect(sha(bytes)).toBe(sha(t.pdf))
      expect(bytes.equals(other.pdf)).toBe(false)
      expect(String(send.text)).toContain(`Undertecknarens registrerade IP-adress: ${t.ip}`)
      expect(String(send.text)).not.toContain(other.ip)
      expect(String(send.text)).toContain(`Fullmaktsdokumentets SHA-256 (bifogad fil): ${sha(t.pdf)}`)
      expect(String(send.subject)).not.toContain(t.ip)
      expect(send.html).toBe(manualEmailHtmlFromText(String(send.text)))
      expect(outboxOf(db, t).status).toBe('sent')
    }
  })

  it('records with each send that the raw IP was disclosed, to which recipient, and keeps the extract as evidence only', async () => {
    const db = seed(); port.db = db
    await processManualEmailOutbox({ companyId: A })
    const resolution = outboxOf(db, TENANTS.A).recipient_resolution as Row
    expect(resolution.poa_signing_evidence_disclosure).toMatchObject({
      recipient: 'grid_owner', to_email: 'anlaggning@owner.example', grid_owner_id: GO, poa_id: 'poa-a',
      document_sha256: sha(TENANTS.A.pdf), raw_ip_disclosed: true, masked_identity_disclosed: true,
      evidence_sha256: buildPoaSigningEvidence(poaOf(db, TENANTS.A)).evidence_sha256,
    })
    // AVT-070/074: the extract is recorded as evidence; it is never attached in place of the fullmakt.
    expect(resolution.poa_recipient_extract).toMatchObject({ recipient: 'grid_owner' })
    expect(JSON.stringify(resolution.poa_recipient_extract)).not.toContain(TENANTS.A.ip)
    expect((port.sends[0].attachments as Row[]).map((entry) => entry.contentType)).toEqual(['application/pdf'])
    expect(outboxOf(db, TENANTS.B).status).toBe('queued')
  })
})

describe('refusals before handover', () => {
  it('refuses when the stored archive object differs from the attachment (checksum mismatch)', async () => {
    const db = seed()
    db.storageFiles.set(`customer-documents/${archivePath(TENANTS.A)}`, minimalPdf('changed after archiving'))
    await expectRefused(db, TENANTS.A, 'poa_archive_bytes_mismatch')
  })

  it('refuses when the archive object is missing', async () => {
    const db = seed()
    db.storageFiles.delete(`customer-documents/${archivePath(TENANTS.A)}`)
    await expectRefused(db, TENANTS.A, 'poa_archive_bytes_mismatch')
  })

  it('never attaches the other company\'s archive, even when the archive record points at it', async () => {
    const db = seed()
    // Company A's record and attachment rewritten to company B's archived file.
    const foreign = archivePath(TENANTS.B), poaA = poaOf(db, TENANTS.A)
    poaA.document_path = foreign
    poaA.metadata = { document_archive: { storage_bucket: 'customer-documents', path: foreign, sha256: sha(TENANTS.B.pdf) } }
    const row = outboxOf(db, TENANTS.A)
    row.attachments = [{ ...(row.attachments as Row[])[0], content: TENANTS.B.pdf.toString('base64'), poa_document_path: foreign, expected_sha256: sha(TENANTS.B.pdf), size_bytes: TENANTS.B.pdf.length }]
    port.db = db
    await processManualEmailOutbox({ companyId: A })
    expect(port.sends).toHaveLength(0)
    expect(outboxOf(db, TENANTS.A).status).toBe('failed')
    expect(outboxOf(db, TENANTS.B).status).toBe('queued')
  })

  it('refuses an attachment of another company\'s fullmakt', async () => {
    const db = seed()
    const row = outboxOf(db, TENANTS.A)
    row.attachments = [{ ...(row.attachments as Row[])[0], poa_id: 'poa-b' }]
    await expectRefused(db, TENANTS.A, 'poa_attachment_mismatch')
  })

  it('refuses when the stored signing evidence changed after queueing', async () => {
    const db = seed()
    poaOf(db, TENANTS.A).accepted_ip_hash = sha('203.0.113.99')
    await expectRefused(db, TENANTS.A, 'poa_signing_evidence_mismatch')
  })

  it('refuses when the body no longer carries the evidence', async () => {
    const db = seed()
    const row = outboxOf(db, TENANTS.A)
    row.body_text = 'Hej,'
    row.body_html = manualEmailHtmlFromText('Hej,')
    await expectRefused(db, TENANTS.A, 'poa_signing_evidence_mismatch')
  })

  it('refuses when the HTML part differs from the text part', async () => {
    const db = seed()
    outboxOf(db, TENANTS.A).body_html = '<p>annan text</p>'
    await expectRefused(db, TENANTS.A, 'poa_signing_evidence_mismatch')
  })

  it('refuses a row queued before the owner decision, without evidence', async () => {
    const db = seed()
    const row = outboxOf(db, TENANTS.A)
    const resolution = { ...(row.recipient_resolution as Row) }
    delete resolution.poa_signing_evidence
    row.recipient_resolution = resolution
    await expectRefused(db, TENANTS.A, 'poa_signing_evidence_missing')
  })

  it('refuses evidence that names another file than the one attached', async () => {
    const db = seed()
    const row = outboxOf(db, TENANTS.A)
    const evidence = { ...buildPoaSigningEvidence(poaOf(db, TENANTS.B)) }
    row.recipient_resolution = { ...(row.recipient_resolution as Row), poa_signing_evidence: evidence }
    row.body_text = appendPoaSigningEvidence('Hej,', evidence)
    row.body_html = manualEmailHtmlFromText(String(row.body_text))
    await expectRefused(db, TENANTS.A, 'poa_signing_evidence_mismatch')
  })
})
