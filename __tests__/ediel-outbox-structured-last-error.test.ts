import { beforeEach, describe, expect, it, vi } from 'vitest'

// Fynd 023: the real worker catch path must persist a readable, bounded
// last_error for non-Error throwables (PostgREST error objects) without raw
// details/hint that may carry payload data.
const io = vi.hoisted(() => ({ get: vi.fn(), from: vi.fn(), rpc: vi.fn(), log: vi.fn(), sendSmtp: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.sendSmtp }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ fingerprint: 'fixture' }) }))
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'

const at = '2026-10-30T12:00:00.000Z'
let queued: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(at))
  queued = { id: 'own-outbox', company_id: 'own-company', environment: 'test', ediel_message_id: 'own-message',
    status: 'sending', locked_by: 'own-worker', locked_at: at, current_send_attempt_id: 'own-attempt', attempts: 2 }
  io.from.mockImplementation((table: string) => {
    if (table === 'ediel_send_locks') return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }
    if (table !== 'ediel_outbox') throw Error(`undeclared_table:${table}`)
    const filters: Array<[string, unknown]> = []
    let patch: Record<string, unknown> | null = null
    const result = () => {
      if (!filters.every(([key, value]) => (queued[key] ?? null) === value)) return { data: null, error: null }
      if (patch) Object.assign(queued, patch)
      return { data: structuredClone(queued), error: null }
    }
    const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
      is: (key: string, value: unknown) => { filters.push([key, value]); return q },
      update: (value: Record<string, unknown>) => { patch = value; return q }, maybeSingle: async () => result(),
      then: (resolve: (value: ReturnType<typeof result>) => void) => resolve(result()) }
    return q
  })
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(io.log)
})

describe('cancelled APERAK worker disposition', () => {
  beforeEach(() => {
    io.get.mockResolvedValue({ id: 'own-message', company_id: 'own-company', environment: 'test',
      direction: 'outbound', message_family: 'APERAK', status: 'queued' })
  })

  it('retires the active claim on a definite journal refusal', async () => {
    io.sendSmtp.mockRejectedValue({ code: 'GX104', message: 'ediel_transport_aperak_cancelled' })
    expect(await send()).toEqual({ status: 'blocked', error: 'ediel_transport_aperak_cancelled', messageId: null })
    expect(queued).toMatchObject({ status: 'superseded', last_error: 'ediel_transport_aperak_cancelled', attempts: 2,
      locked_at: null, locked_by: null, current_send_attempt_id: 'own-attempt' })
  })

  it('preserves a superseded row whose worker claim was still running', async () => {
    io.sendSmtp.mockImplementation(async () => {
      Object.assign(queued, { status: 'superseded', last_error: 'operator_superseded', locked_at: null, locked_by: null })
      throw { code: 'GX104', message: 'ediel_transport_aperak_cancelled' }
    })
    // The exact own disposition cannot be confirmed, so the claim loss is surfaced.
    await expect(send()).rejects.toThrow('ediel_outbox_claim_lost_before_status_update')
    expect(queued).toMatchObject({ status: 'superseded', last_error: 'operator_superseded', attempts: 2 })
  })

  it('preserves a replacement claim with a different attempt identity', async () => {
    io.sendSmtp.mockImplementation(async () => {
      Object.assign(queued, { locked_by: 'replacement-worker', current_send_attempt_id: 'replacement-attempt', last_error: null })
      throw { code: 'GX104', message: 'ediel_transport_aperak_cancelled' }
    })
    await expect(send()).rejects.toThrow('ediel_outbox_claim_lost_before_status_update')
    expect(queued).toMatchObject({ status: 'sending', locked_by: 'replacement-worker',
      current_send_attempt_id: 'replacement-attempt', last_error: null })
  })
})

const send = () => sendOutboxItem({ actorUserId: 'own-worker', outboxItemId: 'own-outbox', workerId: 'own-worker', alreadyClaimed: true })

