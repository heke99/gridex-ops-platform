import { EmailProviderRefusedError } from '@/lib/email/providers/refusal'
// poa-mail-review: #2, #4, #11, #14, #18
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const port = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  policy: vi.fn(async () => ({ allowed: true, reason_code: "ok", company_status: "active" })),
  sends: [] as Array<Record<string, unknown>>,
  sendImpl: null as null | ((input: Record<string, unknown>) => Promise<{ providerMessageId: string; status: 'sent' }>),
}))

// GDPR art. 18 port (20261203020080): no customer in this fixture is restricted.
vi.mock('server-only', () => ({}))
vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return port.db.client },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: port.policy,
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    sendEmail: async (input: Record<string, unknown>) => {
      port.sends.push(input)
      return port.sendImpl ? port.sendImpl(input) : { providerMessageId: `msg-${port.sends.length}`, status: 'sent' as const }
    },
  }),
}))

import { EmailProviderBeforeRequestError } from '@/lib/email/providers/resendProvider'
import * as switchDraft from '@/lib/customer-operations/manualSwitchDraft'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'

const CO = '11111111-1111-4111-8111-111111111111'
const REQ = '22222222-2222-4222-8222-222222222222'
const OUT = '33333333-3333-4333-8333-333333333333'
const GO = '44444444-4444-4444-8444-444444444444'
const PDF = Buffer.from('%PDF-1.4 fullmakt').toString('base64')
const PDF_SHA = createHash('sha256').update('%PDF-1.4 fullmakt').digest('hex')

function seed(overrides: { poa?: Record<string, unknown>; contactEmail?: string } = {}): FakeDb {
  return createFakeDb({
    manual_email_outbox: [{
      id: OUT, company_id: CO, request_id: REQ, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
      from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: 'S', body_html: '<p>x</p>', body_text: 'x',
      attachments: [{ filename: 'fullmakt.pdf', content: PDF, contentType: 'application/pdf', kind: 'power_of_attorney_generated_pdf' }],
      status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
      attempts: 0, idempotency_key: 'manual-facility-request:key', provider_idempotency_key: 'manual-facility-request:key',
      recipient_resolution: { resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example' },
    }],
    grid_owner_information_requests: [{
      id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', status: 'manual_email_queued', grid_owner_id: GO,
      poa_id: 'poa-1', requires_poa: true, recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: null,
      metadata: { channel_type: 'facility_information_request' },
    }],
    powers_of_attorney: [{
      id: 'poa-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1', scope: 'supplier_switch', status: 'signed', accepted_at: '2026-09-01T10:00:00Z',
      valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null, metadata: { document_archive: { sha256: PDF_SHA } }, ...overrides.poa,
    }],
    manual_communication_mailboxes: [{ id: 'mbx', company_id: null, environment: 'production', from_email: 'ops@gridex.example', reply_to_email: null, is_active: true, is_verified: true }],
    grid_owner_contact_channels: [{
      id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: overrides.contactEmail ?? 'anlaggning@owner.example',
      source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z',
    }],
    customer_sites: [{ id: 'site-1', company_id: CO }],
    customers: [{ id: 'cu-1', company_id: CO }],
    ediel_mailboxes: [],
  })
}

const outbox = (db: FakeDb) => db.tables.manual_email_outbox[0]
const request = (db: FakeDb) => db.tables.grid_owner_information_requests[0]

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  port.sends = []
  port.sendImpl = null
})
afterEach(() => { vi.unstubAllEnvs() })

