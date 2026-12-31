// OPS-046, OPS-047, OPS-087, OPS-089 och PROD-179. Mejlköernas verkliga kod mot en databas i minnet.
// Inget skickas: leverantören är ett minne. Bara påhittade uppgifter.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RestMemory, Row } from './fixtures/rest-memory-write'

const io = vi.hoisted(() => ({
  db: null as unknown as RestMemory, sent: [] as Row[],
  decide: (() => ({ allowed: true })) as (company: string) => unknown,
  sender: { from: 'Bolaget <avtal@example.invalid>', replyTo: undefined as string | undefined }, senderError: null as Error | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { restMemory, restMemoryClient } = await import('./fixtures/rest-memory-write')
  io.db = restMemory()
  return { supabaseService: restMemoryClient(io.db) }
})
vi.mock('@/lib/platform/schemaReadiness', async original => ({ ...await original<object>(), assertPlatformSchemaReady: vi.fn() }))
vi.mock('@/lib/tenant/operationPolicy', async original => ({ ...await original<object>(), getTenantOperationDecision: async (company: string) => io.decide(company) }))
vi.mock('@/lib/gdpr/restriction', async original => ({ ...await original<object>(), isCustomerProcessingRestricted: async () => false, isOutboundItemProcessingRestricted: async () => false }))
vi.mock('@/lib/email/companyEmailSettings', async original => ({ ...await original<object>(), getEffectiveSender: async () => { if (io.senderError) throw io.senderError; return io.sender } }))
// Länkens bevis prövas i signature-email-dispatch. Här nekas en gammal adress, som i den riktiga kontrollen.
vi.mock('@/lib/customer-contracts/signatureEvidence', () => ({ requireSignatureEvidence: async (mail: { html_body: string }) => {
  if (mail.html_body.includes('gammal.example.invalid')) throw new Error('signature_origin_unconfirmed')
} }))
vi.mock('@/lib/email/communicationLogs', async original => ({ ...await original<object>(), markCommunicationSent: async () => null, markCommunicationFailed: async () => null }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: vi.fn() }))
vi.mock('@/lib/email/providers', async original => ({ ...await original<object>(), getEmailProvider: () => ({
  sendEmail: async (input: Row) => { io.sent.push(input); return { status: 'sent', providerMessageId: `kvitto-${io.sent.length}` } },
}) }))

const { processManualEmailOutbox } = await import('@/lib/email/manualEmailOutbox')
const { processTenantEmailOutbox } = await import('@/lib/email/emailOutbox')

