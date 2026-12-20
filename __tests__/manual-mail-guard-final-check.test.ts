// Contract review 2026-12-17: AVT-075, AVT-076, AVT-077, AVT-078, AVT-079, AVT-081, AVT-082
// The manual e-mail worker re-reads the case, its fullmakt and the exact
// attachment bytes right before the provider call. No real network: the
// provider is a stub that records calls.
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

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const REQ = '22222222-2222-4222-8222-222222222222'
const OUT = '33333333-3333-4333-8333-333333333333'
const GO = '44444444-4444-4444-8444-444444444444'
const PDF_BYTES = minimalPdf('arkiverad fullmakt S')
const PDF = PDF_BYTES.toString('base64')
const SHA = createHash('sha256').update(PDF_BYTES).digest('hex')
const ARCHIVE_PATH = `companies/${CO}/customers/cu-1/powers-of-attorney/poa-1/fullmakt-${SHA}.pdf`

function basePoa(overrides: Row = {}): Row {
  return {
    id: 'poa-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1', customer_site_id: 'site-1', status: 'signed',
    accepted_at: '2026-09-01T10:00:00Z', signed_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null,
    signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['facility_information_lookup'] }, scope: 'supplier_switch',
    signer_name: 'Anna Kund', signer_identity_number: '199001011234', method: 'admin_recorded', source: 'admin',
    document_path: ARCHIVE_PATH, metadata: { document_archive: { path: ARCHIVE_PATH, sha256: SHA } },
    ...overrides,
  }
}

function poaAttachment(poa: Row, overrides: Row = {}): Row {
  return {
    filename: 'fullmakt-GX-FIR-X.pdf', content: PDF, contentType: 'application/pdf', kind: 'power_of_attorney_archived_pdf',
    poa_id: poa.id, poa_document_path: ARCHIVE_PATH, poa_evidence_fingerprint: poaMailEvidenceFingerprint(poa),
    expected_sha256: SHA, size_bytes: PDF_BYTES.length, ...overrides,
  }
}