describe('#2 POA is re-checked right before the provider call', () => {
  it('requires the attachment fingerprint for a web consent identified by its evidence', async () => {
    const db = seed({ poa: { source: null, evidence_payload: {
      source: 'website_api', capture_type: 'structured_complete', verification_reference: 'synthetic',
      ip_address: '192.0.2.1', ip_address_source: 'signer_reported',
    } } })
    port.db = db
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 0, failed: 1 })
    expect(port.sends).toHaveLength(0)
    expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: 'poa_attachment_mismatch' })
  })

  it('does not deliver a queued reminder after a reply was received or a request was completed', async () => {
    for (const status of ['manual_response_received', 'completed', 'needs_review', 'cancelled']) {
      const db = seed(); port.db = db
      request(db).status = status
      outbox(db).recipient_resolution = { ...(outbox(db).recipient_resolution as Record<string, unknown>), follow_up_kind: 'reminder' }
      await processManualEmailOutbox({ companyId: CO })
      expect(port.sends).toHaveLength(0)
      expect(outbox(db).last_error_code).toBe('manual_follow_up_no_longer_waiting')
      expect(request(db).status).toBe(status)
    }
  })
  it('never sends an attachment from a different fullmakt than the current request', async () => {
    const db = seed()
    ;(outbox(db).attachments as Array<Record<string, unknown>>)[0].poa_id = 'rejected-old-poa'
    port.db = db
    const result = await processManualEmailOutbox()
    expect(port.sends).toHaveLength(0)
    expect(result.failed).toBe(1)
    expect(outbox(db).last_error_code).toBe('poa_attachment_mismatch')
  })
  it('stops a previously queued mail after a counterparty rejection was received', async () => {
    const db = seed()
    request(db).status = 'needs_review'
    request(db).metadata = { counterparty_reply: { requires_review: true } }
    port.db = db
    const result = await processManualEmailOutbox()
    expect(result.failed).toBe(1)
    expect(port.sends).toHaveLength(0)
    expect(outbox(db).last_error_code).toBe('counterparty_reply_requires_review')
  })

  for (const [label, poa] of [
    ['revoked', { revoked_at: '2026-10-02T00:00:00Z' }],
    ['expired valid_to', { valid_to: '2026-01-01' }],
    ['not yet valid', { valid_from: '2099-01-01' }],
    ['status revoked', { status: 'revoked' }],
    ['accepted in the future', { accepted_at: '2099-01-01T00:00:00Z' }],
    ['signed for metering only', { signed_scope_snapshot: ['meter_data'] }],
    ['limited by a legacy list', { signed_scope_snapshot: [], scope_summary: ['meter_data'] }],
    ['limited by legacy flags', { signed_scope_snapshot: [], scope_summary: { facility_information_lookup: false, supplier_switch: false } }],
    ['limited after an empty original', { signed_scope_snapshot: [], fullmakt_snapshot: { scopes: [] }, scope_summary: { scopes: ['meter_data'] } }],
    ['bound to another site', { site_id: 'site-2' }],
    ['bound to conflicting sites', { customer_site_id: 'site-2' }],
    ['bound to another customer', { customer_id: 'cu-2' }],
    ['missing a site', { site_id: null }],
    ['from conflicting sources', { source: 'admin', evidence_payload: { source: 'website_api' } }],
  ] as const) {
    it(`stops a queued mail when the POA is ${label}`, async () => {
      port.db = seed({ poa })
      const result = await processManualEmailOutbox()
      expect(port.sends).toHaveLength(0)
      expect(result.failed).toBe(1)
      expect(outbox(port.db as FakeDb)).toMatchObject({ status: 'failed', last_error_code: 'poa_not_valid', attempts: 1 })
      expect(request(port.db as FakeDb)).toMatchObject({ status: 'needs_review', dispatch_error_code: 'poa_not_valid' })
    })
  }
})

