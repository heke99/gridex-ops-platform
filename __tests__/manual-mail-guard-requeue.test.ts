// Contract review 2026-12-17: AVT-084 (and the AVT-076 positive state check it must satisfy)
// Re-queue of an uncertain manual delivery needs a documented provider check,
// decision, actor and reason, keeps the previous attempt and restores the
// case to the state it had before the uncertain attempt.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { minimalPdf } from './helpers/minimalPdf'
import { prepareGridOwnerFullPoa } from './helpers/gridOwnerFullPoa'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  sends: [] as Array<Record<string, unknown>>,
  failProvider: false,
  logError: null as Error | null,
  logs: [] as Array<Record<string, unknown>>,
}))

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
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/email/withdrawalAcceptanceForAdmin', () => ({ reconcileWithdrawalAcceptanceForAdmin: async () => 'review_changed' }))
vi.mock('@/lib/email/emailOutbox', () => ({ requeueUncertainTenantEmail: async () => ({ ok: false, error: 'not used' }) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin-7' } } }) } }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({
  logAdminActionAndUsage: async (input: Record<string, unknown>) => {
    if (port.logError) throw port.logError
    port.logs.push(input)
  },
}))

import { processManualEmailOutbox, requeueUncertainManualEmail } from '@/lib/email/manualEmailOutbox'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { requeueUncertainEmailAction } from '@/app/admin/system-health/actions'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const REQ = '22222222-2222-4222-8222-222222222222'
const OUT = '33333333-3333-4333-8333-333333333333'
const GO = '44444444-4444-4444-8444-444444444444'
const PDF_BYTES = minimalPdf('arkiverad fullmakt')
const PDF = PDF_BYTES.toString('base64')
const SHA = createHash('sha256').update(PDF_BYTES).digest('hex')
const PATH = `companies/${CO}/customers/cu-1/powers-of-attorney/poa-1/fullmakt-${SHA}.pdf`
const POA: Row = {
  id: 'poa-1', company_id: CO, customer_id: 'cu-1', site_id: 'site-1', customer_site_id: 'site-1', status: 'signed',
  accepted_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null,
  signed_scope_snapshot: ['facility_information_lookup'], signer_name: 'Anna Kund', signer_identity_number: '199001011234',
  method: 'admin_recorded', source: 'admin', document_path: PATH, metadata: { document_archive: { path: PATH, sha256: SHA } },
}

function seed(): FakeDb {
  return prepareGridOwnerFullPoa(createFakeDb({
    manual_email_outbox: [{
      id: OUT, company_id: CO, request_id: REQ, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
      from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: 'S', body_html: '<p>x</p>', body_text: 'x',
      attachments: [{ filename: 'fullmakt.pdf', content: PDF, contentType: 'application/pdf', kind: 'power_of_attorney_archived_pdf', poa_id: 'poa-1',
        poa_document_path: PATH, poa_evidence_fingerprint: poaMailEvidenceFingerprint(POA), expected_sha256: SHA, size_bytes: PDF_BYTES.length }],
      status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
      attempts: 0, idempotency_key: 'manual-facility-request:key', provider_idempotency_key: 'manual-facility-request:key', updated_at: '2026-10-01T00:00:00.000Z',
      recipient_resolution: { resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example',
        sender_binding: { mailbox_id: 'mbx-1', channel_type: 'facility_information_request', from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', environment: 'production', agent_company_id: CO, agent_organization_number: '559999-9984' } },
    }],
    grid_owner_information_requests: [{
      id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', request_type: 'facility_identifier_lookup', status: 'manual_email_queued',
      grid_owner_id: GO, poa_id: 'poa-1', requires_poa: true, recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: 'cc-1',
      metadata: { channel_type: 'facility_information_request' },
    }],
    powers_of_attorney: [{ ...POA }],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    customer_sites: [{ id: 'site-1', company_id: CO, customer_id: 'cu-1' }],
    customers: [{ id: 'cu-1', company_id: CO }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    manual_communication_mailboxes: [{ id: 'mbx-1', company_id: null, mailbox_type: 'facility_information_request', environment: 'production', from_email: 'ops@gridex.example', reply_to_email: 'ops@gridex.example', is_active: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    metering_points: [], customer_contracts: [], ediel_mailboxes: [], audit_logs: [],
  }))
}

const outbox = (db: FakeDb) => db.tables.manual_email_outbox[0]
const request = (db: FakeDb) => db.tables.grid_owner_information_requests[0]

// Provider accepts, the local "sent" write fails: the row becomes delivery_uncertain.
async function makeUncertain(db: FakeDb) {
  db.hooks.push(({ table, next }) => table === 'manual_email_outbox' && next.status === 'sent' ? { code: '57014', message: 'synthetic timeout' } : null)
  await processManualEmailOutbox({ companyId: CO })
  db.hooks.length = 0
  expect(outbox(db).status).toBe('delivery_uncertain')
  expect(request(db).status).toBe('needs_review')
}

const decision = { checkResult: 'provider_reports_not_delivered', decision: 'requeue', reason: 'Resend-loggen visar studsat meddelande.' }

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.sends = []; port.logs = []; port.logError = null
})
afterEach(() => { vi.unstubAllEnvs() })

describe('AVT-084 documented re-queue of an uncertain delivery', () => {
  it('records check, decision, actor, reason and the previous attempt, restores the case and lets the worker send', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    const previousMessageId = outbox(db).provider_message_id
    const result = await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...decision })
    expect(result.ok).toBe(true)
    const history = (outbox(db).recipient_resolution as Row).requeue_history as Row[]
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ actor_user_id: 'admin-7', check_result: 'provider_reports_not_delivered', decision: 'requeue',
      reason: decision.reason, previous_attempt: { attempts: 1, provider_message_id: previousMessageId, last_error_code: 'delivery_uncertain' } })
    expect(outbox(db).status).toBe('queued')
    expect(request(db)).toMatchObject({ status: 'manual_email_queued', dispatch_error_code: null })
    port.sends = []
    expect((await processManualEmailOutbox({ companyId: CO })).sent).toBe(1)
    expect(request(db).status).toBe('waiting_manual_response')
  })
  it('refuses without a documented check, decision, actor or reason', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    for (const bad of [
      { ...decision, checkResult: '' }, { ...decision, checkResult: 'looks_fine' }, { ...decision, decision: '' },
      { ...decision, reason: 'kort' }, { ...decision, actorUserId: '' },
    ]) {
      const result = await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...bad })
      expect(result.ok).toBe(false)
    }
    expect(outbox(db).status).toBe('delivery_uncertain')
  })
  it('refuses "no record" when the provider returned a message id for the attempt', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    const result = await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...decision, checkResult: 'provider_has_no_record' })
    expect(result.ok).toBe(false)
    expect(outbox(db).status).toBe('delivery_uncertain')
  })
  it('refuses when the case changed after the uncertain attempt (reply, cancel) and keeps the row uncertain', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    request(db).status = 'cancelled'
    expect((await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...decision })).ok).toBe(false)
    expect(outbox(db).status).toBe('delivery_uncertain')
  })
  it('refuses a re-queue in the name of another company (tenant isolation)', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    expect((await requeueUncertainManualEmail({ outboxId: OUT, companyId: OTHER_CO, actorUserId: 'admin-7', ...decision })).ok).toBe(false)
    expect(outbox(db).status).toBe('delivery_uncertain')
  })
})