function seed(input: { poa?: Row; poas?: Row[]; request?: Row; outbox?: Row; attachments?: Row[]; extra?: Record<string, Row[]> } = {}): FakeDb {
  const poa = basePoa(input.poa)
  return prepareGridOwnerFullPoa(createFakeDb({
    manual_email_outbox: [{
      id: OUT, company_id: CO, request_id: REQ, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
      from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: 'S', body_html: '<p>x</p>', body_text: 'x',
      attachments: input.attachments ?? [poaAttachment(poa)],
      status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
      attempts: 0, idempotency_key: 'manual-facility-request:key', provider_idempotency_key: 'manual-facility-request:key',
      updated_at: '2026-10-01T00:00:00.000Z',
      recipient_resolution: {
        resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example',
        sender_binding: { mailbox_id: 'mbx-1', channel_type: 'facility_information_request', from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', environment: 'production', agent_company_id: CO, agent_organization_number: '559999-9984' },
      },
      ...input.outbox,
    }],
    grid_owner_information_requests: [{
      id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', request_type: 'facility_identifier_lookup',
      status: 'manual_email_queued', grid_owner_id: GO, poa_id: 'poa-1', requires_poa: true,
      recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: 'cc-1',
      metadata: { channel_type: 'facility_information_request' }, ...input.request,
    }],
    powers_of_attorney: input.poas ?? [poa],
    grid_owner_contact_channels: [{
      id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example',
      source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z',
    }],
    customer_sites: [
      { id: 'site-1', company_id: CO, customer_id: 'cu-1' },
      { id: 'site-2', company_id: CO, customer_id: 'cu-1' },
    ],
    customers: [{ id: 'cu-1', company_id: CO }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    manual_communication_mailboxes: [{ id: 'mbx-1', company_id: null, mailbox_type: 'facility_information_request', environment: 'production', from_email: 'ops@gridex.example', reply_to_email: 'ops@gridex.example', is_active: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    metering_points: [], customer_contracts: [], ediel_mailboxes: [],
    ...input.extra,
  }))
}

const outbox = (db: FakeDb) => db.tables.manual_email_outbox[0]
const request = (db: FakeDb) => db.tables.grid_owner_information_requests[0]

async function expectStopped(db: FakeDb, code: string, requestStatus = 'needs_review') {
  port.db = db
  const result = await processManualEmailOutbox({ companyId: CO })
  expect(port.sends).toHaveLength(0)
  expect(result.sent).toBe(0)
  expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: code })
  expect(request(db).status).toBe(requestStatus)
  return result
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.sends = []
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('control: a correctly bound first request is handed over with exactly its one verified extract', () => {
  it('sends the archived bytes and records the verified hash and the reserved version', async () => {
    const db = seed(); port.db = db
    const result = await processManualEmailOutbox({ companyId: CO })
    expect(result.sent).toBe(1)
    expect(port.sends).toHaveLength(1)
    const attachments = port.sends[0].attachments as Row[]
    expect(attachments).toEqual([{ filename: 'fullmakt-GX-FIR-X.pdf', content: PDF, contentType: 'application/pdf' }])
    expect(outbox(db).status).toBe('sent')
    expect((outbox(db).attachments as Row[])[0]).toMatchObject({ sha256: SHA, expected_sha256: SHA })
    const sentVersion = (outbox(db).recipient_resolution as Row).sent_version as Row
    expect(sentVersion.reserved_updated_at).toEqual(expect.any(String))
    expect(sentVersion.attempt_fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(request(db).status).toBe('waiting_manual_response')
  })
})

describe('AVT-075 the fullmakt must belong to exactly this case', () => {
  it('stops a case for facility S that carries the fullmakt for S2 of the same customer', async () => {
    const poaS2 = basePoa({ id: 'poa-2', site_id: 'site-2', customer_site_id: 'site-2' })
    const db = seed({ poas: [basePoa(), poaS2], request: { poa_id: 'poa-2' }, attachments: [poaAttachment(poaS2)] })
    await expectStopped(db, 'poa_facility_mismatch')
    expect(request(db).dispatch_error_code).toBe('poa_facility_mismatch')
  })
  it('stops when the two facility fields of the fullmakt contradict each other', async () => {
    const poa = basePoa({ customer_site_id: 'site-2' })
    await expectStopped(seed({ poa, attachments: [poaAttachment(poa)] }), 'poa_facility_fields_contradict')
  })
  it('hands over a customer-wide fullmakt of the same customer for the case facility (owner decision 2026-12-19)', async () => {
    const poa = basePoa({ site_id: null, customer_site_id: null })
    const db = seed({ poa, attachments: [poaAttachment(poa)] })
    port.db = db
    expect((await processManualEmailOutbox({ companyId: CO })).sent).toBe(1)
  })
  it('stops a fullmakt bound only to a metering point without a facility link (not customer-wide)', async () => {
    const poa = basePoa({ site_id: null, customer_site_id: null, metering_point_id: 'mp-1' })
    await expectStopped(seed({ poa, attachments: [poaAttachment(poa)], extra: {
      metering_points: [{ id: 'mp-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1' }] } }), 'poa_facility_unbound')
  })
  it('stops a fullmakt of another customer, even when it lacks a customer value', async () => {
    for (const customer of ['cu-2', null]) {
      port.sends = []
      const poa = basePoa({ customer_id: customer })
      await expectStopped(seed({ poa, attachments: [poaAttachment(poa)] }), 'poa_customer_mismatch')
    }
  })
  it('refuses a case and fullmakt of another company (tenant isolation)', async () => {
    const db = seed({ request: { company_id: OTHER_CO }, poa: { company_id: OTHER_CO } })
    port.db = db
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: 'manual_request_missing' })
    // The foreign tenant's case is never written by this tenant's worker.
    expect(request(db).status).toBe('manual_email_queued')
  })
  it('refuses a same-tenant case whose fullmakt row belongs to another company', async () => {
    const db = seed({ poa: { company_id: OTHER_CO } })
    await expectStopped(db, 'poa_not_valid')
  })
  it('stops when the facility no longer belongs to the customer', async () => {
    const db = seed()
    db.tables.customer_sites[0].customer_id = 'cu-2'
    await expectStopped(db, 'poa_facility_mismatch')
  })
  it('stops when the fullmakt metering point belongs to another facility', async () => {
    const poa = basePoa({ metering_point_id: 'mp-2' })
    const db = seed({ poa, attachments: [poaAttachment(poa)], extra: { metering_points: [{ id: 'mp-2', company_id: CO, customer_id: 'cu-1', site_id: 'site-2' }] } })
    await expectStopped(db, 'poa_metering_point_mismatch')
  })
  it('sends when the fullmakt metering point and contract belong to the case facility', async () => {
    const poa = basePoa({ metering_point_id: 'mp-1', customer_contract_id: 'ct-1', contract_id: 'ct-1' })
    const db = seed({ poa, attachments: [poaAttachment(poa)], extra: {
      metering_points: [{ id: 'mp-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1' }],
      customer_contracts: [{ id: 'ct-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1', customer_site_id: 'site-1', metering_point_id: 'mp-1' }],
    } })
    port.db = db
    expect((await processManualEmailOutbox({ companyId: CO })).sent).toBe(1)
  })
  it('stops when the fullmakt contract link points to another facility or two contracts', async () => {
    const wrong = basePoa({ customer_contract_id: 'ct-2' })
    await expectStopped(seed({ poa: wrong, attachments: [poaAttachment(wrong)], extra: {
      customer_contracts: [{ id: 'ct-2', company_id: CO, customer_id: 'cu-1', site_id: 'site-2' }] } }), 'poa_contract_link_mismatch')
    port.sends = []
    const two = basePoa({ customer_contract_id: 'ct-1', contract_id: 'ct-2' })
    await expectStopped(seed({ poa: two, attachments: [poaAttachment(two)] }), 'poa_contract_link_contradicts')
  })
})

describe('AVT-076 positive case state per letter type before handover', () => {
  it.each(['cancelled', 'completed', 'manual_response_received', 'needs_review', 'waiting_manual_response', 'draft'])(
    'does not hand over a first request whose case is %s', async (status) => {
      const db = seed({ request: { status } })
      port.db = db
      await processManualEmailOutbox({ companyId: CO })
      expect(port.sends).toHaveLength(0)
      expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: 'manual_request_not_queued_for_send' })
      // A case already past the queue keeps its own state.
      if (status !== 'waiting_manual_response') expect(request(db).status).toBe(status)
    })
  it('does not hand over a row whose case is missing or has no case link', async () => {
    const missing = seed()
    missing.tables.grid_owner_information_requests = []
    port.db = missing
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(outbox(missing)).toMatchObject({ status: 'failed', last_error_code: 'manual_request_missing' })
    port.db = seed({ outbox: { request_id: null } })
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(outbox(port.db as FakeDb)).toMatchObject({ status: 'failed', last_error_code: 'manual_request_missing' })
  })
  it('does not hand over a case without a fullmakt even when requires_poa is false', async () => {
    await expectStopped(seed({ request: { poa_id: null, requires_poa: false } }), 'poa_missing')
  })
})