describe('#4 a DB guard rejection on claim is dead-lettered, not retried forever', () => {
  it('marks the row failed with attempts persisted and flags the request', async () => {
    const db = seed()
    db.hooks.push(({ table, next }) =>
      table === 'manual_email_outbox' && ['queued', 'sending'].includes(String(next.status))
        ? { code: '23514', message: 'manual_facility_outbox_requires_canonical_geographic_site_owner' }
        : null)
    port.db = db
    const first = await processManualEmailOutbox()
    expect(port.sends).toHaveLength(0)
    expect(first.failed).toBe(1)
    expect(outbox(db)).toMatchObject({ status: 'failed', attempts: 1, last_error_code: 'outbox_guard_rejected' })
    expect(request(db)).toMatchObject({ status: 'needs_review', dispatch_error_code: 'outbox_guard_rejected' })
    const second = await processManualEmailOutbox()
    expect(second.scanned).toBe(0)
  })

  it.each([false, true])('holds a provider timeout without trying to queue the PDF again (guard %s)', async guard => {
    const db = seed()
    port.db = db
    port.sendImpl = async () => {
      if (guard) db.hooks.push(({ table, next }) =>
        table === 'manual_email_outbox' && String(next.status) === 'queued'
          ? { code: '23514', message: 'manual_grid_owner_outbox_requires_verified_site_owner' }
          : null)
      throw new Error('provider timeout')
    }
    try {
      expect(await processManualEmailOutbox()).toMatchObject({ sent: 0, failed: 0, deliveryUncertain: 1 })
      expect(outbox(db)).toMatchObject({ status: 'delivery_uncertain', attempts: 1, last_error_code: 'delivery_uncertain',
        locked_by: null, next_attempt_at: null, attachments: [{ content: PDF }] })
      expect(db.writes.some(write => write.table === 'manual_email_outbox' && (write.payload as Record<string, unknown>).status === 'queued')).toBe(false)
      vi.setSystemTime(Date.now() + 16 * 60_000)
      expect(await processManualEmailOutbox()).toMatchObject({ scanned: 0 })
      expect(port.sends).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  it('dead-letters when re-queueing after a transient send error hits the guard', async () => {
    const db = seed()
    port.db = db
    port.sendImpl = async () => {
      db.hooks.push(({ table, next }) =>
        table === 'manual_email_outbox' && String(next.status) === 'queued'
          ? { code: '23514', message: 'manual_grid_owner_outbox_requires_verified_site_owner' }
          : null)
      throw new EmailProviderBeforeRequestError('transient failure before sending')
    }
    await processManualEmailOutbox()
    expect(outbox(db)).toMatchObject({ status: 'failed', attempts: 1, last_error_code: 'outbox_guard_rejected', locked_by: null })
    expect(request(db).status).toBe('needs_review')
  })

  it('a transient send error keeps the row retryable with the attempt persisted', async () => {
    const db = seed()
    port.db = db
    port.sendImpl = async () => { throw new EmailProviderBeforeRequestError('transient failure before sending') }
    await processManualEmailOutbox()
    expect(outbox(db)).toMatchObject({ status: 'queued', attempts: 1, last_error_code: 'send_retry', locked_by: null })
    expect((outbox(db).attachments as Array<Record<string, unknown>>)[0].content).toBe(PDF)
  })
})

describe('#11 / #18 successful send', () => {
  it('sets an explicit GX-FIR Message-ID, stores it on the row and purges the PDF content', async () => {
    const db = seed()
    port.db = db
    const result = await processManualEmailOutbox()
    expect(result.sent).toBe(1)
    const sent = port.sends[0]
    const header = (sent.headers as Record<string, string>)['Message-ID']
    expect(header).toBe(`<GX-FIR-${REQ.replace(/-/g, '').toUpperCase()}-${OUT.replace(/-/g, '').toUpperCase()}@gridex.example>`)
    expect((sent.attachments as Array<Record<string, unknown>>)[0].content).toBe(PDF)
    const row = outbox(db)
    expect(row.status).toBe('sent')
    expect((row.recipient_resolution as Record<string, unknown>).rfc_message_id).toBe(header.slice(1, -1).toLowerCase())
    const attachment = (row.attachments as Array<Record<string, unknown>>)[0]
    expect(attachment.content).toBeUndefined()
    expect(attachment).toMatchObject({ filename: 'fullmakt.pdf', size_bytes: Buffer.from(PDF, 'base64').length })
    expect(attachment.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(request(db).status).toBe('waiting_manual_response')
  })
})

describe('#14 recipient is re-resolved at send time', () => {
  it.each([
    ['platform_actor_routes', { message_family: 'PRODAT', communication_address: 'Gateway <anlaggning@owner.example>' }],
    ['communication_routes', { route_type: 'ediel_partner', target_email: 'anlaggning@owner.example' }],
    ['ediel_route_profiles', { message_family: 'UTILTS', receiver_email: 'anlaggning@owner.example' }],
  ] as const)('stoppar en köad fullmakt när mottagaren har blivit en teknisk Ediel-adress i %s', async (table, row) => {
    const db = seed()
    port.db = db
    db.tables[table] = [row]
    await processManualEmailOutbox()
    expect(port.sends).toHaveLength(0)
    expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: 'grid_owner_contact_missing' })
  })

  it('sends to the current verified contact and records the change', async () => {
    const db = seed({ contactEmail: 'ny-adress@owner.example' })
    port.db = db
    await processManualEmailOutbox()
    expect(port.sends[0].to).toBe('ny-adress@owner.example')
    expect(outbox(db)).toMatchObject({ to_email: 'ny-adress@owner.example', actual_recipient_email: 'ny-adress@owner.example', status: 'sent' })
    expect((outbox(db).recipient_resolution as Record<string, unknown>).recipient_changed_at_send).toMatchObject({
      previous_to_email: 'anlaggning@owner.example', current_to_email: 'ny-adress@owner.example',
    })
    expect(request(db)).toMatchObject({ recipient_email: 'ny-adress@owner.example', recipient_contact_channel_id: 'cc-1' })
  })

  it('stops the send when the contact was removed', async () => {
    const db = seed()
    db.tables.grid_owner_contact_channels[0].is_verified = false
    port.db = db
    await processManualEmailOutbox()
    expect(port.sends).toHaveLength(0)
    expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: 'grid_owner_contact_missing' })
  })
})