// r4456: 12.6
it.each(['cancelled','queued'])('closes the own unsent PRODAT attempt when cancellation is observed from %s', async status => {
  const error='ediel_transport_prodat_cancelled'
  io.get.mockResolvedValue({ id:'own-message', company_id:'own-company', environment:'test',
    direction:'outbound', message_family:'PRODAT', message_code:'Z01', status })
  io.sendSmtp.mockRejectedValue({ code:'23514', message:error })
  expect(await send()).toEqual({status:'blocked',error,messageId:null})
  expect(io.sendSmtp).toHaveBeenCalledTimes(status==='cancelled'?0:1)
  expect(queued).toMatchObject({status:'superseded',locked_at:null,locked_by:null,attempts:2,current_send_attempt_id:'own-attempt',last_error:error})
})

async function failWith(thrown: unknown) {
  io.get.mockImplementation(async () => { throw thrown })
  const result = await send()
  expect(result.status).toBe('failed')
  expect(queued).toMatchObject({ status: 'failed', attempts: 2, locked_at: null, locked_by: null })
  expect('error' in result ? result.error : undefined).toBe(queued.last_error)
  return String(queued.last_error)
}

describe('sendOutboxItem structured last_error', () => {
  it('keeps PostgREST code and message instead of [object Object]', async () => {
    const lastError = await failWith({ code: 'PGRST116', message: 'Results contain 5 rows', details: null, hint: null })
    expect(lastError).toBe('PGRST116: Results contain 5 rows')
  })

  it('never copies raw details/hint payload data into last_error or logs', async () => {
    const lastError = await failWith({ code: '23514', message: 'check violation',
      details: "Failing row contains (UNB+UNOC:3+secret')", hint: "UNB+hint'" })
    expect(lastError).toBe('23514: check violation')
    expect(lastError).not.toContain('UNB+')
    expect(JSON.stringify(io.log.mock.calls)).not.toContain('UNB+')
  })

  it('bounds the message length', async () => {
    const lastError = await failWith({ code: 'X1', message: 'm'.repeat(2000) })
    expect(lastError.length).toBeLessThanOrEqual(520)
  })

  it('includes .code on Error instances', async () => {
    // A lost network connection is settled by the database, which stores the text it is given.
    io.rpc.mockImplementation(async (name: string, input: { p_error: string }) => {
      expect(name).toBe('gridex_retry_unsent_ediel_outbox_v1')
      Object.assign(queued, { status: 'failed', last_error: input.p_error, locked_by: null, locked_at: null })
      return { data: { state: 'failed', connection: false }, error: null }
    })
    expect(await failWith(Object.assign(new Error('boom'), { code: 'ECONNRESET' }))).toBe('ECONNRESET: boom')
  })

  it('keeps plain Error and string behaviour', async () => {
    expect(await failWith(new Error('plain'))).toBe('plain')
    queued = { ...queued, status: 'sending', locked_by: 'own-worker', locked_at: at }
    expect(await failWith('string_reason')).toBe('string_reason')
  })

  it('maps unknown values to unknown_error', async () => {
    expect(await failWith(42)).toBe('unknown_error')
    queued = { ...queued, status: 'sending', locked_by: 'own-worker', locked_at: at }
    expect(await failWith({ foo: 'bar' })).toBe('unknown_error')
  })
})

// r4456: 12.6
it('holds a historical send timestamp instead of closing a cancelled message as unsent',async()=>{
  io.get.mockResolvedValue({ id:'own-message', company_id:'own-company', environment:'test',
    direction:'outbound', message_family:'PRODAT', message_code:'Z01', status:'cancelled', message_sent_at:at })
  expect(await send()).toMatchObject({status:'blocked',error:'ediel_historical_transport_receipt_unavailable'})
  expect(queued.status).toBe('blocked')
  expect(io.sendSmtp).not.toHaveBeenCalled()
})