describe('AVT-077 a first request and every reminder to the grid owner each carry exactly one attachment: the fullmakt', () => {
  it('stops a first request with zero attachments', async () => {
    await expectStopped(seed({ attachments: [] }), 'poa_attachment_count_invalid')
  })
  it('stops a first request with two files, including an extra non-fullmakt file', async () => {
    const poa = basePoa()
    await expectStopped(seed({ attachments: [poaAttachment(poa), { filename: 'kundlista.csv', content: Buffer.from('a;b').toString('base64'), contentType: 'text/csv' }] }), 'poa_attachment_count_invalid')
  })
  it('stops a single file that is not the authorised extract of the case fullmakt', async () => {
    const poa = basePoa()
    for (const overrides of [{ kind: 'power_of_attorney_generated_pdf' }, { poa_id: 'poa-other' }, { contentType: 'text/plain' }, { poa_evidence_fingerprint: undefined }]) {
      port.sends = []
      await expectStopped(seed({ attachments: [poaAttachment(poa, overrides)] }), 'poa_attachment_mismatch')
    }
  })
  it('stops a grid-owner reminder without the fullmakt and sends one with exactly the archived fullmakt (owner decision 2026-12-20)', async () => {
    const reminder = { recipient_resolution: { resolution_mode: 'real_grid_owner_contact', follow_up_kind: 'reminder',
      sender_binding: { mailbox_id: 'mbx-1', channel_type: 'facility_information_request', from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', environment: 'production', agent_company_id: CO, agent_organization_number: '559999-9984' } } }
    await expectStopped(seed({ outbox: reminder, request: { status: 'waiting_manual_response' }, attachments: [] }), 'poa_attachment_count_invalid', 'needs_review')
    port.sends = []
    const poa = basePoa()
    await expectStopped(seed({ outbox: reminder, request: { status: 'waiting_manual_response' },
      attachments: [poaAttachment(poa), { filename: 'kundlista.csv', content: Buffer.from('a;b').toString('base64'), contentType: 'text/csv' }] }), 'poa_attachment_count_invalid', 'needs_review')
    port.sends = []
    const db = seed({ outbox: reminder, request: { status: 'waiting_manual_response', sent_at: '2026-10-01T00:00:00Z' } })
    port.db = db
    expect((await processManualEmailOutbox({ companyId: CO })).sent).toBe(1)
    const attachments = port.sends[0].attachments as Row[]
    expect(attachments).toHaveLength(1)
    expect(Buffer.from(String(attachments[0].content), 'base64').equals(PDF_BYTES)).toBe(true)
  })
})

describe('AVT-078 attachment bytes are bound to the archive file hash', () => {
  it('stops tampered bytes and logs expected/actual hashes without content', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const poa = basePoa()
    const tampered = Buffer.from('%PDF-1.4 annan fullmakt').toString('base64')
    const db = seed({ attachments: [poaAttachment(poa, { content: tampered })] })
    await expectStopped(db, 'poa_attachment_hash_mismatch')
    const failure = (outbox(db).recipient_resolution as Row).final_check_failure as Row
    expect(failure).toMatchObject({ code: 'poa_attachment_hash_mismatch', detail: { expected_sha256: SHA, archive_sha256: SHA } })
    expect((failure.detail as Row).actual_sha256).toBe(createHash('sha256').update(Buffer.from(tampered, 'base64')).digest('hex'))
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain(SHA)
    expect(logged).not.toContain(tampered)
    expect(JSON.stringify(outbox(db))).not.toContain(tampered)
  })
  it('stops when the archive of the fullmakt changed after queueing', async () => {
    const poa = basePoa({ metadata: { document_archive: { path: ARCHIVE_PATH, sha256: 'f'.repeat(64) } } })
    await expectStopped(seed({ poa, attachments: [poaAttachment(poa)] }), 'poa_attachment_hash_mismatch')
  })
  it('stops a row queued without a locked hash or with another archive path', async () => {
    const poa = basePoa()
    await expectStopped(seed({ attachments: [poaAttachment(poa, { expected_sha256: undefined })] }), 'poa_attachment_hash_mismatch')
    port.sends = []
    await expectStopped(seed({ attachments: [poaAttachment(poa, { poa_document_path: 'companies/x/old.pdf' })] }), 'poa_attachment_hash_mismatch')
  })
})

describe('AVT-079 the signed purpose is checked again at send time', () => {
  it('stops a fullmakt whose signed list only covers the supplier contract, despite the default scope text', async () => {
    const poa = basePoa({ signed_scope_snapshot: ['current_supplier_contract'], scope_summary: { scopes: ['current_supplier_contract'] }, scope: 'supplier_switch' })
    await expectStopped(seed({ poa, attachments: [poaAttachment(poa)] }), 'poa_purpose_not_covered')
  })
  it('routes contradictory purpose fields to manual review', async () => {
    const poa = basePoa({ scope_summary: { scopes: ['current_supplier_contract'] } })
    await expectStopped(seed({ poa, attachments: [poaAttachment(poa)] }), 'poa_purpose_requires_review')
  })
})

describe('AVT-082 the reserved row, not the scanned candidate, is what gets sent', () => {
  it('sends the content of the reserved version when the row changed between scan and reservation', async () => {
    const db = seed(); port.db = db
    const originalFrom = db.client.from
    let swapped = false
    db.client.from = (table: string) => {
      const query = originalFrom(table) as Record<string, (...args: unknown[]) => unknown>
      if (table === 'manual_email_outbox' && !swapped) {
        const update = query.update
        query.update = (payload: unknown) => {
          if (!swapped && (payload as Row).status === 'sending') {
            swapped = true
            outbox(db).subject = 'Ändrad ämnesrad före reservation'
          }
          return update(payload)
        }
      }
      return query
    }
    expect((await processManualEmailOutbox({ companyId: CO })).sent).toBe(1)
    expect(port.sends[0].subject).toBe('Ändrad ämnesrad före reservation')
  })
})

describe('AVT-081 sender profile, addresses, agent and environment are bound to the attempt', () => {
  const binding = (db: FakeDb) => (outbox(db).recipient_resolution as Row).sender_binding as Row
  it('stops a row queued without a sender binding', async () => {
    const db = seed()
    delete (outbox(db).recipient_resolution as Row).sender_binding
    await expectStopped(db, 'sender_binding_missing')
  })
  it('stops a row queued in another environment', async () => {
    const db = seed()
    binding(db).environment = 'test'
    await expectStopped(db, 'sender_environment_changed')
  })
  it('stops when the verified mailbox was deactivated or replaced after queueing', async () => {
    const db = seed()
    db.tables.manual_communication_mailboxes[0].is_active = false
    await expectStopped(db, 'sender_profile_changed')
    port.sends = []
    const replaced = seed()
    replaced.tables.manual_communication_mailboxes[0].id = 'mbx-2'
    await expectStopped(replaced, 'sender_profile_changed')
  })
  it('stops when from or reply-to on the row differ from the bound identity', async () => {
    const db = seed({ outbox: { reply_to: 'annan@gridex.example' } })
    await expectStopped(db, 'sender_binding_mismatch')
  })
  it('stops when the acting company or its organisation number changed', async () => {
    const db = seed()
    db.tables.companies[0].org_number = '556000-0000'
    await expectStopped(db, 'sender_agent_changed')
    port.sends = []
    const other = seed()
    binding(other).agent_company_id = OTHER_CO
    await expectStopped(other, 'sender_agent_mismatch')
  })
})
