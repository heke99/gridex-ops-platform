// poa-mail-review: #2, #3, #10, #12, #14
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const port = vi.hoisted(() => ({ paused: false, db: null as unknown as { client: unknown }, send: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return port.db.client },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => port.paused
  ? { allowed: false, reason_code: 'platform_outbound_paused' }
  : { allowed: true } }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: port.send }) }))
vi.mock('@/lib/gdpr/restriction', async original => ({
  ...await original<object>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', async (orig) => ({
  ...(await orig<object>()),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', fromEmail: 'ops@gridex.example', replyToEmail: null }),
}))

import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { requestMissingFacilityInformation as requestFromAutomation } from '@/lib/customer-operations/requestMissingFacilityInformation'
import { ensureFacilityLookupAutomation } from '@/lib/customer-operations/facilityLookupAutomation'
import { processManualEmailOutbox, requeueUncertainManualEmail } from '@/lib/email/manualEmailOutbox'
import { recordManualCounterpartyReply } from '@/lib/inbound-mail/manualCounterpartyReply'
import { assessManualReply } from '@/lib/inbound-mail/manualReplyAssessment'

const CO = '11111111-1111-4111-8111-111111111111'
const REQ = '22222222-2222-4222-8222-222222222222'
const GO = '44444444-4444-4444-8444-444444444444'
const POA = '55555555-5555-4555-8555-555555555555'
const BASE_KEY = `manual-facility-request:${CO}:site-1:${GO}:hash-1:facility_identifier_lookup:${REQ}`

function poa(overrides: Record<string, unknown> = {}) {
  return {
    id: POA, company_id: CO, customer_id: 'cu-1', site_id: 'site-1', status: 'signed', scope: 'facility_information_lookup',
    scope_summary: {}, accepted_at: '2026-09-01T10:00:00Z', signer_name: 'Anna Kund', signer_identity_number: '199001011234',
    method: 'bankid', fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text' } }, source: 'admin', valid_from: '2026-09-01', valid_to: '2099-01-01',
    revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...overrides,
  }
}