describe('#10 preview deployments never send or fail real grid-owner rows', () => {
  it('leaves the row queued when the environment is not production', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('NODE_ENV', 'production')
    const db = seed()
    port.db = db
    const result = await processManualEmailOutbox()
    expect(port.sends).toHaveLength(0)
    expect(result.skipped).toBe(1)
    expect(outbox(db)).toMatchObject({ status: 'queued', attempts: 0 })
  })
})

describe('25.31 bilagor läses bara för brev som skickas', () => {
  it('urvalet hämtar varken brev eller bilagor, och det låsta brevet skickas helt', async () => {
    const db = seed()
    const client = db.client as { from(table: string): { select(columns?: string): unknown; update(values: unknown): unknown } }
    const reads: string[] = []
    port.db = { client: { ...client, from: (table: string) => {
      const query = client.from(table)
      const select = query.select.bind(query)
      const update = query.update.bind(query)
      let claiming = false
      query.update = values => { claiming = true; return update(values) }
      // Svaret på låsningen är själva brevet. Allt annat som läses ur kön är urval.
      query.select = columns => { if (table === 'manual_email_outbox' && !claiming) reads.push(columns ?? '*'); return select(columns) }
      return query
    } } }
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1, errors: [] })
    expect(reads.length).toBeGreaterThan(0)
    for (const columns of reads) expect(columns).not.toMatch(/\*|attachments|body_/)
    expect(port.sends[0]).toMatchObject({ subject: 'S', html: '<p>x</p>', attachments: [{ filename: 'fullmakt.pdf', content: PDF }] })
  })
})

