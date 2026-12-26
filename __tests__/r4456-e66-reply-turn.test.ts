// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { queueDraftedE66Replies } from '@/lib/inbound-mail/queueDraftedE66Replies'

const io = vi.hoisted(() => ({ rpc: vi.fn(), queue: vi.fn(), message: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: io.queue }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/inbound-mail/continueE66PointDelivery', () => ({ E66_FILE_TURN_MS: 20_000 }))

const input = { environment: 'test' as const, actorUserId: randomUUID(), companyId: randomUUID(), mailboxIds: [randomUUID()] }
const sourceId = randomUUID()
const replies = Array.from({ length: 100 }, (_, i) => ({
  sourceId, companyId: input.companyId, family: i ? 'APERAK' : 'CONTRL', replyId: randomUUID(), contrlMissing: false,
}))

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  const pending = new Map(replies.map(row => [row.replyId, row]))
  io.rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'gridex_pending_e66_replies_v1') return { data: [...pending.values()] }
    if (name !== 'gridex_record_e66_reply_transport_v1' || args.p_reason !== null || !pending.delete(args.p_reply)) {
      throw new Error('test_unexpected_transport_record')
    }
    return { data: null }
  })
  io.message.mockReset().mockImplementation(async id => ({
    id, related_message_id: sourceId, company_id: input.companyId, environment: input.environment,
    direction: 'outbound', message_family: pending.get(id)?.family, ack_outcome: 'positive',
  }))
  io.queue.mockReset().mockImplementation(async () => vi.setSystemTime(Date.now() + 1_500))
})
afterEach(() => { vi.useRealTimers() })

it('slutför och bokför sista påbörjade svaret, lämnar övriga till nästa tur', async () => {
  expect(await queueDraftedE66Replies(input, false, 265_000)).toEqual([])
  expect(io.queue).toHaveBeenCalledTimes(14)
  expect(Date.now()).toBe(21_000)
  io.queue.mockResolvedValue(undefined)
  expect(await queueDraftedE66Replies(input, false, 265_000)).toEqual([])
  expect(io.queue.mock.calls.map(([args]) => args.message.id)).toEqual(replies.map(row => row.replyId))
})

it('tar hänsyn till tiden som redan förbrukats före sista varvet', async () => {
  vi.setSystemTime(262_000)
  expect(await queueDraftedE66Replies(input, false, 265_000)).toEqual([])
  expect(io.queue).toHaveBeenCalledTimes(2)
  expect(Date.now()).toBe(265_000)
  io.rpc.mockClear()
  expect(await queueDraftedE66Replies(input, false, 265_000)).toEqual([])
  expect(io.rpc).not.toHaveBeenCalled()
})
