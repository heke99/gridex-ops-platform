import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, sent: [] as Row[], mail: [] as Row[], markedSent: [] as Row[], failTable: '', providerError: false, tenantAllowed: true, resendTransport: 'current', resendChecks: [] as Row[], completeBeforeProviderError: false, commandCommitted: false, loseCommandReply: false, commandArgs: [] as Row[], commandError: '' }))

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let patch: Row | null = null
  let one = false
  const q = {
    select: () => q,
    update: (value: Row) => { patch = value; return q },
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return q },
    is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return q },
    lt: (key: string, value: string) => { filters.push(row => typeof row[key] === 'string' && String(row[key]) < value); return q },
    gt: (key: string, value: string) => { filters.push(row => typeof row[key] === 'string' && String(row[key]) > value); return q },
    in: (key: string, value: unknown[]) => { filters.push(row => value.includes(row[key])); return q },
    or: () => q, order: () => q, limit: () => q,
    maybeSingle: () => { one = true; return q },
    single: () => { one = true; return q },
    then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => {
      if (table === io.failTable) return Promise.resolve({ data: null, error: new Error('database unavailable') }).then(resolve, reject)
      const rows = (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
      if (patch) rows.forEach(row => Object.assign(row, patch))
      return Promise.resolve({ data: one ? (rows[0] ? { ...rows[0] } : null) : rows.map(row => ({ ...row })), error: null }).then(resolve, reject)
    },
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table), rpc: async (name: string, args: Row) => {
  // GDPR art. 18 check before transport (lib/gdpr/restriction.ts): not restricted here.
  if (name === 'gridex_customer_processing_restricted_v1') return { data: false, error: null }
  if (name === 'gridex_check_customer_email_resend_transport_v1') {
    io.resendChecks.push(args)
    if (io.resendTransport === 'recipient_not_current') io.tables.tenant_email_outbox[0].status = 'cancelled'
    return { data: io.resendTransport, error: null }
  }
  // v3 = the v2 command plus the frozen contract document (20261219770000); no template here.
  if (name !== 'gridex_queue_customer_contract_signature_command_v3') throw new Error('unexpected RPC')
  if (args.p_contract_document !== null || args.p_expected_contract_updated_at !== null) throw new Error('unexpected contract document')
  io.commandArgs.push(args)
  if (io.commandError) return { data: null, error: { message: io.commandError } }
  const mail = args.p_mail as Row | null
  if (!mail && !io.commandCommitted) return { data: null, error: null }
  if (mail) {
    io.mail.push(mail)
    Object.assign(io.tables.tenant_email_outbox[0], { html_body: mail.html, subject: mail.subject })
    io.markedSent.push({ p_request_id: 'request-a', p_company_id: 'company-a' })
    io.commandCommitted = true
    if (io.loseCommandReply) return { data: null, error: { message: 'synthetic_lost_command_reply' } }
  }
  return { data: { request: { ok: true, request_id: 'request-a', company_id: 'company-a', customer_id: 'customer-a', contract_id: 'contract-a',
    contract_number: 'C1', contract_name: 'Agreement', status: 'pending_signature', recipient_email: 'signer@example.invalid', expires_at: '2035-01-01T00:00:00Z',
    channel: 'internal', offer_reference: 'offer-a', contract_publication_version_id: 'publication-a', price_plan_version_id: 'price-a', legal_bundle_version_id: 'legal-a', contract_price_snapshot_id: 'snapshot-a' },
    communication_log_id: 'log-a', replayed: !mail, delivery_status: io.tables.tenant_email_outbox[0].status }, error: null }
} } }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
// The template step has its own tests (contract-template-send-flow.test.ts); this company has no published template.
vi.mock('@/lib/customer-contracts/contractTemplateSigning', async (original) => ({
  ...(await original<typeof import('@/lib/customer-contracts/contractTemplateSigning')>()),
  prepareContractTemplateDocument: async () => ({ status: 'no_template', reason: 'synthetic' }),
}))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({ companyEmailContext: async () => ({ name: 'Supplier', supportEmail: 'support@example.invalid' }) }))
// Native command is the persistence port. The actual app renderer and
// durable dispatcher run while provider transport stays in memory.
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: async () => ({ from: 'supplier@example.invalid', senderEmail: 'supplier@example.invalid', mode: 'platform' }),
  // The dispatch-time sender check has its own test (email-company-sender-per-company.test.ts).
  assertOutboxSenderAllowed: async () => undefined,
}))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplate: async () => ({
  id: 'template-a', template_key: 'contract.signature_requested', subject: 'Agreement', body_html: '<p><a href="{{portal_url}}">Signera</a></p>', language: 'sv',
}) }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: io.tenantAllowed, reason_code:'tenant_suspended',company_status:'suspended' }) }))
vi.mock('@/lib/email/communicationLogs', () => ({ markCommunicationFailed: async () => null, markCommunicationSent: async () => null }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: async () => undefined }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (input: Row) => {
  io.sent.push(input)
  if (io.completeBeforeProviderError) {
    Object.assign(io.tables.tenant_email_outbox[0], { status: 'sent', lock_token: null, provider_message_id: 'later-owner-receipt' })
  }
  if (io.providerError) throw new Error('connection lost after request')
  return { providerMessageId: 'provider-receipt', status: 'sent' }
} }) }))