describe('AVT-077, AVT-078, AVT-081: bilaga och avsändare prövas när mejlet skickas', () => {
  const attachment = { filename: 'fullmakt.pdf', content: PDF, contentType: 'application/pdf', kind: 'power_of_attorney_archived_pdf' }
  const blocked = async (change: (db: FakeDb) => void, code: string) => {
    const db = seed(); port.db = db
    change(db)
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 0, failed: 1 })
    expect(port.sends).toHaveLength(0)
    expect(outbox(db)).toMatchObject({ status: 'failed', last_error_code: code })
  }
  it.each([
    ['ingen fullmakt', []],
    ['två fullmakter', [attachment, attachment]],
    ['en annan fil än den arkiverade', [{ ...attachment, content: Buffer.from('%PDF-1.4 annan').toString('base64') }]],
    ['en tom fil', [{ ...attachment, content: '' }]],
  ])('första utskicket med %s stoppas', async (_name, attachments) => {
    await blocked(db => { outbox(db).attachments = attachments }, 'poa_attachment_mismatch')
  })
  it('utan arkiverad kontrollsumma går bilagan inte att styrka', async () => {
    await blocked(db => { db.tables.powers_of_attorney[0].metadata = {} }, 'poa_attachment_mismatch')
  })
  it('en uppföljning skickas utan fullmakt, och stoppas om den har en', async () => {
    for (const [attachments, sent] of [[[], 1], [[attachment], 0]] as const) {
      const db = seed(); port.db = db; port.sends = []
      request(db).status = 'waiting_manual_response'
      Object.assign(outbox(db), { attachments, recipient_resolution: { ...(outbox(db).recipient_resolution as object), follow_up_kind: 'reminder' } })
      expect(await processManualEmailOutbox()).toMatchObject({ sent })
      expect(port.sends).toHaveLength(sent)
    }
  })
  it.each([
    ['inte längre verifierad', { is_verified: false }], ['avstängd', { is_active: false }], ['för testmiljön', { environment: 'test' }],
    ['ett annat bolags', { company_id: '99999999-9999-4999-8999-999999999999' }], ['bytt till en annan adress', { from_email: 'ny@gridex.example' }],
    ['bytt till en annan svarsadress', { reply_to_email: 'svar@gridex.example' }],
  ])('avsändaren är %s', async (_name, change) => {
    await blocked(db => { Object.assign(db.tables.manual_communication_mailboxes[0], change) }, 'manual_sender_not_approved')
  })
  it('bolagets egen verifierade brevlåda går bra', async () => {
    const db = seed(); port.db = db
    Object.assign(db.tables.manual_communication_mailboxes[0], { company_id: CO, from_email: 'OPS@gridex.example', reply_to_email: 'ops@gridex.example' })
    expect(await processManualEmailOutbox()).toMatchObject({ sent: 1 })
  })
})

it('leverantörens nej stoppar mejlet till nätägaren med skäl, medan ett avbrott förblir oklart', async () => {
  for (const [error, expected] of [
    [new EmailProviderRefusedError('x', 'mail_sender_not_approved'), { status: 'blocked_tenant_state', blocked_reason: 'mail_sender_not_approved', attempts: 0 }],
    [new Error('timeout'), { status: 'delivery_uncertain' }],
  ] as const) {
    const db = seed(); port.db = db; port.sends = []
    port.sendImpl = async () => { throw error }
    await processManualEmailOutbox(); await processManualEmailOutbox()
    expect(port.sends).toHaveLength(1)
    expect(outbox(db)).toMatchObject(expected)
  }
})

it.each([1, 2, 3])('behåller nätägarens mejl i kön om det gemensamma stoppet kommer vid kontroll %i', async check => {
  const db = seed()
  port.db = db
  const allowed = { allowed:true, reason_code:'ok', company_status:'active' }
  try {
    for (let n=1; n<check; n++) port.policy.mockResolvedValueOnce(allowed)
    port.policy.mockResolvedValue({ ...allowed, allowed:false, reason_code:'platform_outbound_paused' })
    await processManualEmailOutbox()
    await processManualEmailOutbox()
    expect(outbox(db)).toMatchObject({ status:'queued', attempts:0 })
    expect(port.sends).toHaveLength(0)
    port.policy.mockResolvedValue(allowed)
    await processManualEmailOutbox()
    await processManualEmailOutbox()
    expect(port.sends).toHaveLength(1)
    expect(outbox(db)).toMatchObject({ status:'sent' })
  } finally { port.policy.mockReset() }
})