function seed(input: { poa?: Record<string, unknown>; request?: Record<string, unknown> | null; outbox?: Array<Record<string, unknown>> } = {}): FakeDb {
  return createFakeDb({
    customer_sites: [{ id: 'site-1', company_id: CO, customer_id: 'cu-1', grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' }],
    customers: [{ id: 'cu-1', company_id: CO, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    powers_of_attorney: [poa(input.poa)],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: input.request === null || input.request === undefined ? [] : [{
      id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', request_type: 'facility_identifier_lookup', channel: 'manual_email',
      grid_owner_id: GO, site_address_hash: 'hash-1', case_reference: 'GX-FIR-X', metadata: {}, created_at: '2026-09-02T00:00:00Z', ...input.request,
    }],
    manual_email_outbox: input.outbox ?? [],
    power_of_attorney_events: [],
    manual_communication_mailboxes: [{ id: 'mbx', company_id: null, environment: 'production', from_email: 'ops@gridex.example', reply_to_email: null, is_active: true, is_verified: true }],
    ediel_mailboxes: [],
  })
}

const run = () => requestMissingFacilityInformation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null })

beforeEach(() => {
  port.paused = false
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
})
afterEach(() => { vi.unstubAllEnvs() })

it.each([
  ['platform_actor_routes', { message_family: 'UTILTS', communication_address: 'ANLAGGNING@owner.example ' }],
  ['communication_routes', { route_type: 'ediel_partner', target_email: 'ANLAGGNING@owner.example ' }],
  ['ediel_route_profiles', { message_family: 'UTILTS', receiver_email: 'ANLAGGNING@owner.example ' }],
] as const)('köar ingen fullmakt till en teknisk adress i %s trots tidigare verifiering', async (table, row) => {
  const db = seed()
  port.db = db
  db.tables[table] = [row]
  expect(await run()).toMatchObject({ status: 'blocked_missing_grid_owner_contact' })
  expect(db.tables.manual_email_outbox).toHaveLength(0)
})

it('köar anläggningsfrågan under gemensamt stopp och skickar den en gång efter hävning', async () => {
  const db = seed()
  db.tables.customer_sites[0].resolution_status = 'grid_area_master_validated'
  port.db = db
  port.paused = true
  port.send.mockReset().mockResolvedValue({ providerMessageId: 'receipt', status: 'sent' })
  const lookup = () => requestFromAutomation({
    companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null, source: 'customer_intake_orchestrator',
  })
  const tick = () => processManualEmailOutbox({ companyId: CO })
  expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  expect(db.tables.manual_email_outbox).toHaveLength(1)
  const row = db.tables.manual_email_outbox[0]
  const attempts = row.attempts
  expect(await tick()).toMatchObject({ scanned: 1, claimed: 0, sent: 0, failed: 0 })
  expect(row.status).toBe('queued')
  expect(row.attempts).toBe(attempts)
  expect(port.send).not.toHaveBeenCalled()
  port.paused = false
  expect(await tick()).toMatchObject({ sent: 1, errors: [] })
  expect(await tick()).toMatchObject({ sent: 0 })
  expect(port.send).toHaveBeenCalledTimes(1)
})

it('köar ingen anläggningsfråga när bolaget spärrat manuella mejl', async () => {
  const db = seed()
  db.tables.companies[0].outbound_frozen_channels = ['manual_email']
  port.db = db
  port.paused = true
  await expect(run()).rejects.toMatchObject({ code: 'outbound_frozen', sharedPause: false })
  expect(db.tables.manual_email_outbox).toHaveLength(0)
})

describe('baseline', () => {
  it.each(['completed', 'cancelled'])('keeps a concurrent %s state when PDF archiving fails', async (status) => {
    const db = seed({ request: { status: 'ready_to_send_manual_email', poa_id: POA } }); port.db = db
    const storageFrom = db.client.storage.from
    db.client.storage.from = (bucket) => ({ ...storageFrom(bucket), upload: async () => {
      db.tables.grid_owner_information_requests[0].status = status
      throw new Error('synthetic archive failure')
    } })
    await run()
    expect(db.tables.grid_owner_information_requests[0].status).toBe(status)
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
  it('does not erase a newer rejection while recording an archive failure', async () => {
    const db = seed({ request: { status: 'ready_to_send_manual_email', poa_id: POA } }); port.db = db
    const storageFrom = db.client.storage.from
    db.client.storage.from = (bucket) => ({ ...storageFrom(bucket), upload: async () => {
      await recordManualCounterpartyReply({ companyId: CO, request: { ...db.tables.grid_owner_information_requests[0] }, inboundId: 'latest-rejection',
        assessment: assessManualReply('Vi nekar er fullmakt. Verifikationsnummer saknas.')! })
      throw new Error('synthetic archive failure')
    } })
    expect((await run()).status).toBe('needs_review')
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ metadata: { counterparty_reply: { requires_review: true, inbound_id: 'latest-rejection' } } })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
  it.each([false, true])('preserves a rejection arriving during PDF IO (reused outbox: %s)', async (reuse) => {
    const db = seed({ request: { status: 'ready_to_send_manual_email', poa_id: POA } }); port.db = db
    if (reuse) await run()
    const storageFrom = db.client.storage.from
    let rejected = false
    db.client.storage.from = (bucket) => {
      const storage = storageFrom(bucket)
      const reject = async () => {
        if (rejected) return
        rejected = true
        await recordManualCounterpartyReply({ companyId: CO, request: { ...db.tables.grid_owner_information_requests[0] },
          inboundId: 'new-rejection', assessment: assessManualReply('Vi nekar er fullmakt. Verifikationsnummer saknas.')! })
      }
      return { ...storage, upload: async (...args) => { await reject(); return storage.upload(...args) },
        download: async (...args) => { await reject(); return storage.download(...args) } }
    }
    expect((await run()).status).toBe('needs_review')
    expect(rejected).toBe(true)
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'needs_review', metadata: { counterparty_reply: { requires_review: true, inbound_id: 'new-rejection' } } })
    expect(db.tables.manual_email_outbox).toHaveLength(1)
    expect(db.tables.manual_email_outbox[0].status).toBe(reuse ? 'queued' : 'failed')
  })
  it('replaces a queued attachment when a rejected fullmakt is replaced', async () => {
    const db = seed({ request: { status: 'needs_review', poa_id: 'old-poa', metadata: { counterparty_reply: { requires_review: true, poa_id: 'old-poa' } } },
      outbox: [{ id: 'old-mail', company_id: CO, request_id: REQ, status: 'queued', to_email: 'anlaggning@owner.example',
        idempotency_key: BASE_KEY, attachments: [{ kind: 'power_of_attorney_generated_pdf', poa_id: 'old-poa', content: 'old' }] }] })
    port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox[0].status).toBe('failed')
    expect(db.tables.manual_email_outbox).toHaveLength(2)
    expect((db.tables.manual_email_outbox[1].attachments as Array<Record<string, unknown>>)[0].poa_id).toBe(POA)
  })
  it('saves generated fullmakter under the exact tenant/customer and reuses the immutable PDF', async () => {
    const db = seed({ poa: { fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted text', version: 'v1' } } } })
    port.db = db
    await run()
    const poa = db.tables.powers_of_attorney[0]
    expect(poa.document_path).toMatch(new RegExp(`^companies/${CO}/customers/cu-1/powers-of-attorney/${POA}/fullmakt-[a-f0-9]{64}\\.pdf$`))
    const original = String((db.tables.manual_email_outbox[0].attachments as Array<Record<string, unknown>>)[0].content)
    expect(db.storageFiles.get(`customer-documents/${poa.document_path}`)?.toString('base64')).toBe(original)
    await run()
    expect(db.storageUploads).toHaveLength(1)
  })
  it('exports tenant organization and fullmakt reference and requests only technical fields from the grid owner', async () => {
    const db = seed({ poa: { reference: 'POA-SYNTHETIC-1' } })
    port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox[0].body_text).toContain('559999-9984')
    expect(db.tables.manual_email_outbox[0].body_text).toContain('POA-SYNTHETIC-1')
    expect(db.tables.grid_owner_information_requests[0].requested_fields).not.toContain('notice_period')
    expect(db.tables.grid_owner_information_requests[0].requested_fields).not.toContain('current_contract_end_date')
  })

  it('does not automatically resend a fullmakt rejected by the counterparty', async () => {
    const db = seed({ request: { status: 'needs_review', metadata: { counterparty_reply: { requires_review: true, outcome: 'rejected' } } } })
    port.db = db
    expect((await run()).status).toBe('needs_review')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('blocks production mail when the represented tenant has no organization number', async () => {
    const db = seed()
    delete db.tables.companies[0].org_number
    port.db = db
    expect((await run()).status).toBe('needs_review')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
    expect(db.tables.grid_owner_information_requests[0].last_error_code).toBe('tenant_organization_number_missing')
  })

  it('PROD-13: fel i händelseloggen stoppar inte nätförfrågan och röjer inga kunduppgifter', async () => {
    const db = seed()
    port.db = db
    db.hooks.push(({ table, op }) => table === 'power_of_attorney_events' && op === 'insert'
      ? { code: '23514', message: 'anlaggning@owner.example' } : null)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await run()
      expect(result.status).toBe('manual_email_queued')
      expect(db.tables.manual_email_outbox).toEqual([expect.objectContaining({ request_id: result.requestId, status: 'queued' })])
      expect(log).toHaveBeenCalledExactlyOnceWith('[facility information] power of attorney event was not saved',
        { companyId: CO, requestId: result.requestId, code: '23514' })
    } finally { log.mockRestore() }
  })

  it('queues one outbox row and records the chosen contact channel on the request (#14)', async () => {
    const db = seed()
    port.db = db
    const result = await run()
    expect(result.status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
    const request = db.tables.grid_owner_information_requests[0]
    expect(request).toMatchObject({ status: 'manual_email_queued', recipient_contact_channel_id: 'cc-1', recipient_email: 'anlaggning@owner.example' })
    const insert = db.writes.find((w) => w.table === 'grid_owner_information_requests' && w.op === 'insert')!.payload as Record<string, unknown>
    expect(insert.recipient_contact_channel_id).toBe('cc-1')
    const attached = db.tables.power_of_attorney_events.find((e) => e.event_type === 'attached_to_email')!
    expect((attached.payload as Record<string, unknown>).to_email).toBe('anlaggning@owner.example')
    expect((attached.payload as Record<string, unknown>).recipient_contact_channel_id).toBe('cc-1')
  })
})

describe('#2 queue-time POA lifecycle', () => {
  it('holds a legacy POA without its accepted legal text or uploaded original for review', async () => {
    const db = seed({ poa: { fullmakt_snapshot: { title: 'Fullmakt' } } }); port.db = db
    expect(await run()).toMatchObject({ status: 'needs_review', nextAction: { code: 'poa_document_archive_required' } })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
  for (const [label, overrides] of [
    ['revoked_at set', { revoked_at: '2026-09-15T00:00:00Z' }],
    ['valid_to passed', { valid_to: '2026-01-01' }],
    ['valid_from in the future', { valid_from: '2099-01-01' }],
  ] as const) {
    it(`blocks when ${label}`, async () => {
      const db = seed({ poa: overrides })
      port.db = db
      const result = await run()
      expect(result.status).toBe('blocked_missing_poa')
      expect(db.tables.manual_email_outbox).toHaveLength(0)
    })
  }
})

describe('uppgiftsinhämtning med en befintlig fullmakt', () => {
  it.each([
    ['framtida accept', { accepted_at: '2099-01-01T00:00:00Z' }],
    ['framtida underskrift', { signed_at: '2099-01-01T00:00:00Z' }],
    ['felaktig accepttid', { accepted_at: 'inte en tid' }],
    ['motstridiga anläggningar', { customer_site_id: 'site-2' }],
    ['fel anläggning', { site_id: null, customer_site_id: 'site-2' }],
    ['bara mätvärden', { signed_scope_snapshot: ['meter_data'] }],
    ['bara handelsavtal', { signed_scope_snapshot: ['current_supplier_contract'] }],
    ['ofullständig kopia', { signed_scope_snapshot: { supplier_switch: true } }],
    ['motsägande underlag', { signed_scope_snapshot: ['meter_data'], scope_summary: { scopes: ['supplier_switch'] } }],
    ['endast mätvärden i originalet', { signed_scope_snapshot: [], fullmakt_snapshot: { scopes: ['meter_data'] } }],
    ['endast mätvärden i äldre omfattning', { signed_scope_snapshot: [], scope_summary: { scopes: ['meter_data'] } }],
    ['felaktig källa', { source: 'admin', evidence_payload: { source: 'website_api' } }],
  ] as const)('köar inget mejl vid %s', async (_title, extra) => {
    const db = seed({ poa: { scope: 'supplier_switch', ...extra } })
    port.db = db
    expect((await run()).status).toBe('blocked_missing_poa')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it.each(['grid_owner_data', 'supplier_switch', 'facility_information_lookup'])('köar med rätt anläggning och signerat %s', async scope => {
    const db = seed({ poa: { scope: 'supplier_switch', signed_scope_snapshot: [scope], customer_site_id: 'site-1' } })
    port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
  })

  it('stoppar en ändrad fullmakt vid omläsningen före kö', async () => {
    const db = seed()
    port.db = db
    db.hooks.push(({ table, op }) => {
      if (table === 'grid_owner_information_requests' && op === 'insert') {
        db.tables.powers_of_attorney[0].signed_scope_snapshot = ['meter_data']
      }
      return null
    })
    expect(await run()).toMatchObject({ status: 'needs_review', nextAction: { code: 'poa_not_valid' } })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('stoppar webbgodkännande som bara har serverns IP-adress', async () => {
    const db = seed({ poa: { source: 'website_api', evidence_payload: {
      capture_type: 'structured_complete', verification_reference: 'synthetic', ip_address: '192.0.2.1', ip_address_source: 'api_server',
    } } })
    port.db = db
    expect(await run()).toMatchObject({ status: 'needs_review', nextAction: { code: 'poa_signer_ip_missing' } })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
})

describe('#12 scope_summary false is a denial', () => {
  const defaultScope = { scope: 'supplier_switch', signed_scope_snapshot: [] }

  it.each([
    ['lista', { scope_summary: ['meter_data'] }],
    ['nekade ändamål', { scope_summary: { facility_information_lookup: false, supplier_switch: false } }],
    ['tom originalkopia', { fullmakt_snapshot: { scopes: [], legal_text: { title: 'Fullmakt', body: 'Synthetic' } }, scope_summary: { scopes: ['meter_data'] } }],
    ['tom lista med nekande', { scope_summary: { scopes: [], facility_information_lookup: false } }],
    ['mätvärdesflagga', { scope_summary: { meter_data: true } }],
    ['ogiltig flagga', { scope_summary: { supplier_switch: 'true' } }],
    ['ogiltig lista', { scope_summary: [['supplier_switch']] }],
    ['godkännandebevis', { evidence_payload: { scopes: ['meter_data'] }, scope_summary: ['supplier_switch'] }],
  ] as const)('låter inte databasens förval utöka behörighet vid %s', async (_title, extra) => {
    const db = seed({ poa: { ...defaultScope, ...extra } })
    port.db = db
    expect(await run()).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it.each([
    ['utan dokumenterad lista', {}],
    ['med uppgift om källa', { scope_summary: { source: 'manual_pdf_upload' } }],
    ['med tillåtande flagga', { scope: 'meter_data', scope_summary: { facility_information_lookup: true } }],
    ['med rätt till nätuppgifter', { scope_summary: { grid_owner_data: true } }],
    ['med tom lista och tillåtande flagga', { scope_summary: { scopes: [], supplier_switch: true } }],
    ['med äldre lista', { scope_summary: ['facility_information_lookup'] }],
    ['med äldre omfattning', { scope_summary: { scopes: ['grid_owner_data'] } }],
    ['med signerad rätt före äldre lista', { signed_scope_snapshot: ['supplier_switch'], scope_summary: ['meter_data'] }],
  ] as const)('köar med giltig fullmakt %s', async (_title, extra) => {
    const db = seed({ poa: { ...defaultScope, ...extra } })
    port.db = db
    expect(await run()).toMatchObject({ status: 'manual_email_queued', poaId: POA })
    expect(db.tables.manual_email_outbox).toHaveLength(1)
  })

  it('does not accept { facility_information_lookup: false }', async () => {
    const db = seed({ poa: { scope: 'customer_portal', scope_summary: { facility_information_lookup: false, supplier_switch: false } } })
    port.db = db
    expect((await run()).status).toBe('blocked_missing_poa')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('accepts { facility_information_lookup: true }', async () => {
    port.db = seed({ poa: { scope: 'customer_portal', scope_summary: { facility_information_lookup: true } } })
    expect((await run()).status).toBe('manual_email_queued')
  })
})

describe('#3 outbox idempotency collision semantics', () => {
  it('queues a new attempt after a failed send instead of pretending it is queued', async () => {
    const db = seed({
      request: { status: 'needs_review' },
      outbox: [{ id: 'old-row', company_id: CO, request_id: REQ, status: 'failed', idempotency_key: BASE_KEY, to_email: 'fel@owner.example', created_at: '2026-09-03T00:00:00Z' }],
    })
    port.db = db
    const result = await run()
    expect(result.status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox).toHaveLength(2)
    const fresh = db.tables.manual_email_outbox.find((row) => row.id !== 'old-row')!
    expect(fresh).toMatchObject({ status: 'queued', to_email: 'anlaggning@owner.example' })
    expect(String(fresh.idempotency_key)).toMatch(new RegExp(`^${BASE_KEY}:attempt:2:[0-9a-f]{16}$`))
    expect(result.emailOutboxId).toBe(fresh.id)
    expect(db.tables.grid_owner_information_requests[0].status).toBe('manual_email_queued')
  })

  it('reuses an active queued row without inserting', async () => {
    const db = seed({
      request: { status: 'manual_email_queued' },
      outbox: [{ id: 'active', company_id: CO, request_id: REQ, status: 'queued', idempotency_key: BASE_KEY, to_email: 'anlaggning@owner.example', created_at: '2026-09-03T00:00:00Z' }],
    })
    port.db = db
    const result = await run()
    expect(result).toMatchObject({ status: 'manual_email_queued', emailOutboxId: 'active' })
    expect(db.tables.manual_email_outbox).toHaveLength(1)
  })

  it('keeps needs_review when the previous delivery is uncertain', async () => {
    const db = seed({
      request: { status: 'needs_review' },
      outbox: [{ id: 'uncertain', company_id: CO, request_id: REQ, status: 'delivery_uncertain', idempotency_key: BASE_KEY, created_at: '2026-09-03T00:00:00Z' }],
    })
    port.db = db
    const result = await run()
    expect(result.status).toBe('needs_review')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
    expect(db.tables.grid_owner_information_requests[0].status).toBe('needs_review')
  })

  it('never moves needs_review to queued when a concurrent writer holds a non-queued row', async () => {
    const db = seed({ request: { status: 'needs_review' } })
    // Simulate the race: the idempotency key exists but the row is not linked
    // to this request in our read (inserted concurrently as failed).
    db.tables.manual_email_outbox.push({ id: 'race', company_id: CO, request_id: 'other', status: 'failed', idempotency_key: BASE_KEY })
    port.db = db
    const result = await run()
    expect(result.status).toBe('needs_review')
    expect(db.tables.grid_owner_information_requests[0].status).toBe('needs_review')
  })

  it('does not queue a duplicate while the grid owner already has the request', async () => {
    const db = seed({
      request: { status: 'waiting_manual_response' },
      outbox: [{ id: 'sent', company_id: CO, request_id: REQ, status: 'sent', idempotency_key: BASE_KEY, created_at: '2026-09-03T00:00:00Z' }],
    })
    port.db = db
    const result = await run()
    expect(result.status).toBe('waiting_manual_response')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
  })
})

describe('#10 environment fails closed', () => {
  it('does not queue a real grid-owner mail when NODE_ENV=production but VERCEL_ENV is preview', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('NODE_ENV', 'production')
    const db = seed()
    port.db = db
    const result = await run()
    expect(result.status).toBe('needs_review')
    expect(result.nextAction.code).toBe('manual_ops_environment_not_production')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
})

it.each(['same receipt', 'new receipt', 'intermediate lookup', 'lookup after approval', 'rejected before retry', 'rejected during retry',
  'legacy', 'during first link', 'during retry link', 'separate hold', 'changed review', 'failed link', 'earlier refusal'])(
  'does not open a second provider key when automation runs after a reviewed retry (%s)', async mode => {
  const db = seed({ request: { status: 'ready_to_send_manual_email', poa_id: POA, dispatch_error_code: null } })
  db.tables.customer_sites[0].resolution_status = 'grid_area_master_validated'
  port.db = db
  const lookup = () => requestFromAutomation({
    companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null, source: 'facility_lookup_automation',
  })
  const tick = () => processManualEmailOutbox({ companyId: CO })
  const automate = () => ensureFacilityLookupAutomation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1' })
  db.tables.grid_owners = [{ id: GO, verified_for_customer_flow: true, verification_status: 'verified', technical_owner_only: false }]
  db.tables.metering_points = []
  expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  const row = db.tables.manual_email_outbox[0]
  const request = db.tables.grid_owner_information_requests[0]
  const rejectPoa = () => recordManualCounterpartyReply({
    companyId: CO, request: { ...request }, inboundId: 'later-rejection',
    assessment: assessManualReply('Vi nekar er fullmakt. Verifikationsnummer saknas.')!,
  })
  const keys = new Map<string, string>()
  port.send.mockReset().mockImplementation(async ({ idempotencyKey }: { idempotencyKey: string }) => {
    if (!keys.has(idempotencyKey)) keys.set(idempotencyKey, 'receipt-' + keys.size)
    if (port.send.mock.calls.length === 2) {
      if (mode === 'rejected during retry') await rejectPoa()
      if (mode === 'new receipt') return { providerMessageId: 'replacement', status: 'sent' }
    }
    return { providerMessageId: keys.get(idempotencyKey), status: 'sent' }
  })
  let reject = mode !== 'during first link'
  let linkFailed = false
  let interrupted = false
  const from = db.client.from
  db.client.from = table => {
    const query = from(table)
    if (table !== 'manual_email_outbox' || !mode.endsWith(' link') || mode === 'failed link') return query
    const builder = query as { maybeSingle: () => Promise<{ data: { status?: string } | null }> }
    const original = builder.maybeSingle.bind(builder)
    builder.maybeSingle = async () => {
      const saved = await original()
      if (!interrupted && saved.data?.status === 'sent') {
        interrupted = true
        await automate()
      }
      return saved
    }
    return query
  }
  const review = '66666666-6666-4666-8666-666666666666'
  db.hooks.push(({ table, op, next, previous }) => {
    if (mode === 'failed link' && !linkFailed && table === 'grid_owner_information_requests' && next.status === 'waiting_manual_response') {
      linkFailed = true
      return { code: '08006', message: 'temporary request write failure' }
    }
    if (table !== 'manual_email_outbox' || op !== 'update' || !previous) return null
    if (reject && next.status === 'sent') {
      reject = false
      return { code: '08006', message: 'temporary write failure' }
    }
    // Mirror 679071. The actual trigger runs in system-health-email-review.
    if (previous.status === 'delivery_uncertain' && next.status === 'queued') {
      previous.reviewed_delivery_attempts = [{ delivery_review_id: previous.delivery_review_id,
        provider_message_id: previous.provider_message_id, attempts: previous.attempts }]
    }
    previous.delivery_review_id = next.status === 'delivery_uncertain' ? review : null
    return null
  })
  if (mode === 'earlier refusal') Object.assign(request.metadata as object, { delivery_failed: true })
  if (mode !== 'during first link') {
    expect(await tick()).toMatchObject({ deliveryUncertain: 1 })
    expect(request).toMatchObject({ status: 'needs_review' })
    if (mode === 'legacy') {
      row.delivery_review_id = null
      delete (request.metadata as Record<string, unknown>).manual_email_review_id
      delete (request.metadata as Record<string, unknown>).manual_email_review_outbox_id
    }
    if (mode === 'changed review') row.delivery_review_id = GO
    if (mode === 'intermediate lookup') expect(await lookup()).toMatchObject({ status: 'needs_review' })
    expect(await requeueUncertainManualEmail({ outboxId: String(row.id), companyId: CO,
      actorUserId: 'operator', reviewedEmailAttemptId: row.delivery_review_id as string | null })).toMatchObject({ ok: true })
  }
  if (mode === 'separate hold') request.last_error_code = 'counterparty_reply_requires_review'
  if (mode === 'lookup after approval') expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  if (mode === 'rejected before retry') await rejectPoa()
  expect(await tick()).toMatchObject({ sent: mode === 'rejected before retry' ? 0 : 1 })
  if (mode.startsWith('during ')) expect(interrupted).toBe(true)
  if (mode === 'failed link') expect(linkFailed).toBe(true)
  const before = { status: request.status, metadata: request.metadata, last_error_code: request.last_error_code }
  expect((await automate()).requestId).toBe(REQ)
  const again = await lookup()
  await run()
  const after = await tick()
  expect(keys.size).toBe(1)
  expect(db.tables.manual_email_outbox).toHaveLength(1)
  if (mode.startsWith('rejected')) {
    expect(again.status).toBe('needs_review')
    expect(request).toMatchObject({ status: 'needs_review',
      metadata: { counterparty_reply: { requires_review: true, inbound_id: 'later-rejection' } } })
  } else if (['legacy', 'separate hold', 'changed review', 'failed link', 'earlier refusal'].includes(mode)) {
    expect(before.status).toBe('needs_review')
    expect(again.status).toBe('needs_review')
    expect(request).toMatchObject(before)
  } else {
    expect(again.status).toBe('waiting_manual_response')
    expect(request).toMatchObject({ status: 'waiting_manual_response', dispatch_error_code: null, last_error_code: null })
  }
  expect(after.scanned).toBe(0)
  expect(port.send).toHaveBeenCalledTimes(['rejected before retry', 'during first link'].includes(mode) ? 1 : 2)
})

const accepted = {
  id: 'accepted', company_id: CO, request_id: REQ, status: 'sent', delivery_status: 'sent',
  provider_message_id: 'accepted-receipt', to_email: 'anlaggning@owner.example', idempotency_key: BASE_KEY,
  created_at: '2026-09-04T10:00:00Z', sent_at: '2026-09-04T10:00:01Z',
  attachments: [{ kind: 'power_of_attorney_archived_pdf', poa_id: POA }],
}
const reminder = (n: number) => ({
  ...accepted, id: 'follow-' + n, created_at: '2026-09-12T10:00:00Z', provider_message_id: 'reminder-' + n,
  idempotency_key: 'manual-facility-follow-up:' + REQ + ':reminder:' + n,
  recipient_resolution: { follow_up_kind: 'reminder' }, status: 'failed', delivery_status: 'failed',
})
it.each(['sent', 'delivered', 'delivery_delayed'])('finds an accepted %s original behind older and active reminders', async delivery => {
  const others = Array.from({ length: 60 }, (_, i) => reminder(i))
  const db = seed({ request: { status: 'needs_review', poa_id: POA, last_error_code: 'delivery_failed' },
    outbox: [{ ...accepted, delivery_status: delivery }, ...others, { ...reminder(61), status: 'queued' }] })
  port.db = db
  const rows = structuredClone(db.tables.manual_email_outbox)
  expect(await run()).toMatchObject({ status: 'needs_review', emailOutboxId: 'accepted' })
  expect(db.tables.manual_email_outbox).toEqual(rows)
  expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
})

it('finds a receipt beyond the latest fifty rows with no active message', async () => {
  const db = seed({ request: { status: 'manual_email_queued', poa_id: POA },
    outbox: [accepted, ...Array.from({ length: 54 }, (_, i) => reminder(i))] })
  port.db = db
  expect(await run()).toMatchObject({ status: 'waiting_manual_response', emailOutboxId: 'accepted' })
  const results = await Promise.all([run(), run()])
  expect(results.map(x => x.status)).toEqual(['waiting_manual_response', 'waiting_manual_response'])
  expect(db.tables.manual_email_outbox).toHaveLength(55)
})

it.each(['failed', 'bounced', 'suppressed', 'complained'])('permits a corrected attempt for a %s original despite a sent reminder', async outcome => {
  const db = seed({ request: { status: 'needs_review', poa_id: POA, last_error_code: 'delivery_failed' },
    outbox: [{ ...accepted, delivery_status: outcome }, { ...reminder(1), status: 'sent', delivery_status: 'delivered' }] })
  db.tables.grid_owner_contact_channels[0].email = 'corrected@owner.example'
  port.db = db
  expect(await run()).toMatchObject({ status: 'manual_email_queued' })
  expect(db.tables.manual_email_outbox).toHaveLength(3)
  expect(db.tables.manual_email_outbox[2]).toMatchObject({ to_email: 'corrected@owner.example' })
})

it.each(['failed', 'bounced', 'suppressed', 'complained'])('keeps %s under review when automation repeats the same address', async outcome => {
  const db = seed({ request: { status: 'needs_review', poa_id: POA, last_error_code: 'delivery_failed',
    metadata: { operator_note: 'retain' } }, outbox: [{ ...accepted, actual_recipient_email: accepted.to_email.toUpperCase(),
    delivery_status: outcome }, { ...reminder(1), status: 'sent', delivery_status: 'delivered' }] })
  db.tables.customer_sites[0].resolution_status = 'grid_area_master_validated'
  db.tables.grid_owners = [{ id: GO, verified_for_customer_flow: true, verification_status: 'verified', technical_owner_only: false }]
  db.tables.metering_points = []
  port.db = db
  const original = structuredClone(db.tables.manual_email_outbox)
  expect(await ensureFacilityLookupAutomation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1' }))
    .toMatchObject({ requestId: REQ, status: 'needs_review', blockers: [{ code: 'delivery_failed' }] })
  expect(db.tables.manual_email_outbox).toEqual(original)
  expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed',
    metadata: { operator_note: 'retain' } })
})

it.each(['failed', 'bounced', 'suppressed', 'complained', 'sent', 'delivered', 'delivery_delayed'])(
  'checks the final address against a previous %s original at delivery time', async delivery => {
    for (const repeat of [true, false]) {
      const row = { ...accepted, delivery_status: delivery, actual_recipient_email: accepted.to_email.toUpperCase() }
      const metadata = { manual_email_outbox_id: accepted.id, manual_email_provider_message_id: accepted.provider_message_id,
        manual_email_sent_at: accepted.sent_at }
      const db = seed({ request: { status: 'needs_review', poa_id: POA, last_error_code: 'delivery_failed', metadata },
        outbox: [row] })
      port.db = db
      port.send.mockReset().mockResolvedValue({ providerMessageId: 'unwanted' })
      db.tables.customer_sites[0].resolution_status = 'grid_area_master_validated'
      const lookup = () => requestFromAutomation({
        companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null, source: 'facility_lookup_automation',
      })
      const tick = () => processManualEmailOutbox({ companyId: CO })
      const original = structuredClone(row)
      const address = db.tables.grid_owner_contact_channels[0]
      address.email = 'corrected@owner.example'
      expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
      address.email = accepted.to_email
      if (repeat) expect(await lookup()).toMatchObject({ emailOutboxId: accepted.id })
      await tick()
      expect(port.send).not.toHaveBeenCalled()
      expect(db.tables.manual_email_outbox[0]).toEqual(original)
      expect(db.tables.manual_email_outbox[1]).toMatchObject({ status: 'failed', to_email: 'corrected@owner.example' })
      expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'needs_review', metadata })
      expect(await tick()).toMatchObject({ scanned: 0 })
      expect(port.send).not.toHaveBeenCalled()
    }
  })

it.each(['direct', 'repeat', 'reply'])('retains the first receipt and its failed request projection after an address reversal (%s)', async mode => {
  const db = seed({ request: { status: 'ready_to_send_manual_email', poa_id: POA } })
  db.tables.customer_sites[0].resolution_status = 'grid_area_master_validated'
  port.db = db
  const lookup = () => requestFromAutomation({
    companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null, source: 'facility_lookup_automation',
  })
  const tick = () => processManualEmailOutbox({ companyId: CO })
  const address = db.tables.grid_owner_contact_channels[0]
  const request = db.tables.grid_owner_information_requests[0]
  const receipts = new Map<string, string>()
  port.send.mockReset().mockImplementation(async ({ idempotencyKey }) => {
    if (!receipts.has(idempotencyKey)) receipts.set(idempotencyKey, 'receipt-' + receipts.size)
    return { providerMessageId: receipts.get(idempotencyKey) }
  })
  expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  let interrupted = false
  db.hooks.push(({ table, next }) => {
    if (!interrupted && table === 'grid_owner_information_requests' && next.status === 'waiting_manual_response') {
      interrupted = true
      return { code: '08006', message: 'temporary request write failure' }
    }
    if (mode === 'reply' && table === 'manual_email_outbox' && next.status === 'failed') {
      request.status = 'manual_response_received'
    }
    return null
  })
  expect(await tick()).toMatchObject({ sent: 1 })
  expect(request).toMatchObject({ status: 'needs_review', dispatch_error_code: 'post_send_projection_failed' })
  const original = structuredClone(db.tables.manual_email_outbox[0])
  address.email = 'corrected@owner.example'
  expect(await lookup()).toMatchObject({ status: 'manual_email_queued' })
  address.email = accepted.to_email
  if (mode === 'repeat') expect(await lookup()).toMatchObject({ emailOutboxId: original.id })
  expect(await tick()).toMatchObject({ sent: 0, failed: 1 })
  expect(await tick()).toMatchObject({ scanned: 0 })
  expect(request).toMatchObject({ status: mode === 'reply' ? 'manual_response_received' : 'needs_review',
    dispatch_error_code: 'post_send_projection_failed', metadata: { manual_email_error_code: 'post_send_projection_failed' } })
  expect(db.tables.manual_email_outbox[0]).toEqual(original)
  expect([...receipts.values()]).toEqual(['receipt-0'])
  expect(port.send).toHaveBeenCalledTimes(1)
})

it.each(['corrected', 'changed again', 'authorization', 'review', 'company', 'other request', 'reminder'])(
  'allows a valid original after changing the contact (%s)', async mode => {
    const metadata = mode === 'authorization' ? { counterparty_reply: { requires_review: true, poa_id: 'earlier-poa' } }
      : mode === 'review' ? { counterparty_reply: { requires_review: false, reviewed_by: 'operator',
        reviewed_at: '2026-09-08T11:00:00Z', resolution_note: 'Synthetic correction' } } : {}
    const previous = {
      ...accepted, idempotency_key: 'earlier-key',
      ...(mode === 'company' ? { company_id: 'other-company' } : {}),
      ...(mode === 'other request' ? { request_id: 'other-request' } : {}),
      ...(mode === 'authorization' ? { attachments: [{ kind: 'power_of_attorney_archived_pdf', poa_id: 'earlier-poa' }] } : {}),
      ...(mode === 'reminder' ? { idempotency_key: 'manual-facility-follow-up:' + REQ + ':reminder:2' } : {}),
      ...(mode === 'corrected' || mode === 'changed again' ? { delivery_status: 'bounced' } : {}),
    }
    const db = seed({ request: { status: mode === 'review' ? 'ready_to_send_manual_email' : 'needs_review',
      metadata, poa_id: mode === 'authorization' ? 'earlier-poa' : POA }, outbox: [previous] })
    const contact = db.tables.grid_owner_contact_channels[0]
    if (mode === 'corrected' || mode === 'changed again') contact.email = 'corrected@owner.example'
    port.db = db
    port.send.mockReset().mockResolvedValue({ providerMessageId: 'replacement' })
    expect(await run()).toMatchObject({ status: 'manual_email_queued' })
    if (mode === 'changed again') contact.email = 'newly-verified@owner.example'
    expect(await processManualEmailOutbox({ companyId: CO })).toMatchObject({ sent: 1, errors: [] })
    expect(port.send).toHaveBeenCalledTimes(1)
    expect(port.send).toHaveBeenCalledWith(expect.objectContaining({ to: contact.email }))
    expect(db.tables.manual_email_outbox[1]).toMatchObject({ status: 'sent', to_email: contact.email, provider_message_id: 'replacement' })
  })

it.each(['company', 'request', 'address', 'authorization', 'review'])('keeps a valid new attempt after a different %s', async mode => {
  const previous = {
    ...accepted, idempotency_key: 'legacy',
    ...(mode === 'company' ? { company_id: 'other-company' } : {}),
    ...(mode === 'request' ? { request_id: 'other-request' } : {}),
    ...(mode === 'address' ? { to_email: 'previous@owner.example' } : {}),
    ...(mode === 'authorization' ? { attachments: [{ kind: 'power_of_attorney_archived_pdf', poa_id: 'earlier-poa' }] } : {}),
  }
  const metadata = mode === 'authorization' ? { counterparty_reply: { requires_review: true, poa_id: 'earlier-poa' } }
    : mode === 'review' ? { counterparty_reply: { requires_review: false, reviewed_by: 'operator',
      reviewed_at: '2026-09-08T11:00:00Z', resolution_note: 'Synthetic correction' } } : {}
  const db = seed({ request: { status: mode === 'review' ? 'ready_to_send_manual_email' : 'needs_review',
    metadata, poa_id: mode === 'authorization' ? 'earlier-poa' : POA }, outbox: [previous] })
  port.db = db
  expect(await run()).toMatchObject({ status: 'manual_email_queued' })
  expect(db.tables.manual_email_outbox).toHaveLength(2)
  expect(db.tables.manual_email_outbox[1]).toMatchObject({ request_id: REQ, company_id: CO, status: 'queued' })
})

describe('manuell anmälan för nätägare utan elektroniskt byte', () => {
  function prepare() {
    const db = seed({ poa: { scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'] } })
    port.db = db
    port.send.mockReset()
    const facilityId = '7'.repeat(18)
    Object.assign(db.tables.customer_sites[0], { facility_id: facilityId, resolution_status: 'facility_verified' })
    db.tables.grid_owner_contact_channels[0].channel_type = 'supplier_switch_manual'
    const draft = { companyId: CO, customerId: 'cu-1', siteId: 'site-1', pointId: 'point', contractId: 'contract',
      gridOwnerId: GO, poaId: POA, facilityId, addressHash: 'hash-1', start: '2027-03-01', binding: 'test-binding' }
    const queue = () => requestMissingFacilityInformation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1', switchDraft: draft })
    return { db, draft, queue }
  }

  it('skapar ett enda mejl med datum, anläggning och fullmakt även när första mejlet väntar på ägaren', async () => {
    const { db, draft, queue } = prepare()
    expect(await queue()).toMatchObject({ status: 'manual_email_queued', poaId: POA })
    const [row] = db.tables.manual_email_outbox
    expect(row.body_text).toContain(draft.start)
    expect(row.body_text).toContain(draft.facilityId)
    expect(row.attachments).toMatchObject([{ poa_id: POA }])
    expect(db.tables.grid_owner_information_requests).toMatchObject([{ request_type: 'supplier_switch_manual', poa_id: POA }])
    Object.assign(row, { status: 'blocked_tenant_state', blocked_reason: 'first_mail_owner_consent_required' })
    await queue()
    draft.binding = 'changed'
    expect((await queue()).nextAction.code).toBe('manual_switch_changed')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
    expect(row.status).toBe('blocked_tenant_state')
    expect(port.send).not.toHaveBeenCalled()
  })

  it('sparar besked om saknad kontaktadress i rätt ärende', async () => {
    const { db, queue } = prepare()
    db.tables.grid_owner_contact_channels.length = 0
    expect((await queue()).status).toBe('blocked_missing_grid_owner_contact')
    expect(db.tables.grid_owner_information_requests).toMatchObject([{
      company_id: CO, grid_owner_id: GO, request_type: 'supplier_switch_manual', last_error_code: 'grid_owner_contact_required',
    }])
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('vägrar annat bolag, annan anläggning och fullmakt för enbart nätuppgifter', async () => {
    const { db, draft, queue } = prepare()
    draft.companyId = 'other'
    expect((await queue()).status).toBe('needs_review')
    draft.companyId = CO
    db.tables.powers_of_attorney[0].signed_scope_snapshot = ['facility_information_lookup']
    expect((await queue()).status).toBe('blocked_missing_poa')
    draft.facilityId += '0'
    expect((await queue()).status).toBe('needs_review')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
})
