// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftE66Contrls } from '@/lib/inbound-mail/draftE66Contrls'
import { draftWaitingE66Replies } from '@/lib/inbound-mail/draftWaitingE66Replies'

const io = vi.hoisted(() => ({ rpc: vi.fn(), message: vi.fn(), contrl: vi.fn(), technical: vi.fn(), prepare: vi.fn(), finalize: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/ediel/ack/durableE66TechnicalRejection', () => ({ prepareDurableE66TechnicalRejection: io.technical }))
vi.mock('@/lib/ediel/flows/durableE66Contrl', () => ({ draftDurableE66Contrl: io.contrl }))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare, readRetainedE66FileAck: vi.fn(async () => null) }))
vi.mock('@/lib/ediel/utilts/transactionPersistence', async original => ({ ...await original<Record<string, unknown>>(), finalizeUtiltsTransactionAck: io.finalize }))

const input = { environment: 'test' as const, actorUserId: randomUUID(), companyId: randomUUID(), mailboxIds: [randomUUID()] }
const deadline = 265_000
beforeEach(() => {
  vi.useFakeTimers({ now: 264_000, toFake: ['Date'] })
  vi.resetAllMocks()
  io.technical.mockResolvedValue(null)
  io.message.mockImplementation(async id => ({
    id, environment: input.environment, company_id: input.companyId, direction: 'inbound', message_family: 'UTILTS', message_code: 'E66',
  }))
})
afterEach(() => { vi.useRealTimers() })

it('slutför sista påbörjade serien och fortsätter med enbart obesvarade serier nästa gång', async () => {
  const sourceId = randomUUID()
  const rows = Array.from({ length: 100 }, (_, i) => ({ sourceId, companyId: input.companyId, transactionId: 'TN' + i, code: 'E10' }))
  const waiting = new Map(rows.map(row => [row.transactionId, row]))
  io.rpc.mockImplementation(async name => {
    expect(name).toBe('gridex_e66_waiting_replies_v1')
    return { data: [...waiting.values()] }
  })
  io.prepare.mockImplementation(async ({ relatedTransactionReference }) => {
    if (relatedTransactionReference) vi.setSystemTime(Date.now() + 400)
    return { kind: 'existing', message: { id: relatedTransactionReference ?? 'CONTRL' } }
  })
  io.finalize.mockImplementation(async ({ transactionId, responseMessageId }) => {
    expect(responseMessageId).toBe(transactionId)
    expect(waiting.delete(transactionId)).toBe(true)
  })
  expect(await draftWaitingE66Replies(input, deadline)).toEqual([])
  expect(Date.now()).toBe(265_200)
  expect(waiting.size).toBe(97)
  io.rpc.mockClear()
  expect(await draftWaitingE66Replies(input, deadline)).toEqual([])
  expect(io.rpc).not.toHaveBeenCalled()

  // Nästa körning har 20 s per tur. Färdiga serier försvinner ur databasens urval.
  vi.setSystemTime(0)
  expect(await draftWaitingE66Replies(input, deadline)).toEqual([])
  expect(waiting.size).toBe(47)
  expect(await draftWaitingE66Replies(input, deadline)).toEqual([])
  expect(waiting.size).toBe(0)
  expect(io.finalize.mock.calls.map(([args]) => args.transactionId)).toEqual(rows.map(row => row.transactionId))
})

it('inga nya CONTRL påbörjas efter stopptiden och resten finns kvar nästa gång', async () => {
  const files = Array.from({ length: 100 }, () => ({ sourceId: randomUUID(), companyId: input.companyId }))
  const waiting = new Map(files.map(row => [row.sourceId, row]))
  io.rpc.mockImplementation(async name => {
    expect(name).toBe('gridex_e66_without_contrl_v1')
    return { data: [...waiting.values()] }
  })
  io.contrl.mockImplementation(async ({ id }) => {
    expect(Date.now()).toBeLessThan(deadline)
    vi.setSystemTime(Date.now() + 400)
    expect(waiting.delete(id)).toBe(true)
    return { reuse: false }
  })
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(waiting.size).toBe(97)
  io.rpc.mockClear()
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(io.rpc).not.toHaveBeenCalled()
  vi.setSystemTime(0)
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(waiting.size).toBeGreaterThan(0)
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(waiting.size).toBe(0)
  expect(io.contrl).toHaveBeenCalledTimes(100)
})

it('väntar till nästa tur med negativ CONTRL om kontrollen av återanvänd referens tog sista tiden', async () => {
  const sourceId = randomUUID()
  io.rpc.mockResolvedValue({ data: [{ sourceId, companyId: input.companyId }] })
  io.contrl.mockImplementationOnce(async () => {
    vi.setSystemTime(deadline)
    return { reuse: true }
  }).mockResolvedValue({ reuse: true })
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(io.technical).toHaveBeenCalledTimes(1)
  expect(io.technical.mock.calls[0][0].reuse).toBeUndefined()
  vi.setSystemTime(0)
  expect(await draftE66Contrls(input, deadline)).toEqual([])
  expect(io.technical).toHaveBeenCalledTimes(3)
  expect(io.technical).toHaveBeenLastCalledWith(expect.objectContaining({ sourceId, reuse: true }))
})
