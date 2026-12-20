// Owner decision 2026-12-20: reminders and escalations to the grid owner carry
// exactly what the first send carried: the whole archived fullmakt (the same
// fullmakt and the same archived bytes as the first send, hash-checked), the
// signing evidence in the text and HTML body, and a disclosure record per send.
// AVT-077 (new rule): a first send and every reminder each have exactly one
// attachment, the fullmakt. Two companies; the provider is a stub.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { minimalPdf } from './helpers/minimalPdf'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown }, sends: [] as Array<Record<string, unknown>> }))

vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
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

import { runManualGridOwnerFollowUpWatchdog } from '@/lib/customer-operations/manualGridOwnerFollowUps'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { buildPoaSigningEvidence, poaSigningEvidenceText } from '@/lib/customers/poaSigningEvidence'
import { manualEmailHtmlFromText } from '@/lib/email/manualGridOwnerTemplates'

const A = '11111111-1111-4111-8111-111111111111', B = '99999999-9999-4999-8999-999999999999'
const GO = '44444444-4444-4444-8444-444444444444'
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

type Tenant = { company: string; customer: string; site: string; poaId: string; request: string; firstOutbox: string; ip: string; pdf: Buffer; org: string; ref: string }
const TENANTS: Record<'A' | 'B', Tenant> = {
  A: { company: A, customer: 'cu-a', site: 'site-a', poaId: 'poa-a', request: '22222222-2222-4222-8222-222222222222', firstOutbox: '33333333-3333-4333-8333-333333333333',
    ip: '192.0.2.10', pdf: minimalPdf('fullmakt A'), org: '559999-9984', ref: 'GX-FIR-AAA' },
  B: { company: B, customer: 'cu-b', site: 'site-b', poaId: 'poa-b', request: '77777777-7777-4777-8777-777777777777', firstOutbox: '88888888-8888-4888-8888-888888888888',
    ip: '198.51.100.20', pdf: minimalPdf('fullmakt B'), org: '556677-8899', ref: 'GX-FIR-BBB' },
}
const archivePath = (t: Tenant) => `companies/${t.company}/customers/${t.customer}/powers-of-attorney/${t.poaId}/fullmakt-${sha(t.pdf)}.pdf`

function poa(t: Tenant): Row {
  return {
    id: t.poaId, company_id: t.company, customer_id: t.customer, site_id: t.site, customer_site_id: t.site, status: 'signed',
    accepted_at: '2026-09-01T10:00:00Z', signed_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null,
    signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['facility_information_lookup'] }, scope: 'supplier_switch',
    signer_name: `Signer ${t.customer}`, signer_identity_number: '199001011234', method: 'admin_recorded', source: 'admin', reference: `POA-${t.customer}`,
    evidence_payload: { ip_address: t.ip, ip_address_source: 'signer_reported', verification_reference: `ver-${t.poaId}` }, accepted_ip_hash: sha(t.ip),
    document_path: archivePath(t),
    metadata: { document_archive: { storage_bucket: 'customer-documents', path: archivePath(t), sha256: sha(t.pdf), saved_at: '2026-09-01T10:05:00Z' } },
  }
}

// The first send as the worker leaves it: sent, attachment content purged, hash kept.
function firstSend(t: Tenant): Row {
  return {
    id: t.firstOutbox, company_id: t.company, request_id: t.request, status: 'sent', sent_at: '2026-10-01T10:00:00Z',
    to_email: 'anlaggning@owner.example', idempotency_key: `manual-facility-request:${t.company}`,
    attachments: [{ filename: `fullmakt-${t.ref}.pdf`, kind: 'power_of_attorney_archived_pdf', poa_id: t.poaId, poa_document_path: archivePath(t),
      expected_sha256: sha(t.pdf), sha256: sha(t.pdf), size_bytes: t.pdf.length, content_purged_at: '2026-10-01T10:00:01Z' }],
    recipient_resolution: { resolution_mode: 'real_grid_owner_contact', poa_signing_evidence_disclosure: { recipient: 'grid_owner', poa_id: t.poaId } },
  }
}