it.each(['original', 'falsk uppföljning', 'trådsvar'])('kontrollerar bevis för manuellt byte vid %s', async mode => {
  const db = seed()
  port.db = db
  Object.assign(request(db), { request_type: 'supplier_switch_manual', channel: 'manual_email',
    status: mode === 'original' ? 'manual_email_queued' : 'waiting_manual_response',
    metadata: { channel_type: 'supplier_switch_manual' } })
  db.tables.grid_owner_contact_channels[0].channel_type = 'supplier_switch_manual'
  if (mode !== 'original') {
    const thread = '<' + ['thread', 'example.invalid'].join(String.fromCharCode(64)) + '>'
    Object.assign(outbox(db).recipient_resolution as object, { follow_up_kind: 'reply',
      mail_reply: { message_id: REQ, in_reply_to: thread, references: [thread] } })
    if (mode === 'trådsvar') {
      const key = 'mail-reply:' + OUT
      Object.assign(outbox(db), { idempotency_key: key, provider_idempotency_key: key, attachments: [] })
    }
  }
  await processManualEmailOutbox({ companyId: CO })
  expect(port.sends).toHaveLength(mode === 'trådsvar' ? 1 : 0)
  if (mode !== 'trådsvar') expect(outbox(db).last_error_code).toBe('manual_switch_changed')
})

it.each(['godkänd', 'första mejlet', 'ändrat register'])('kontrollerar utkast och ägarbeslut före nätägarens mejl – %s', async mode => {
  const db = seed()
  port.db = db
  const draft = { companyId: CO, customerId: 'cu-1', siteId: 'site-1', gridOwnerId: GO, contractId: 'contract',
    pointId: 'point', poaId: 'poa-1', start: '2027-03-01', binding: 'binding', addressHash: 'hash', facilityId: '735999000000000006' }
  Object.assign(request(db), { request_type: 'supplier_switch_manual', channel: 'manual_email', site_address_hash: draft.addressHash,
    metadata: { channel_type: 'supplier_switch_manual', switch_binding: draft.binding, switch_contract: draft.contractId, switch_point: draft.pointId } })
  Object.assign(db.tables.customer_sites[0], { customer_id: draft.customerId, address_hash: draft.addressHash, grid_owner_id: GO })
  Object.assign(outbox(db).recipient_resolution as object, { switch_binding: draft.binding })
  db.tables.grid_owner_contact_channels[0].channel_type = 'supplier_switch_manual'
  const check = vi.spyOn(switchDraft, 'switchMailDraft').mockResolvedValue(mode === 'ändrat register' ? null : draft)
  try {
    const allowed = { allowed: true, reason_code: 'ok', company_status: 'active' }
    if (mode === 'första mejlet') port.policy.mockResolvedValueOnce(allowed).mockResolvedValueOnce(allowed)
      .mockResolvedValue({ ...allowed, allowed: false, reason_code: 'first_mail_owner_consent_required' })
    await processManualEmailOutbox({ companyId: CO })
    expect(check).toHaveBeenCalledWith({ companyId: CO, customerId: 'cu-1', siteId: 'site-1', gridOwnerId: GO, contractId: 'contract', pointId: 'point' })
    if (mode === 'första mejlet') expect(outbox(db)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'first_mail_owner_consent_required' })
    if (mode === 'ändrat register') expect(outbox(db).last_error_code).toBe('manual_switch_changed')
    if (mode === 'godkänd') expect(outbox(db).status).toBe('sent')
    expect(port.sends).toHaveLength(mode === 'godkänd' ? 1 : 0)
  } finally { port.policy.mockReset(); check.mockRestore() }
})
