// ediel-s4: SMTP-strypning per motpart vid utkorgens gräns
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const mocks = vi.hoisted(() => ({ send: vi.fn(), writes: [] as Array<Record<string, unknown>>, from: vi.fn(), get: vi.fn(), claimLost: false, lockedAt: null as string | null, filters: [] as Array<[string, unknown]> }))
// Steg 4: the per-counterparty throttle is proven in ediel-s4-smtp-throttle-retention; here it admits.
const throttle = vi.hoisted(() => ({ take: async (..._args: unknown[]): Promise<{ allowed: boolean; reason: string; retryAfterSeconds?: number }> => ({ allowed: true, reason: 'token' }) }))
vi.mock('@/lib/ediel/transport/smtpThrottle', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/ediel/transport/smtpThrottle')>()), takeEdielSmtpToken: (...args: unknown[]) => throttle.take(...args) }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: mocks.get }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: mocks.send }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: mocks.from } }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: vi.fn().mockResolvedValue({ ok: true }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: vi.fn() }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: vi.fn().mockResolvedValue({ allowed: true }) }))

beforeEach(() => {
    vi.clearAllMocks()
    mocks.writes.length = 0
    mocks.filters.length = 0
    mocks.claimLost = false
    mocks.lockedAt = new Date().toISOString()
    mocks.get.mockResolvedValue({ id: 'message1', company_id: 'company1', environment: 'test', direction: 'outbound', status: 'prepared' })
    mocks.from.mockImplementation((table) => {
      let writing = false
      const item = { id: 'outbox1', company_id: 'company1', environment: 'test', ediel_message_id: 'message1', status: 'sending', locked_by: 'worker1', locked_at: mocks.lockedAt, current_send_attempt_id: 'attempt1' }
      const result = () => ({ data: table === 'ediel_send_locks' ? [] : writing ? mocks.claimLost && mocks.writes.at(-1)?.status === 'delivery_uncertain' ? null : { id: 'outbox1' } : item, error: null })
      return { select: vi.fn().mockReturnThis(), eq: vi.fn(function(this: unknown, key, value) { mocks.filters.push([key, value]); return this }), limit: vi.fn().mockReturnThis(),
        update: vi.fn(function(this: unknown, payload) { writing = true; mocks.writes.push(payload); return this }),
        maybeSingle: vi.fn(() => Promise.resolve(result())), then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve) }
    })
  })
const send = () => sendOutboxItem({ actorUserId: 'actor1', outboxItemId: 'outbox1', alreadyClaimed: true, workerId: 'worker1', sendAttemptId: 'attempt1' })

describe('Steg 4: a throttled counterparty requeues before the provider', () => {
  it('only delays the claimed row when the bucket is empty: back to queued with a wait for this outbox row, never failed or dropped', async () => {
    const take = vi.fn(async (..._args: unknown[]) => ({ allowed: false, reason: 'ediel_smtp_throttled', retryAfterSeconds: 5 }))
    throttle.take = take
    try {
      // Under pressure the same row may be throttled many times; every time it stays in the queue.
      for (let round = 0; round < 25; round += 1) {
        expect(await send()).toEqual({ status: 'blocked', messageId: null, error: 'ediel_smtp_throttled' })
      }
      expect(mocks.send).not.toHaveBeenCalled()
      expect(mocks.writes).toHaveLength(25)
      for (const write of mocks.writes) expect(write).toMatchObject({ status: 'queued', last_error: 'ediel_smtp_throttled', locked_at: null, locked_by: null })
      expect(mocks.writes.some((write) => ['failed', 'blocked', 'superseded', 'delivery_uncertain'].includes(String(write.status)))).toBe(false)
      // The database records the short wait for exactly this outbox row.
      expect(take.mock.calls[0][1]).toEqual({ outboxId: 'outbox1' })
    } finally { throttle.take = async () => ({ allowed: true, reason: 'token' }) }
  })
  it('a message without a throttle scope is not requeued for ever: it continues to the ordinary checks', async () => {
    throttle.take = async () => { throw new Error('ediel_smtp_throttle_scope_missing') }
    mocks.send.mockRejectedValue(new Error('Kan inte skicka Ediel-meddelande utan receiver_email.'))
    try {
      expect((await send()).status).toBe('failed')
      expect(mocks.send).toHaveBeenCalledOnce()
      expect(mocks.writes.some((write) => write.status === 'queued')).toBe(false)
    } finally { throttle.take = async () => ({ allowed: true, reason: 'token' }) }
  })
  it.each([
    ['CONTRL', null], ['APERAK', null], ['UTILTS_ERR', null], ['UTILTS', 'ERR'],
  ])('never consults the bucket for a %s/%s receipt, even when the bucket RPC fails', async (family, code) => {
    mocks.get.mockResolvedValue({ id: 'message1', company_id: 'company1', environment: 'test', direction: 'outbound', status: 'prepared', message_family: family, message_code: code, receiver_ediel_id: null })
    const take = vi.fn(async () => { throw new Error('ediel_smtp_throttle_unavailable') })
    throttle.take = take
    mocks.send.mockRejectedValue(new Error('Certificate not usable'))
    try {
      expect((await send()).status).toBe('failed')
      expect(take).not.toHaveBeenCalled()
      expect(mocks.send).toHaveBeenCalledOnce()
      expect(mocks.writes.some((write) => write.status === 'queued')).toBe(false)
    } finally { throttle.take = async () => ({ allowed: true, reason: 'token' }) }
  })
  it('requeues an ordinary message when the bucket RPC fails', async () => {
    throttle.take = async () => { throw new Error('ediel_smtp_throttle_unavailable') }
    try {
      expect(await send()).toEqual({ status: 'blocked', messageId: null, error: 'ediel_smtp_throttle_unavailable' })
      expect(mocks.send).not.toHaveBeenCalled()
      expect(mocks.writes.at(-1)).toMatchObject({ status: 'queued', last_error: 'ediel_smtp_throttle_unavailable' })
    } finally { throttle.take = async () => ({ allowed: true, reason: 'token' }) }
  })
})