function seed(): FakeDb {
  const db = createFakeDb({
    grid_owner_information_requests: [TENANTS.A, TENANTS.B].map((t) => ({
      id: t.request, company_id: t.company, customer_id: t.customer, customer_site_id: t.site, grid_owner_id: GO, poa_id: t.poaId,
      request_type: 'facility_identifier_lookup', status: 'waiting_manual_response', dispatch_status: 'waiting_response', channel: 'manual_email', case_reference: t.ref,
      sent_at: '2026-10-01T10:00:00Z', follow_up_count: 0, next_follow_up_at: null, requires_poa: true,
      recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: 'cc-1',
      metadata: { channel_type: 'facility_information_request', manual_email_outbox_id: t.firstOutbox },
    })),
    powers_of_attorney: [poa(TENANTS.A), poa(TENANTS.B)],
    manual_email_outbox: [firstSend(TENANTS.A), firstSend(TENANTS.B)],
    power_of_attorney_events: [],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example',
      source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    customers: [{ id: 'cu-a', company_id: A, full_name: 'Anna A' }, { id: 'cu-b', company_id: B, full_name: 'Bo B' }],
    customer_sites: [{ id: 'site-a', company_id: A, customer_id: 'cu-a', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' },
      { id: 'site-b', company_id: B, customer_id: 'cu-b', street: 'Vägen 2', postal_code: '41122', city: 'Göteborg' }],
    companies: [{ id: A, legal_name: 'Elbolaget A AB', org_number: TENANTS.A.org }, { id: B, legal_name: 'Elbolaget B AB', org_number: TENANTS.B.org }],
    manual_communication_mailboxes: [{ id: 'mbx-1', company_id: null, mailbox_type: 'facility_information_request', environment: 'production', from_email: 'ops@gridex.example',
      reply_to_email: 'ops@gridex.example', is_active: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    ediel_market_calendar_entries: [], metering_points: [], customer_contracts: [], ediel_mailboxes: [],
  })
  for (const t of [TENANTS.A, TENANTS.B]) db.storageFiles.set(`customer-documents/${archivePath(t)}`, t.pdf)
  return db
}

const requestOf = (db: FakeDb, t: Tenant) => db.tables.grid_owner_information_requests.find((row) => row.id === t.request)!
const poaOf = (db: FakeDb, t: Tenant) => db.tables.powers_of_attorney.find((row) => row.id === t.poaId)!
const followUps = (db: FakeDb, t: Tenant) => db.tables.manual_email_outbox.filter((row) => row.company_id === t.company && (row.recipient_resolution as Row | undefined)?.follow_up_kind)
const REMINDER_DUE = new Date('2026-10-09T10:00:00Z')
const ESCALATION_DUE = new Date('2026-10-16T10:00:00Z')

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.sends = []
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('queueing: each reminder carries the first send\'s whole fullmakt and its signing evidence', () => {
  it('queues exactly one attachment per company: its own archived bytes, with the evidence in the text and HTML body', async () => {
    const db = seed(); port.db = db
    const result = await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(result).toMatchObject({ reminders: 2, needsReview: 0, errors: [] })
    for (const t of [TENANTS.A, TENANTS.B]) {
      const other = t === TENANTS.A ? TENANTS.B : TENANTS.A
      const [reminder] = followUps(db, t)
      const attachments = reminder.attachments as Row[]
      expect(attachments).toHaveLength(1)
      expect(attachments[0]).toMatchObject({ kind: 'power_of_attorney_archived_pdf', poa_id: t.poaId, poa_document_path: archivePath(t),
        expected_sha256: sha(t.pdf), contentType: 'application/pdf', filename: `fullmakt-${t.ref}.pdf` })
      const bytes = Buffer.from(String(attachments[0].content), 'base64')
      expect(bytes.equals(t.pdf)).toBe(true)
      expect(bytes.equals(other.pdf)).toBe(false)
      const evidence = buildPoaSigningEvidence(poaOf(db, t))
      expect(String(reminder.body_text)).toContain(poaSigningEvidenceText(evidence))
      expect(String(reminder.body_text)).toContain(`Undertecknarens registrerade IP-adress: ${t.ip}`)
      expect(String(reminder.body_text)).not.toContain(other.ip)
      expect(String(reminder.subject)).not.toContain(t.ip)
      expect(reminder.body_html).toBe(manualEmailHtmlFromText(String(reminder.body_text)))
      expect((reminder.recipient_resolution as Row).poa_signing_evidence).toEqual(evidence)
      // The attachment is recorded on the fullmakt like the first send's (AVT-083).
      const events = db.tables.power_of_attorney_events.filter((event) => event.power_of_attorney_id === t.poaId)
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ company_id: t.company, event_type: 'attached_to_email' })
      expect(events[0].payload).toMatchObject({ follow_up_kind: 'reminder', email_outbox_id: reminder.id, attachment_sha256: sha(t.pdf),
        signing_evidence_sha256: evidence.evidence_sha256 })
    }
  })

  it('refuses to remind when the fullmakt of the first send has been revoked, and tells staff why', async () => {
    const db = seed()
    poaOf(db, TENANTS.A).revoked_at = '2026-10-05T00:00:00Z'
    poaOf(db, TENANTS.A).status = 'revoked'
    port.db = db
    const result = await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(result).toMatchObject({ reminders: 1, needsReview: 1 })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', last_error_code: 'poa_revoked' })
    expect(String(requestOf(db, TENANTS.A).last_error_message)).toContain('har återkallats')
    expect((requestOf(db, TENANTS.A).metadata as Row).follow_up_blocked_reason).toBe('poa_revoked')
    // Company B is untouched by A's revocation.
    expect(followUps(db, TENANTS.B)).toHaveLength(1)
  })

  it('refuses to remind when the fullmakt has expired since the first send', async () => {
    const db = seed()
    poaOf(db, TENANTS.A).valid_to = '2026-10-05'
    port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', last_error_code: 'poa_expired' })
    expect(String(requestOf(db, TENANTS.A).last_error_message)).toContain('gått ut')
  })

  it('refuses when the case now points at another fullmakt than the one the first send attached', async () => {
    const db = seed()
    const replacement = { ...poa(TENANTS.A), id: 'poa-a2' }
    db.tables.powers_of_attorney.push(replacement)
    requestOf(db, TENANTS.A).poa_id = 'poa-a2'
    port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', last_error_code: 'poa_changed_since_first_send' })
  })

  it('refuses when the first send\'s fullmakt cannot be identified', async () => {
    const db = seed()
    db.tables.manual_email_outbox = db.tables.manual_email_outbox.filter((row) => row.company_id !== A)
    port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', last_error_code: 'first_send_fullmakt_unknown' })
  })

  it('refuses when the archived bytes differ from what the first send attached', async () => {
    const db = seed()
    db.storageFiles.set(`customer-documents/${archivePath(TENANTS.A)}`, minimalPdf('changed after the first send'))
    port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', last_error_code: 'poa_archive_bytes_mismatch' })
  })

  it('never attaches another company\'s archive, even when the archive record points at it', async () => {
    const db = seed()
    const foreign = archivePath(TENANTS.B), poaA = poaOf(db, TENANTS.A)
    poaA.document_path = foreign
    poaA.metadata = { document_archive: { storage_bucket: 'customer-documents', path: foreign, sha256: sha(TENANTS.B.pdf) } }
    port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect(followUps(db, TENANTS.A)).toHaveLength(0)
    expect(requestOf(db, TENANTS.A).status).toBe('needs_review')
    expect(db.tables.manual_email_outbox.some((row) => row.company_id === A
      && JSON.stringify(row.attachments ?? []).includes(TENANTS.B.pdf.toString('base64')))).toBe(false)
    expect(followUps(db, TENANTS.B)).toHaveLength(1)
  })
})

describe('handover: the worker re-checks the reminder like a first send', () => {
  it('sends a reminder and then an escalation, each with exactly the archived fullmakt, and records each disclosure', async () => {
    const db = seed(); port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    expect((await processManualEmailOutbox()).sent).toBe(2)
    await runManualGridOwnerFollowUpWatchdog({ now: ESCALATION_DUE })
    expect((await processManualEmailOutbox()).sent).toBe(2)
    expect(port.sends).toHaveLength(4)
    for (const t of [TENANTS.A, TENANTS.B]) {
      const sends = port.sends.filter((send) => String(send.subject).includes(t.ref))
      expect(sends.map((send) => String(send.subject))).toEqual([expect.stringContaining('Påminnelse'), expect.stringContaining('Eskalering')])
      for (const send of sends) {
        const attachments = send.attachments as Row[]
        expect(attachments).toHaveLength(1)
        expect(Buffer.from(String(attachments[0].content), 'base64').equals(t.pdf)).toBe(true)
        expect(String(send.text)).toContain(`Fullmaktsdokumentets SHA-256 (bifogad fil): ${sha(t.pdf)}`)
        expect(send.html).toBe(manualEmailHtmlFromText(String(send.text)))
      }
      const rows = followUps(db, t)
      expect(rows.map((row) => row.status)).toEqual(['sent', 'sent'])
      for (const row of rows) {
        const resolution = row.recipient_resolution as Row
        expect(resolution.poa_signing_evidence_disclosure).toMatchObject({ recipient: 'grid_owner', poa_id: t.poaId, to_email: 'anlaggning@owner.example',
          document_sha256: sha(t.pdf), raw_ip_disclosed: true, follow_up_kind: resolution.follow_up_kind })
      }
      expect(requestOf(db, t)).toMatchObject({ status: 'waiting_manual_response', follow_up_count: 2 })
    }
  })

  it('stops a queued reminder whose archive changed before handover and puts the case on review', async () => {
    const db = seed(); port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    db.storageFiles.set(`customer-documents/${archivePath(TENANTS.A)}`, minimalPdf('changed before handover'))
    await processManualEmailOutbox()
    expect(port.sends.map((send) => String(send.subject))).toEqual([expect.stringContaining(TENANTS.B.ref)])
    expect(followUps(db, TENANTS.A)[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_archive_bytes_mismatch' })
    expect(requestOf(db, TENANTS.A)).toMatchObject({ status: 'needs_review', dispatch_error_code: 'poa_archive_bytes_mismatch' })
  })

  it('stops a grid-owner reminder queued without the fullmakt (AVT-077: exactly one attachment)', async () => {
    const db = seed(); port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    const row = followUps(db, TENANTS.A)[0]
    row.attachments = []
    await processManualEmailOutbox({ companyId: A })
    expect(port.sends).toHaveLength(0)
    expect(row).toMatchObject({ status: 'failed', last_error_code: 'poa_attachment_count_invalid' })
    expect(requestOf(db, TENANTS.A).status).toBe('needs_review')
  })

  it('stops a reminder whose fullmakt was revoked after queueing', async () => {
    const db = seed(); port.db = db
    await runManualGridOwnerFollowUpWatchdog({ now: REMINDER_DUE })
    poaOf(db, TENANTS.A).revoked_at = '2026-10-09T10:30:00Z'
    await processManualEmailOutbox({ companyId: A })
    expect(port.sends).toHaveLength(0)
    expect(followUps(db, TENANTS.A)[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_not_valid' })
    expect(requestOf(db, TENANTS.A).status).toBe('needs_review')
  })
})