describe('AVT-083/084 log of an undone re-queue', () => {
  it('marks the decision as undone when the case changes during the re-queue, and keeps the row uncertain', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    db.hooks.push(({ table, next }) => {
      if (table === 'manual_email_outbox' && next.status === 'queued') request(db).metadata = { ...(request(db).metadata as Row), concurrent_reply: true }
      return null
    })
    const result = await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...decision })
    db.hooks.length = 0
    expect(result).toMatchObject({ ok: false })
    expect(outbox(db).status).toBe('delivery_uncertain')
    const history = (outbox(db).recipient_resolution as Row).requeue_history as Row[]
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ decision: 'requeue', actor_user_id: 'admin-7', undone: { reason: 'case_changed' } })
    expect(request(db).status).toBe('needs_review')
  })
  it('does not claim the re-queue was undone when the row could not be put back', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    db.hooks.push(({ table, next }) => {
      if (table === 'manual_email_outbox' && next.status === 'queued') request(db).metadata = { ...(request(db).metadata as Row), concurrent_reply: true }
      // The worker claimed the re-queued row before it could be put back.
      if (table === 'manual_email_outbox' && next.status === 'delivery_uncertain') return { code: '40001', message: 'synthetic conflict' }
      return null
    })
    const result = await requeueUncertainManualEmail({ outboxId: OUT, companyId: CO, actorUserId: 'admin-7', ...decision })
    db.hooks.length = 0
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).not.toMatch(/ångrats/)
    // The worker's final check stops the row: the case is not queued for sending.
    port.sends = []
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(outbox(db).status).toBe('failed')
  })
})

describe('AVT-084 admin action', () => {
  function form(fields: Record<string, string>) {
    const data = new FormData()
    for (const [key, value] of Object.entries({ outbox_id: OUT, outbox_kind: 'manual', company_id: CO, ...fields })) data.set(key, value)
    return data
  }
  it('passes the signed-in admin, check, decision and reason to the re-queue and logs them', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    await requeueUncertainEmailAction(form({ check_result: decision.checkResult, decision: 'requeue', reason: decision.reason }))
    expect(((outbox(db).recipient_resolution as Row).requeue_history as Row[])[0]).toMatchObject({ actor_user_id: 'admin-7' })
    expect(port.logs[0]).toMatchObject({ actorUserId: 'admin-7', companyId: CO, metadata: { check_result: decision.checkResult, reason: decision.reason } })
  })
  it('rejects a manual re-queue without the documented decision', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    await expect(requeueUncertainEmailAction(form({}))).rejects.toThrow()
    expect(outbox(db).status).toBe('delivery_uncertain')
  })
  it('reports a failing audit log instead of swallowing it', async () => {
    const db = seed(); port.db = db
    await makeUncertain(db)
    port.logError = new Error('audit down')
    await expect(requeueUncertainEmailAction(form({ check_result: decision.checkResult, decision: 'requeue', reason: decision.reason }))).rejects.toThrow(/adminloggen/)
    // The decision itself is already on the row.
    expect(((outbox(db).recipient_resolution as Row).requeue_history as Row[])).toHaveLength(1)
  })
})