const uuid = (group: number, n: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uuid(1, 1), B = uuid(1, 2)
const at = (n: number) => new Date(Date.parse('2026-11-01T00:00:00Z') + n * 1000).toISOString()
const past = '2026-11-01T00:00:00.000Z'

beforeEach(() => {
  io.db.tables = {}
  io.db.errors = {}
  io.db.requests = []
  io.db.rpc = {}
  io.sent = []
  io.decide = () => ({ allowed: true, company_status: 'active' })
  io.sender = { from: 'Bolaget <avtal@example.invalid>', replyTo: undefined }
  io.senderError = null
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ops.example.test')
})

describe('manuella mejl', () => {
  // Raden saknar mottagare. Den når låset men aldrig leverantören.
  const row = (company: string, n: number): Row => ({
    id: uuid(company === A ? 2 : 3, n), company_id: company, request_id: null, status: 'queued', external_delivery: true, attempts: 0,
    recipient_resolution: {}, queued_at: at(n), next_attempt_at: past, attachments: [], locked_at: null, locked_by: null, to_email: null,
  })
  const claims = () => io.db.requests.filter(request => request.method === 'PATCH' && request.url.searchParams.get('status') === 'eq.queued')

  it.each([249, 250, 1000])('OPS-047: %i stoppade mejl hos ett bolag håller inte tillbaka nästa bolag', async count => {
    io.decide = company => company === A ? { allowed: false, reason_code: 'tenant_paused', company_status: 'paused' } : { allowed: true }
    io.db.tables.manual_email_outbox = [...Array.from({ length: count }, (_, i) => row(A, i + 1)), row(B, 5000)]
    const result = await processManualEmailOutbox({ limit: 25 })
    expect(result.claimed).toBe(1)
    // Motprov: det stoppade bolagets mejl är orörda och inget av dem låstes.
    expect(io.db.tables.manual_email_outbox.filter(item => item.company_id === A).every(item => item.status === 'queued' && item.locked_at === null && item.attempts === 0)).toBe(true)
    expect(io.sent).toEqual([])
  })
  it('OPS-047 motprov: är alla bolag stoppade avslutas körningen utan lås', async () => {
    io.decide = () => ({ allowed: false, reason_code: 'tenant_paused', company_status: 'paused' })
    io.db.tables.manual_email_outbox = Array.from({ length: 300 }, (_, i) => row(A, i + 1))
    expect((await processManualEmailOutbox({ limit: 25 })).claimed).toBe(0)
    expect(claims()).toHaveLength(0)
  })
  it('OPS-046: ett mejl som en annan körning har skjutit upp tas inte före sin väntetid', async () => {
    io.db.tables.manual_email_outbox = [row(A, 1)]
    io.decide = () => {
      Object.assign(io.db.tables.manual_email_outbox[0], { attempts: 1, next_attempt_at: new Date(Date.now() + 600_000).toISOString() })
      return { allowed: true }
    }
    const result = await processManualEmailOutbox({ limit: 25 })
    expect(result).toMatchObject({ claimed: 0, skipped: 1 })
    expect(io.db.tables.manual_email_outbox[0]).toMatchObject({ status: 'queued', attempts: 1 })
  })
  it('OPS-046 motprov: ett förfallet mejl tas som vanligt', async () => {
    io.db.tables.manual_email_outbox = [row(A, 1)]
    expect((await processManualEmailOutbox({ limit: 25 })).claimed).toBe(1)
  })
})

describe('vanliga mejlkön', () => {
  const mail = (company: string, n: number, extra: Row = {}): Row => ({
    id: uuid(company === A ? 4 : 5, n), company_id: company, customer_id: null, customer_case_id: null, communication_log_id: null, email_type: 'test.notice',
    to_email: 'kund@example.invalid', from_email: 'Bolaget <avtal@example.invalid>', reply_to_email: null, subject: 'Hej', html_body: '<p>Hej</p>', text_body: null,
    status: 'queued', attempts: 0, max_attempts: 5, next_attempt_at: past, dead_letter_at: null, last_error: null, failure_reason: null, branding_snapshot: {},
    attachments: [{ filename: 'a.pdf', content: 'QUJD'.repeat(25_000), contentType: 'application/pdf' }], provider_idempotency_key: `nyckel-${company}-${n}`,
    locked_at: null, locked_by: null, lock_token: null, created_at: at(n), updated_at: at(n), delivery_uncertain_at: null, provider_message_id: null, sent_at: null, ...extra,
  })

  it('OPS-089: ett fel i ett bolags kontroll stoppar inte de andra bolagen', async () => {
    io.decide = company => { if (company === A) throw new Error('tillfälligt databasfel'); return { allowed: true } }
    io.db.tables.tenant_email_outbox = [mail(A, 1), mail(B, 2), mail(B, 3)]
    const result = await processTenantEmailOutbox({ limit: 25 })
    expect(result).toMatchObject({ sent: 2, skipped: 1 })
    expect(io.sent).toHaveLength(2)
    expect(result.errors).toEqual([{ id: uuid(4, 1), error: 'tillfälligt databasfel' }])
    // Bolagets eget mejl är oskickat, har orsaken sparad och väntar utan att ett försök räknas.
    const own = io.db.tables.tenant_email_outbox[0]
    expect(own).toMatchObject({ status: 'queued', attempts: 0, last_error: 'tillfälligt databasfel' })
    expect(Date.parse(String(own.next_attempt_at))).toBeGreaterThan(Date.now())
  })
  it('OPS-089 motprov: ett fullständigt avbrott syns som fel och inget skickas', async () => {
    io.decide = () => { throw new Error('databasen svarar inte') }
    io.db.tables.tenant_email_outbox = [mail(A, 1), mail(B, 2)]
    await expect(processTenantEmailOutbox({ limit: 25 })).rejects.toThrow('databasen svarar inte')
    expect(io.sent).toEqual([])
  })
  it('OPS-089 motprov: ett pausat bolag får fortfarande inget skickat', async () => {
    io.decide = company => company === A ? { allowed: false, reason_code: 'tenant_paused', company_status: 'paused' } : { allowed: true }
    io.db.tables.tenant_email_outbox = [mail(A, 1), mail(B, 2)]
    expect(await processTenantEmailOutbox({ limit: 25 })).toMatchObject({ sent: 1 })
    expect(io.db.tables.tenant_email_outbox[0].status).toBe('blocked_tenant_state')
  })
  it('OPS-087: bilagan läses en gång per mejl och följer med oförändrad', async () => {
    io.db.tables.tenant_email_outbox = Array.from({ length: 10 }, (_, i) => mail(B, i + 1))
    expect(await processTenantEmailOutbox({ limit: 25 })).toMatchObject({ sent: 10 })
    const read = io.db.requests.filter(request => request.name === 'tenant_email_outbox').reduce((sum, request) => sum + request.bytes, 0)
    expect(read).toBeLessThan(10 * 100_000 * 1.2)
    expect((io.sent[0].attachments as Row[])[0]).toMatchObject({ filename: 'a.pdf', content: 'QUJD'.repeat(25_000) })
  })

  describe('PROD-179: köat signeringsmejl', () => {
    const CUSTOMER = uuid(6, 1), CONTRACT = uuid(7, 1), REQUEST = uuid(8, 1), LOG = uuid(9, 1)
    const queue = (link: string) => {
      io.db.tables.tenant_email_outbox = [mail(A, 1, { email_type: 'contract.signature_requested', customer_id: CUSTOMER, communication_log_id: LOG, attachments: [],
        html_body: `<a href="${link}">Signera</a>` })]
      io.db.tables.communication_logs = [{ id: LOG, company_id: A, customer_id: CUSTOMER, contract_id: CONTRACT, event_key: 'contract.signature_requested', status: 'queued', metadata: { signature_request_id: REQUEST } }]
      io.db.tables.customer_contract_signature_requests = [{ id: REQUEST, company_id: A, customer_id: CUSTOMER, customer_contract_id: CONTRACT, recipient_email: 'kund@example.invalid', revoked_at: null, used_at: null, expires_at: '2035-01-01T00:00:00Z' }]
      io.db.tables.customer_contracts = [{ id: CONTRACT, company_id: A, customer_id: CUSTOMER, status: 'pending_signature', signed_at: null, contract_number: 'AVT-7' }]
    }
    const link = async () => `${(await import('@/lib/auth/urls')).getBaseAppUrl('signing')}/sign/contract/token`

    it('använder bolagets nuvarande avsändare', async () => {
      queue(await link())
      io.sender = { from: 'Nytt namn <ny@example.invalid>', replyTo: 'svar@example.invalid' }
      expect(await processTenantEmailOutbox({ limit: 5 })).toMatchObject({ sent: 1 })
      expect(io.sent[0]).toMatchObject({ from: 'Nytt namn <ny@example.invalid>', replyTo: 'svar@example.invalid' })
      expect(io.db.tables.tenant_email_outbox[0]).toMatchObject({ from_email: 'Nytt namn <ny@example.invalid>', status: 'sent' })
    })
    it('skickar inget när avsändaren är avstängd', async () => {
      queue(await link())
      io.senderError = new Error('Avsändaren är avstängd.')
      expect(await processTenantEmailOutbox({ limit: 5 })).toMatchObject({ sent: 0, retried: 1 })
      expect(io.sent).toEqual([])
      expect(io.db.tables.tenant_email_outbox[0].last_error).toBe('Avsändaren är avstängd.')
    })
    it('skickar inte en länk till en adress som inte längre används', async () => {
      queue('https://gammal.example.invalid/sign/contract/token')
      expect(await processTenantEmailOutbox({ limit: 5 })).toMatchObject({ sent: 0, skipped: 1 })
      expect(io.sent).toEqual([])
      expect(io.db.tables.tenant_email_outbox[0]).toMatchObject({ status: 'cancelled', failure_reason: 'signature_link_address_outdated' })
      expect(io.db.tables.customer_data_tasks).toEqual([expect.objectContaining({ company_id: A, customer_id: CUSTOMER, status: 'open', description: expect.stringMatching(/AVT-7.*Skicka en ny signeringslänk/) })])
    })
    it('motprov: en återkallad begäran avbryts med den vanliga orsaken och ger ingen uppgift', async () => {
      queue('https://gammal.example.invalid/sign/contract/token')
      io.db.tables.customer_contract_signature_requests[0].revoked_at = past
      expect(await processTenantEmailOutbox({ limit: 5 })).toMatchObject({ sent: 0, skipped: 1 })
      expect(io.db.tables.tenant_email_outbox[0]).toMatchObject({ status: 'cancelled', failure_reason: 'signature_request_no_longer_current' })
      expect(io.db.tables.customer_data_tasks ?? []).toEqual([])
    })
    it('motprov: oförändrad avsändare och länk skickas som köat', async () => {
      queue(await link())
      expect(await processTenantEmailOutbox({ limit: 5 })).toMatchObject({ sent: 1 })
      expect(io.sent[0].from).toBe('Bolaget <avtal@example.invalid>')
    })
  })
})
