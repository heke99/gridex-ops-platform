import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, sent: [] as Row[], mail: [] as Row[], commands: [] as Row[], markedSent: [] as Row[], failTable: '', providerError: false, tenantAllowed: true, resendTransport: 'current', resendChecks: [] as Row[], completeBeforeProviderError: false, commandCommitted: false, loseCommandReply: false, refusal: null as Row | null }))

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
  if (name !== 'gridex_queue_customer_contract_signature_command_v1') throw new Error('unexpected RPC')
  io.commands.push(args)
  const mail = args.p_mail as Row | null
  if (io.refusal) return { data: null, error: io.refusal }
  if (!mail && !io.commandCommitted) return { data: null, error: null }
  if (mail) {
    io.mail.push(mail)
    Object.assign(io.tables.tenant_email_outbox[0], { html_body: mail.html, subject: mail.subject })
    rememberProof(mail)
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
vi.mock('@/lib/website/customerApplicationCommunication', () => ({ companyEmailContext: async () => ({ name: 'Supplier', supportEmail: 'support@example.invalid' }) }))
// Native command is the persistence port. The actual app renderer and
// durable dispatcher run while provider transport stays in memory.
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: async () => ({ from: 'supplier@example.invalid', senderEmail: 'supplier@example.invalid', mode: 'platform' }) }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplate: async () => ({
  company_id:'company-a', is_active:true, updated_at:'synthetic-1', body_text:null, id: 'template-a', template_key: 'contract.signature_requested', subject: 'Agreement', body_html: '<p><a href="{{portal_url}}">Signera</a></p>', language: 'sv',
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

import { createHash } from 'node:crypto'
import { queueProof, serverPolicy } from '@/lib/customer-contracts/signingOrigin'
function rememberProof(mail:Row){
  const token=String(mail.signing_url).slice(-64)
  Object.assign(row(),{text_body:mail.text,subject:mail.subject,html_body:mail.html})
  Object.assign(io.tables.communication_logs[0],{subject:mail.subject,recipient_email:'signer@example.invalid',template_key:'contract.signature_requested',
    template_version:mail.template_version,metadata:{signature_request_id:'request-a',contract_id:'contract-a',template_snapshot:mail.template_snapshot}})
  Object.assign(io.tables.customer_contract_signature_requests[0],{token_hash:createHash('sha256').update(token).digest('hex'),
    metadata:{signature_command_log_id:'log-a',signature_command_outbox_id:'outbox-a'}})
}
beforeEach(() => {
  vi.stubEnv('PUBLIC_SIGNING_BASE_URL','https://fixture.example.invalid')
  io.commands = []; io.sent = []; io.mail = []; io.markedSent = []; io.failTable = ''; io.providerError = false;io.tenantAllowed=true
  io.resendTransport = 'current'; io.resendChecks = []; io.completeBeforeProviderError = false
  io.commandCommitted = false; io.loseCommandReply = false; io.refusal = null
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
    customers: [{ id: 'customer-a', company_id: 'company-a', full_name: 'Synthetic signer', customer_number: 'S1',
      normalized_email: 'signer@example.invalid', archived_at: null, anonymized_at: null, merged_into_customer_id: null }],
    company_email_templates: [{ id: 'template-a', company_id: 'company-a', template_key: 'contract.signature_requested', language: 'sv' }],
  }
  const url='https://fixture.example.invalid/sign/contract/'+'a'.repeat(64)
  const template={template_id:'template-a',template_key:'contract.signature_requested',language:'sv',updated_at:'synthetic-1',subject:'Agreement',body_html:'<p><a href="{{portal_url}}">Signera</a></p>',body_text:null}
  const mail={subject:'Agreement',html:'<p><a href="'+url+'">Signera</a></p>',text:'Signera'}
  const signing_origin=queueProof(scope,serverPolicy('company-a',template,template.updated_at),mail,url)
  rememberProof({...mail,signing_url:url,template_version:template.updated_at,template_snapshot:{...template,signing_origin}})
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

  it('visar databasens skäl på svenska när avtalet inte går att skicka, och inget går ut', async () => {
    io.refusal = { message: 'one_off_publication_refused', details: 'contract_version_not_publishable', hint: JSON.stringify([{ code: 'fixed_price_area_missing' }]) }
    const input = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', recipientEmail: 'signer@example.invalid', actorUserId: 'staff-a' }
    await expect(sendOnlineContractSignatureRequest(input)).rejects.toThrow('Det fasta priset saknas för kundens elområde.')
    Object.assign(io.tables.customer_contracts[0], { optional_fee_lines: [{ label: 'Extra' }], contract_offer_id: null })
    await expect(sendOnlineContractSignatureRequest(input)).rejects.toThrow('har egna tillägg')
    expect(io.sent).toHaveLength(0); expect(io.mail).toHaveLength(0)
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

describe('signature contact before the first command or replay', () => {
  const request = () => sendOnlineContractSignatureRequest({
    companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a',
    recipientEmail: '  SIGNER@Example.Invalid ', actorUserId: 'staff-a',
  })

  it('uses the normalized contact on both command calls and rechecks on concurrent retries', async () => {
    io.loseCommandReply = true
    await expect(request()).rejects.toThrow(/kunde inte bekräftas/)
    expect(io.mail).toHaveLength(1)
    expect(io.markedSent).toHaveLength(1)
    expect(io.sent).toHaveLength(0)
    const replays = await Promise.all([request(), request()])
    expect(replays.map(r => [r.request.request_id, r.deliveryStatus]))
      .toEqual([['request-a', 'queued'], ['request-a', 'queued']])
    expect(io.commands.map(c => [c.p_company_id, c.p_customer_id, c.p_recipient_email, c.p_mail === null]))
      .toEqual([true, false, true, true].map(empty => ['company-a', 'customer-a', 'signer@example.invalid', empty]))
    io.tables.customers[0].normalized_email = 'changed@example.invalid'
    await expect(request()).rejects.toThrow(/rätt kundkort/)
    expect(io.commands).toHaveLength(4)
    expect(io.mail).toHaveLength(1)
    expect(io.markedSent).toHaveLength(1)
    expect(io.sent).toHaveLength(0)
  })

  it.each([
    { label: 'missing', change: null },
    { label: 'other tenant', change: { company_id: 'company-b' } },
    { label: 'other customer', change: { id: 'customer-b' } },
    { label: 'missing contact', change: { normalized_email: null } },
    { label: 'changed contact', change: { normalized_email: 'other@example.invalid' } },
    { label: 'archived', change: { archived_at: '2026-01-02T00:00:00Z' } },
    { label: 'anonymized', change: { anonymized_at: '2026-01-02T00:00:00Z' } },
    { label: 'merged', change: { merged_into_customer_id: 'customer-z' } },
    { label: 'lookup failed', change: {}, lookupError: true },
  ])('stops both clicks before the command when the contact is $label', async entry => {
    const current = io.tables.customers[0]
    io.tables.customers = [
      ...(entry.change ? [{ ...current, ...entry.change }] : []),
      { ...current, id: 'customer-z' },
      { ...current, id: 'other-tenant-customer', company_id: 'company-b' },
    ]
    if (entry.lookupError) io.failTable = 'customers'
    const before = structuredClone(row())
    const attempts = await Promise.allSettled([request(), request()])
    for (const attempt of attempts) {
      expect(attempt.status).toBe('rejected')
      if (attempt.status === 'rejected') expect(attempt.reason.message).toMatch(/rätt kundkort/)
    }
    expect(io.commands).toEqual([])
    expect(io.mail).toEqual([])
    expect(io.markedSent).toEqual([])
    expect(io.sent).toEqual([])
    expect(row()).toEqual(before)
  })
})

describe('signing link proof at dispatch',()=>{
  it.each([
    ['missing snapshot',()=>{delete (io.tables.communication_logs[0].metadata as Row).template_snapshot}],
    ['changed template version',()=>{io.tables.communication_logs[0].template_version='old'}],
    ['changed snapshot',()=>{((io.tables.communication_logs[0].metadata as Row).template_snapshot as Row).subject='changed'}],
    ['changed origin',()=>{vi.stubEnv('PUBLIC_SIGNING_BASE_URL','https://changed.example.invalid')}],
    ['changed customer contact',()=>{io.tables.customers[0].normalized_email='other@example.invalid'}],
    ['wrong log',()=>{(io.tables.customer_contract_signature_requests[0].metadata as Row).signature_command_log_id='other'}],
    ['wrong queue id',()=>{(io.tables.customer_contract_signature_requests[0].metadata as Row).signature_command_outbox_id='other'}],
    ['changed token hash',()=>{io.tables.customer_contract_signature_requests[0].token_hash='b'.repeat(64)}],
    ['changed recipient',()=>{io.tables.communication_logs[0].recipient_email='other@example.invalid'}],
    ['changed content',()=>{row().html_body+=' revised'}],
    ['added link',()=>{row().html_body+='<a href="https://other.invalid">Link</a>'}],
    ['added attachment',()=>{row().attachments=[{filename:'extra.csv',content:'Zg=='}]}]
  ] as const)('holds immediate and scheduled delivery on %s',async(_name,modify)=>{
    modify()
    await Promise.allSettled([sendContractSignatureEmailNow(scope),processTenantEmailOutbox()])
    expect(io.sent).toHaveLength(0)
    expect(row().status).not.toBe('sent')
  })
  it('skickar länken till ett företag även när avtalet kräver fullmakt, men inte för ett äldre utkast',async()=>{
    const send=()=>sendOnlineContractSignatureRequest({...scope,recipientEmail:'signer@example.invalid',actorUserId:'staff-a'})
    io.tables.customers[0].customer_type='business'
    // Ett äldre utkast saknar villkorsversion. Det är inte samma sak som att fullmakt krävs.
    const old=await send().catch(error=>error as Error)
    expect((old as Error).message).toContain('Avtalsutkastet är äldre')
    expect((old as Error).message).not.toContain('firmatecknare')
    io.tables.customer_contracts[0].contract_product_version_id='product-a'
    expect(io.mail).toHaveLength(0)
    // Ägarbeslut 2026-12-31: undertecknaren intygar sin rätt på signeringssidan. Databasen kräver intyget vid signeringen.
    io.tables.contract_product_versions=[{id:'product-a',power_of_attorney_required:true}]
    expect((await send()).deliveryStatus).toBe('sent')
  })
  it('refuses insecure fallback before saving template bytes',async()=>{
    vi.stubEnv('PUBLIC_SIGNING_BASE_URL','')
    vi.stubEnv('NEXT_PUBLIC_APP_URL','http://example.invalid')
    await expect(sendOnlineContractSignatureRequest({...scope,recipientEmail:'signer@example.invalid',actorUserId:'staff-a'})).rejects.toThrow('public_signing_origin_invalid')
    expect(io.mail).toHaveLength(0)
    expect(io.sent).toHaveLength(0)
  })
})
