import { beforeEach, describe, expect, it, vi } from 'vitest'

// finding: OPS-1811-16 — a transient SMTP 4xx already requeued by SQL is not overwritten as
// failed or delivery_uncertain by the worker; a permanent 5xx still ends as failed.
const io = vi.hoisted(() => ({ get: vi.fn(), from: vi.fn(), rpc: vi.fn(), log: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: vi.fn() }))
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { SmtpPermanentRejectionError, SmtpTransientRefusalWaitError } from '@/lib/ediel/transport/outboundAttempt'

const at = '2026-10-30T12:00:00.000Z'
let queued: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(at))
  queued = { id: 'own-outbox', company_id: 'own-company', environment: 'test', ediel_message_id: 'own-message',
    status: 'sending', locked_by: 'own-worker', locked_at: at, current_send_attempt_id: 'own-attempt', attempts: 2 }
  io.from.mockImplementation((table: string) => {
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
      update: (value: Record<string, unknown>) => { patch = value; return q }, maybeSingle: async () => result() }
    return q
  })
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(io.log)
})

const send = () => sendOutboxItem({ actorUserId: 'own-worker', outboxItemId: 'own-outbox', workerId: 'own-worker', alreadyClaimed: true })

it('leaves the outbox row of a transient 4xx to the SQL requeue and reports the scheduled retry', async () => {
  const before = structuredClone(queued)
  io.get.mockImplementation(async () => { throw new SmtpTransientRefusalWaitError(450, '2026-10-30T12:01:00.000Z') })
  const result = await send()
  expect(result).toMatchObject({ status: 'blocked', error: 'ediel_smtp_transient_refusal_retry_wait' })
  expect(queued).toEqual(before)
})

it('still ends a permanent 5xx refusal as failed', async () => {
  io.get.mockImplementation(async () => { throw new SmtpPermanentRejectionError(550) })
  const result = await send()
  expect(result.status).toBe('failed')
  expect(queued).toMatchObject({ status: 'failed', locked_by: null })
})