describe('SMTP uncertainty at the outbox boundary', () => {
  it.each([
    { code: 'ECONNECTION', command: 'CONN' },
    { code: 'ETIMEDOUT', command: 'CONN' },
    { code: 'ESOCKET', command: 'DATA' },
  ])('keeps ambiguous SMTP error %j for transport reconciliation', async (fields) => {
    mocks.send.mockRejectedValue(Object.assign(new Error('Connection lost'), fields))
    expect((await send()).status).toBe('delivery_uncertain')
    expect(mocks.writes.at(-1)?.status).toBe('delivery_uncertain')
  })
  it.each([
    { code: 'EMESSAGE', command: 'DATA', responseCode: 550 },
    { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450 },
    { code: 'EAUTH', command: 'AUTH PLAIN', responseCode: 535 },
    { code: 'EDNS', command: 'CONN' },
    { code: 'ESOCKET', command: 'CONN', syscall: 'connect' },
  ])('retains definite pre-submission/rejected error %j as failed', async (fields) => {
    mocks.send.mockRejectedValue(Object.assign(new Error('Not submitted'), fields))
    expect((await send()).status).toBe('failed')
  })
  it('retains an ordinary preflight failure as failed', async () => {
    mocks.send.mockRejectedValue(new Error('Certificate not usable'))
    expect((await send()).status).toBe('failed')
  })
  it('returns the retained SMTP ID and persists claim-scoped uncertainty when acceptance bookkeeping throws', async () => {
    mocks.send.mockRejectedValue(new SmtpDeliveryUncertainError(new Error('DB unavailable'), '<smtp1@example.test>'))
    expect(await send()).toMatchObject({ status: 'delivery_uncertain', messageId: '<smtp1@example.test>' })
    expect(mocks.writes.at(-1)).toMatchObject({status:'delivery_uncertain',last_error:expect.stringContaining('DB unavailable'),locked_at:null,locked_by:null})
    expect(mocks.filters.at(-1)).toEqual(['current_send_attempt_id','attempt1'])
  })
  it.each(['expired','missing','invalid','future'] as const)('blocks an unswept %s claim before any provider or queue effect',async kind => {
    mocks.lockedAt = kind === 'missing' ? null : kind === 'invalid' ? 'not-a-clock' : new Date(Date.now() + (kind === 'future' ? 1 : -1) * 3600000).toISOString()
    mocks.send.mockResolvedValue({messageId:'<must-not-send>'})
    const result = await send()
    expect(mocks.send).not.toHaveBeenCalled()
    expect(result).toMatchObject({status:'blocked'})
    expect(mocks.writes).toEqual([])
  })
  it('fails closed if the attempt fence rejects the uncertain-state write', async () => {
    mocks.claimLost = true
    mocks.send.mockRejectedValue(new SmtpDeliveryUncertainError(new Error('DB unavailable'), '<smtp1@example.test>'))
    const result = await send()
    expect(result).toMatchObject({ status: 'delivery_uncertain', messageId: '<smtp1@example.test>' })
    const error = 'error' in result ? result.error : undefined
    expect(error).toContain('delivery_uncertain_persistence_failed: ediel_outbox_claim_lost_before_status_update')
    expect(mocks.filters.at(-1)).toEqual(['current_send_attempt_id', 'attempt1'])
  })
})