import { processTenantEmailOutbox, sendContractSignatureEmailNow } from '@/lib/email/emailOutbox'
import { sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'

const scope = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', signatureRequestId: 'request-a', communicationLogId: 'log-a' }
const row = () => io.tables.tenant_email_outbox[0]

beforeEach(() => {
  io.sent = []; io.mail = []; io.markedSent = []; io.failTable = ''; io.providerError = false;io.tenantAllowed=true
  io.resendTransport = 'current'; io.resendChecks = []; io.completeBeforeProviderError = false
  io.commandCommitted = false; io.loseCommandReply = false; io.commandArgs = []; io.commandError = ''
  vi.stubGlobal('fetch', () => { throw Error('network_forbidden_signature_dispatch_fixture') })
  io.tables = {
    customer_contracts: [{ id: 'contract-a', company_id: 'company-a', customer_id: 'customer-a', contract_name: 'Agreement', contract_number: 'C1', status: 'pending_signature', signed_at: null }],
    tenant_email_outbox: [{ id: 'outbox-a', company_id: 'company-a', customer_id: 'customer-a', communication_log_id: 'log-a', email_type: 'contract.signature_requested',
      to_email: 'signer@example.invalid', from_email: 'supplier@example.invalid', subject: 'Agreement', html_body: '<p>Private signing link</p>', text_body: null,
      status: 'queued', attempts: 0, max_attempts: 5, next_attempt_at: null, provider_message_id: null,
      provider_idempotency_key: 'tenant-email:company-a:outbox-a', locked_at: null, lock_token: null }],
    communication_logs: [{ id: 'log-a', company_id: 'company-a', customer_id: 'customer-a', contract_id: 'contract-a', event_key: 'contract.signature_requested', status: 'queued',
      metadata: { signature_request_id: 'request-a', contract_id: 'contract-a' } }],
    customer_contract_signature_requests: [{ id: 'request-a', company_id: 'company-a', customer_id: 'customer-a', customer_contract_id: 'contract-a',
      recipient_email: 'signer@example.invalid', revoked_at: null, used_at: null, expires_at: '2035-01-01T00:00:00.000Z' }],
    customers: [{ id: 'customer-a', company_id: 'company-a', full_name: 'Synthetic signer', customer_number: 'S1' }],
    company_email_templates: [{ id: 'template-a', company_id: 'company-a', template_key: 'contract.signature_requested', language: 'sv' }],
  }
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('current signature-link delivery through the real durable outbox', () => {
  it('connects the real signing request and its queue acknowledgement to immediate delivery', async () => {
    const result = await sendOnlineContractSignatureRequest({ companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' })
    expect(result.deliveryStatus).toBe('sent')
    expect(io.sent).toHaveLength(1)
    expect(row().status).toBe('sent')
    expect(io.markedSent).toEqual([{ p_request_id: 'request-a', p_company_id: 'company-a' }])
  })

  it('reads the same receipt after losing the first commit response and leaves one ordinary cron dispatch', async () => {
    io.loseCommandReply = true
    const input = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' }
    await expect(sendOnlineContractSignatureRequest(input)).rejects.toThrow(/kunde inte bekräftas/)
    expect(io.sent).toHaveLength(0)
    const replay = await sendOnlineContractSignatureRequest(input)
    expect(replay.request.request_id).toBe('request-a')
    expect(replay.deliveryStatus).toBe('queued')
    expect(replay).not.toHaveProperty('signingUrl')
    expect(io.mail).toHaveLength(1)
    expect(io.sent).toHaveLength(0)
    await processTenantEmailOutbox({ companyId: 'company-a' })
    expect(io.sent).toHaveLength(1)
  })

  it('returns the original committed request and skips rendering and dispatch on an exact replay', async () => {
    const input = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' }
    const first = await sendOnlineContractSignatureRequest(input)
    const replay = await sendOnlineContractSignatureRequest(input)
    expect(replay.request).toEqual(first.request)
    expect(io.sent).toHaveLength(1)
    expect(io.mail).toHaveLength(1)
  })

  it('does not report provider success when the queued request has an uncertain delivery', async () => {
    io.providerError = true
    const result = await sendOnlineContractSignatureRequest({ companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' })
    expect(result.deliveryStatus).toBe('delivery_uncertain')
    expect(io.markedSent).toHaveLength(1) // Existing request acknowledgement is not a provider receipt.
    expect(row().status).toBe('delivery_uncertain')
  })

  it('puts the neutral signing origin into the actual outgoing signing template', async () => {
    vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://agreements.example.invalid')
    await sendOnlineContractSignatureRequest({ companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' })
    const link = new URL(String(io.mail[0].signing_url))
    expect(link.origin).toBe('https://agreements.example.invalid')
    expect(link.pathname).toMatch(/^\/sign\/contract\/[0-9a-f]{64}$/)
  })

  it('reports the actual tenant block without transport or a false processing status',async()=>{
    io.tenantAllowed=false
    const result=await sendContractSignatureEmailNow(scope)
    expect(result.status).toBe('blocked_tenant_state')
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('blocked_tenant_state')
  })

  it('dispatches the exact newly queued signature now, before any cron tick', async () => {
    const result = await sendContractSignatureEmailNow(scope)
    expect(result.status).toBe('sent')
    expect(row().status).toBe('sent')
    expect(row().provider_message_id).toBe('provider-receipt')
    expect(io.sent.map(mail => [mail.to, mail.idempotencyKey])).toEqual([['signer@example.invalid', 'tenant-email:company-a:outbox-a']])
  })

  it('keeps one provider attempt when the immediate dispatch and cron race', async () => {
    await Promise.all([sendContractSignatureEmailNow(scope), processTenantEmailOutbox()])
    expect(io.sent).toHaveLength(1)
    expect(row().status).toBe('sent')
  })

  it.each([
    ['revoked', { revoked_at: '2026-10-28T00:00:00Z' }],
    ['used', { used_at: '2026-10-28T00:00:00Z' }],
    ['expired', { expires_at: '2000-01-01T00:00:00Z' }],
    ['other tenant', { company_id: 'company-b' }],
    ['other customer', { customer_id: 'customer-b' }],
    ['other contract', { customer_contract_id: 'contract-b' }],
    ['other recipient', { recipient_email: 'other@example.invalid' }],
  ])('does not send a %s request when the cron reaches the already queued mail', async (_label, changes) => {
    Object.assign(io.tables.customer_contract_signature_requests[0], changes)
    const result = await processTenantEmailOutbox()
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('cancelled')
    expect(io.tables.communication_logs[0].status).toBe('cancelled')
    expect(result.skipped).toBe(1)
    expect(result.retried).toBe(0)
  })

  it('does not dispatch an otherwise valid row for a different caller tenant', async () => {
    await sendContractSignatureEmailNow({ ...scope, companyId: 'company-b' })
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('queued')
  })

  it('does not send a contract that has become signed since its link was queued', async () => {
    io.tables.customer_contracts[0].status = 'signed'
    await sendContractSignatureEmailNow(scope)
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('cancelled')
  })

  it('fails closed on request lookup failure without calling the provider', async () => {
    io.failTable = 'customer_contract_signature_requests'
    await processTenantEmailOutbox()
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('queued')
  })

  it('retains an uncertain provider attempt and never automatically sends it again', async () => {
    io.providerError = true
    const result = await sendContractSignatureEmailNow(scope)
    expect(result.status).toBe('delivery_uncertain')
    expect(row().status).toBe('delivery_uncertain')
    await sendContractSignatureEmailNow(scope)
    await processTenantEmailOutbox()
    expect(io.sent).toHaveLength(1)
    expect(row().provider_idempotency_key).toBe('tenant-email:company-a:outbox-a')
  })

  it('also retains uncertain signature sends started by the cron', async () => {
    io.providerError = true
    await processTenantEmailOutbox()
    expect(row().status).toBe('delivery_uncertain')
    await processTenantEmailOutbox()
    expect(io.sent).toHaveLength(1)
  })
})

describe('fullmakt validity chosen by staff (owner decision 2026-12-19)', () => {
  const input = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' }
  it('sends the validated choice with every command call, so the request is stored with it', async () => {
    await sendOnlineContractSignatureRequest({ ...input, poaValidity: { starts: 'on_signing', ends: 'months', months: '6' } })
    expect(io.commandArgs.length).toBeGreaterThan(0)
    for (const args of io.commandArgs) {
      expect(args.p_poa_validity).toEqual({ schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null,
        ends: 'months', months: 6, end_date: null })
    }
  })
  it('defaults to the signing day and 12 months and refuses an invalid choice before the database', async () => {
    await sendOnlineContractSignatureRequest(input)
    expect(io.commandArgs[0].p_poa_validity).toMatchObject({ starts: 'on_signing', months: 12 })
    io.commandArgs = []
    await expect(sendOnlineContractSignatureRequest({ ...input, poaValidity: { months: 40 } })).rejects.toThrow('Ange antal månader mellan 1 och 36.')
    expect(io.commandArgs).toEqual([])
  })
  it('shows a database validity refusal as a staff message', async () => {
    io.commandError = 'poa_validity_start_in_past'
    await expect(sendOnlineContractSignatureRequest(input)).rejects.toThrow('Startdatumet kan inte ligga bakåt i tiden.')
    expect(io.sent).toHaveLength(0)
  })
})

describe('customer-card resend through the durable outbox', () => {
  beforeEach(() => {
    Object.assign(row(), { email_type: 'contract.application_received', branding_snapshot: { customer_card_resend: true } })
  })

  it('authorizes the exact claim before a single provider call', async () => {
    const result = await processTenantEmailOutbox()
    expect(io.resendChecks).toEqual([{ p_company: 'company-a', p_outbox: 'outbox-a', p_lock_token: expect.any(String) }])
    expect(io.sent).toHaveLength(1)
    expect(result.sent).toBe(1)
    expect(row().status).toBe('sent')
  })

  it('does not call the provider for a cancelled recipient', async () => {
    io.resendTransport = 'recipient_not_current'
    const result = await processTenantEmailOutbox()
    expect(result.skipped).toBe(1)
    expect(io.sent).toHaveLength(0)
    expect(row().status).toBe('cancelled')
  })

  it('holds an uncertain provider attempt and preserves the fixed key on subsequent ticks', async () => {
    io.providerError = true
    await processTenantEmailOutbox()
    expect(row().status).toBe('delivery_uncertain')
    await processTenantEmailOutbox()
    expect(io.sent).toHaveLength(1)
    expect(row().provider_idempotency_key).toBe('tenant-email:company-a:outbox-a')
  })

  it('does not replace a completed claim after a stale provider attempt fails', async () => {
    io.providerError = true
    io.completeBeforeProviderError = true
    await processTenantEmailOutbox()
    expect(row().status).toBe('sent')
    expect(row().provider_message_id).toBe('later-owner-receipt')
  })
})
