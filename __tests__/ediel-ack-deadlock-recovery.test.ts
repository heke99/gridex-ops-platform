import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { persistAtomicOutboundAck } from '@/lib/ediel/core/atomicAckPersistence'

const io = vi.hoisted(() => ({ insert: vi.fn(), event: vi.fn(), rpc: vi.fn(), existing: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/core/productionGuards', () => ({ assertNoTgtLeakageInProductionInput: vi.fn() }))
vi.mock('@/lib/ediel/core/ackPolicy', () => ({ assertProtectedProdatScopeReceipt: vi.fn() }))
vi.mock('@/lib/ediel/core/headerEditionReview', () => ({ reviewHeaderEdition: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: io.rpc,
  from(name: string) {
    if (name !== 'ediel_outbox') throw Error('unexpected relation')
    return {
      select: () => ({ eq() { return this }, limit: async () => ({ data: [], error: null }), maybeSingle: io.existing }),
      upsert: (row: unknown, opts: unknown) => ({ select: () => ({ maybeSingle: () => io.insert(row, opts) }) }),
    }
  },
} }))

const message = { id: 'ack', environment: 'test', company_id: 'a', message_family: 'APERAK',
  related_message_id: 'original', route_profile_id: 'p' } as EdielMessageRow
const request = { actorUserId: 'admin', message, queueOnlyIfInserted: true, status: 'queued' as const }
const abort = { status: 500, data: null, error: { code: '40P01' } }
const sourceMessage = { id: 'original', direction: 'inbound', environment: 'test', company_id: 'a',
  raw_payload: 'synthetic', message_family: 'PRODAT' } as EdielMessageRow
const persist = (checkTime = () => {}) => persistAtomicOutboundAck(
  { rawPayload: 'synthetic' } as Parameters<typeof persistAtomicOutboundAck>[0],
  { sourceMessage, actorUserId: 'admin', companyId: 'a', environment: 'test', ackFamily: 'APERAK',
    sequenceField: null, sequenceValue: null, outcome: 'negative', checkTime })
beforeEach(() => { vi.resetAllMocks() })

it('reuses the same key and queue time, and journals only the successful insert', async () => {
  io.insert.mockResolvedValueOnce(abort).mockImplementationOnce(async row => ({ data: { ...row, id: 'one' }, error: null }))
  expect(await createOutboxItem(request)).toMatchObject({ id: 'one', company_id: 'a', lock_key: 'a:test:ack:ack' })
  expect(io.insert).toHaveBeenCalledTimes(2)
  expect(io.insert.mock.calls[0]).toEqual(io.insert.mock.calls[1])
  expect(io.insert.mock.calls[1][1]).toEqual({ onConflict: 'lock_key', ignoreDuplicates: true })
  expect(io.event).toHaveBeenCalledTimes(1)
})
it('retains the competing queued item only for the same identity', async () => {
  io.insert.mockResolvedValueOnce(abort).mockResolvedValueOnce({ data: null, error: null })
  io.existing.mockResolvedValueOnce({ data: { company_id: 'b', environment: 'test', ediel_message_id: 'ack',
    source_message_id: 'original', route_profile_id: 'p' }, error: null })
  await expect(createOutboxItem(request)).rejects.toThrow('ediel_outbox_lock_identity_conflict')
  expect(io.event).not.toHaveBeenCalled()
})
it('propagates a second rollback and never retries a business message', async () => {
  io.insert.mockResolvedValue(abort)
  await expect(createOutboxItem(request)).rejects.toBe(abort.error)
  expect(io.insert).toHaveBeenCalledTimes(2)
  await expect(createOutboxItem({ ...request, message: { ...message, message_family: 'PRODAT' } })).rejects.toBe(abort.error)
  expect(io.insert).toHaveBeenCalledTimes(3)
  expect(io.event).not.toHaveBeenCalled()
})
it.each([0, 502, 503, 504, undefined])('does not replay a response of uncertain origin at status %s', async status => {
  io.insert.mockResolvedValue({ ...abort, status })
  io.rpc.mockResolvedValue({ ...abort, status })
  await expect(createOutboxItem(request)).rejects.toBe(abort.error)
  await expect(persist()).rejects.toBe(abort.error)
  expect(io.insert).toHaveBeenCalledTimes(1)
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
it('replays the exact protected draft only once and keeps the second failure', async () => {
  io.rpc.mockResolvedValue(abort)
  await expect(persist()).rejects.toBe(abort.error)
  expect(io.rpc).toHaveBeenCalledTimes(2)
  expect(io.rpc.mock.calls[0]).toEqual(io.rpc.mock.calls[1])
})
it('does not start another atomic write after the time budget ends', async () => {
  io.rpc.mockResolvedValue(abort)
  const budget = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error('deadline') })
  await expect(persist(budget)).rejects.toBe(abort.error)
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