describe('SmtpDeliveryUncertainError cause message', () => {
  it('keeps a bounded plain Supabase code without its message, details or hint', () => {
    const error = new SmtpDeliveryUncertainError({ code: '23505', message: 'duplicate key value', details: 'Key (id)=(secret-row)', hint: 'private' }, '<m@x>')
    expect(error.message).toBe('ediel_smtp_uncertain_cause:23505')
    expect(error.message).not.toMatch(/secret-row|private|object Object|duplicate key/)
    expect(new SmtpDeliveryUncertainError(new Error('plain')).message).toBe('plain')
    expect(new SmtpDeliveryUncertainError({ message: 'no code' }).message).toBe('ediel_smtp_uncertain_cause:unknown')
  })
  it.each(['23505', 'PGRST116', '42501', 'P0001'])('persists only the known code %s and retains delivery uncertainty', async (code) => {
    const cause = { code, message: 'synthetic-private-message', details: 'synthetic-private-details', hint: 'synthetic-private-hint' }
    const error = new SmtpDeliveryUncertainError(cause, '<synthetic@example.test>')
    mocks.send.mockRejectedValue(error)
    const result = await send()
    expect(result).toMatchObject({ status: 'delivery_uncertain', messageId: '<synthetic@example.test>', error: `ediel_smtp_uncertain_cause:${code}` })
    expect(mocks.writes.at(-1)?.last_error).toBe(`delivery_uncertain_after_smtp_send: ediel_smtp_uncertain_cause:${code}`)
    expect(mocks.writes.at(-1)?.last_error).not.toContain('synthetic-private')
    expect(mocks.filters.at(-1)).toEqual(['current_send_attempt_id', 'attempt1'])
    expect(error.cause).toBe(cause)
  })
  it.each([{ code: 'PRIVATE', message: 'private' }, { code: 23505 }, { message: 'private' }])('does not promote unknown plain-object fields', (cause) => {
    const error = new SmtpDeliveryUncertainError(cause)
    expect(error.message).toBe('ediel_smtp_uncertain_cause:unknown')
    expect(error.cause).toBe(cause)
  })
  it('never executes an accessor while observing the plain-object code', () => {
    let reads = 0
    const cause = Object.defineProperty({}, 'code', { get() { reads++; throw new Error('private') } })
    const error = new SmtpDeliveryUncertainError(cause)
    expect(error.message).toBe('ediel_smtp_uncertain_cause:unknown')
    expect(reads).toBe(0)
    expect(error.cause).toBe(cause)
  })
  it('preserves the uncertainty class when a hostile descriptor trap throws', () => {
    const cause = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('private') } })
    const error = new SmtpDeliveryUncertainError(cause)
    expect(error.message).toBe('ediel_smtp_uncertain_cause:unknown')
    expect(error.cause).toBe(cause)
    expect(error.code).toBe('ediel_delivery_uncertain')
  })
  it.each([Symbol('private'), { toString() { throw new Error('private') } }])('does not coerce a malformed Error.message', (message) => {
    const cause = Object.defineProperty(new Error(), 'message', { value: message })
    const error = new SmtpDeliveryUncertainError(cause, '<synthetic@example.test>')
    expect(error.message).toBe('ediel_smtp_uncertain_cause:unknown')
    expect(error.cause).toBe(cause)
    expect(error.smtpMessageId).toBe('<synthetic@example.test>')
    expect(error.code).toBe('ediel_delivery_uncertain')
  })
  it('persists only an enumerated static P0001 guard while preserving uncertainty', async () => {
    const tag = 'ediel_source_projection_owned_outbound_request_required'
    const cause = { code: 'P0001', message: tag, details: 'synthetic-private' }
    const error = new SmtpDeliveryUncertainError(cause, '<synthetic@example.test>')
    mocks.send.mockRejectedValue(error)
    expect(await send()).toMatchObject({ status: 'delivery_uncertain', messageId: '<synthetic@example.test>', error: `ediel_smtp_uncertain_cause:P0001:${tag}` })
    expect(mocks.writes.at(-1)?.last_error).toBe(`delivery_uncertain_after_smtp_send: ediel_smtp_uncertain_cause:P0001:${tag}`)
    expect(mocks.filters.at(-1)).toEqual(['current_send_attempt_id', 'attempt1'])
    expect(error.cause).toBe(cause)
  })
  it.each(['customer_anna_svensson', 'ediel_unknown_guard', 'ediel_source_projection_owned_outbound_request_required:private'])('keeps unlisted P0001 text %s private', message => {
    expect(new SmtpDeliveryUncertainError({ code: 'P0001', message }).message).toBe('ediel_smtp_uncertain_cause:P0001')
  })
  it.each(['23505', 'P0001'])('retains known code %s when the message descriptor is hostile', code => {
    let reads = 0
    const cause = new Proxy({ code }, { getOwnPropertyDescriptor(target, key) {
      if (key === 'message') { reads++; throw new Error('private') }
      return Reflect.getOwnPropertyDescriptor(target, key)
    } })
    const error = new SmtpDeliveryUncertainError(cause)
    expect(error.message).toBe(`ediel_smtp_uncertain_cause:${code}`)
    expect(reads).toBe(code === 'P0001' ? 1 : 0)
    expect(error.cause).toBe(cause)
  })
})
