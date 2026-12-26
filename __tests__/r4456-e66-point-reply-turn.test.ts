// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { qualifyNextDurableE66 } from '@/lib/inbound-mail/qualifyDurableE66'

const io = vi.hoisted(() => ({ rpc: vi.fn(), message: vi.fn(), prepare: vi.fn(), finalize: vi.fn(), process: vi.fn(), ready: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-2', () => ({ processInboundUtiltsMessage: io.process }))
vi.mock('@/lib/ediel/flows/utiltsNotSaved', () => ({ noteUtiltsNotSaved: vi.fn() }))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare }))
vi.mock('@/lib/ediel/utilts/transactionPersistence', async original => ({ ...await original<Record<string, unknown>>(), finalizeUtiltsTransactionAck: io.finalize }))
vi.mock('@/lib/inbound-mail/readyE66PointDelivery', () => ({ readyE66PointDelivery: io.ready }))

// Alla lagringar, utkast och klockslag är lokala provdata.
const scope = { environment: 'production' as const, actorUserId: randomUUID(), companyId: randomUUID(), mailboxId: randomUUID() }
const sourceId = randomUUID()
const accepted = (count: number) => Array.from({ length: count }, (_, i) => ({
  transactionId: 'TN' + i, disposition: 'accepted', stored: true, finalized: false,
}))
const rows = new Map<string, { transactionId: string; disposition: string; stored: boolean; finalized: boolean; rejection?: object }>()
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms)
const claim = () => ({ kind: 'claimed', phase: 'qualification', leaseToken: randomUUID(), sourceId })
const message = (requested: boolean) => ({
  id: sourceId, company_id: scope.companyId, environment: scope.environment, message_family: 'UTILTS', message_code: 'E66', direction: 'inbound',
  raw_payload: "BGM+E66::260+PROV1+9" + (requested ? "+AB'" : "'"),
})
const calls = (name: string) => io.rpc.mock.calls.filter(([rpc]) => rpc === name).length
const progress = { state: 'progress', sourceId }, done = { state: 'qualified', sourceId }

let stepMs = 0, finalizeMs = 0
beforeEach(() => {
  vi.useFakeTimers({ now: 219_000, toFake: ['Date'] })
  vi.resetAllMocks()
  rows.clear()
  stepMs = finalizeMs = 0
  io.ready.mockResolvedValue(true)
  io.message.mockResolvedValue(message(true))
  io.prepare.mockImplementation(async ({ ackFamily, relatedTransactionReference }) =>
    ({ kind: 'existing', message: { id: relatedTransactionReference ?? ackFamily } }))
  io.finalize.mockImplementation(async ({ transactionId }) => {
    const row = rows.get(transactionId)
    if (!row || row.finalized) throw new Error('test_unexpected_finalization')
    row.finalized = true
    wait(finalizeMs)
  })
  io.rpc.mockImplementation(async name => {
    if (name === 'gridex_claim_e66_qualification_v1') return { data: { ...claim(), openPointDelivery: true } }
    if (name === 'gridex_read_e66_point_delivery_v1') return { data: { sourceId, transactions: [...rows.values()], observations: rows.size } }
    if (name === 'gridex_step_e66_point_delivery_v1') { wait(stepMs); return { data: true } }
    if (name === 'gridex_yield_e66_point_delivery_v1') return { data: true }
    if (name === 'gridex_finish_e66_point_delivery_v1') return { data: sourceId }
    throw new Error('test_unexpected_rpc')
  })
})
afterEach(() => { vi.useRealTimers() })

it('999 huvudavvisningar delar samma negativa APERAK och bekräftas i flera turer', async () => {
  for (const row of accepted(999)) rows.set(row.transactionId, { ...row, disposition: 'guide_rejected', stored: false,
    rejection: { scope: 'message', applicationErrors: [{ ercCode: '42', fieldCode: null, text: 'Prov' }] } })
  finalizeMs = 100
  expect(await qualifyNextDurableE66(scope)).toEqual(progress)
  expect(Date.now()).toBe(239_000)
  expect(calls('gridex_finish_e66_point_delivery_v1')).toBe(0)
  expect(io.finalize).toHaveBeenCalledTimes(200)
  expect(calls('gridex_step_e66_point_delivery_v1')).toBeGreaterThan(1)
  for (let turn = 2; turn <= 5; turn++) {
    vi.setSystemTime(0)
    expect(await qualifyNextDurableE66(scope)).toEqual(turn < 5 ? progress : done)
    expect(Date.now()).toBeLessThanOrEqual(20_000)
  }
  expect(io.finalize.mock.calls.map(([args]) => args.transactionId)).toEqual([...rows.keys()])
  expect(io.finalize.mock.calls.every(([args]) => args.responseType === 'negative_aperak' && args.responseMessageId === 'APERAK')).toBe(true)
  expect(calls('gridex_yield_e66_point_delivery_v1')).toBe(4)
})

it('avslutar en påbörjad serie och tar upp resten mitt i en sats om tio', async () => {
  for (const row of accepted(10)) rows.set(row.transactionId, row)
  finalizeMs = 3_000
  expect(await qualifyNextDurableE66(scope)).toEqual(progress)
  expect(io.finalize).toHaveBeenCalledTimes(7)
  expect(Date.now()).toBe(240_000)
  expect(calls('gridex_finish_e66_point_delivery_v1')).toBe(0)
  expect(await qualifyNextDurableE66(scope)).toEqual(done)
  expect(io.finalize.mock.calls.map(([args]) => args.transactionId)).toEqual([...rows.keys()])
})

it('väntar med serien om tiden tog slut när låset kontrollerades', async () => {
  for (const row of accepted(2)) rows.set(row.transactionId, row)
  stepMs = 10_000
  expect(await qualifyNextDurableE66(scope)).toEqual(progress)
  expect(Date.now()).toBe(239_000)
  expect(io.prepare.mock.calls.map(([args]) => args.ackFamily)).toEqual(['CONTRL'])
  expect(io.finalize).not.toHaveBeenCalled()
  stepMs = 0
  expect(await qualifyNextDurableE66(scope)).toEqual(done)
  expect(io.finalize).toHaveBeenCalledTimes(2)
})

it('utan AB går sista UTILTS-ERR före 998 lagrade serier utan begärt svar', async () => {
  const valid = accepted(998)
  for (const row of valid) rows.set(row.transactionId, row)
  rows.set('SIST', { transactionId: 'SIST', disposition: 'processability_rejected', stored: false, finalized: false,
    rejection: { scope: 'transaction', codes: ['E10'] } })
  io.message.mockResolvedValue(message(false))
  stepMs = 100
  expect(await qualifyNextDurableE66(scope)).toEqual(done)
  expect(io.ready.mock.calls[0][2]).toEqual(valid.map(row => row.transactionId))
  expect(io.finalize).toHaveBeenCalledTimes(1)
  expect(io.finalize).toHaveBeenCalledWith(expect.objectContaining({ transactionId: 'SIST', responseType: 'utilts_err' }))
  expect(io.prepare.mock.calls.map(([args]) => args.ackFamily)).toEqual(['CONTRL', 'UTILTS_ERR'])
  expect(Date.now()).toBe(219_200)
})

it('startar inget nytt lagringssteg efter 42 sekunder för beslutet', async () => {
  for (const row of accepted(2)) rows.set(row.transactionId, row)
  io.rpc.mockResolvedValueOnce({ data: claim() }).mockImplementationOnce(async name => {
    expect(name).toBe('gridex_commit_e66_point_delivery_v1')
    wait(42_000)
    return { data: sourceId }
  })
  stepMs = 42_000
  io.process.mockImplementationOnce(async ({ commitDurableE66PointDelivery }) => {
    const turn = await commitDurableE66PointDelivery({
      p_actor_user_id: scope.actorUserId, p_company_id: scope.companyId, p_environment: scope.environment,
      p_source_message_id: sourceId, p_message_code: 'E66', p_transactions: [...rows.values()],
    }, randomUUID(), true)
    expect(turn.replies.size).toBe(0)
    await turn.finish()
    return { ackIds: [], durableQualificationCommitted: true }
  })
  expect(await qualifyNextDurableE66(scope)).toEqual(progress)
  expect(Date.now()).toBe(261_000)
  expect(calls('gridex_step_e66_point_delivery_v1')).toBe(0)
  expect(calls('gridex_yield_e66_point_delivery_v1')).toBe(1)
  stepMs = 0
  expect(await qualifyNextDurableE66(scope)).toEqual(done)
  expect(io.process).toHaveBeenCalledTimes(1)
})

it.each(['test', 'production'] as const)('BGM med NA efter tio behandlade serier i %s', async environment => {
  for (const [i, row] of accepted(11).entries()) rows.set(row.transactionId, { ...row, finalized: i < 10 })
  io.message.mockResolvedValue({ ...message(false), environment, raw_payload: "BGM+E66::260+PROV1+9+NA'" })
  expect(await qualifyNextDurableE66({ ...scope, environment })).toEqual(done)
  expect(io.finalize.mock.calls.map(([args]) => [args.transactionId, args.responseType]))
    .toEqual(environment === 'test' ? [['TN10', 'positive_aperak']] : [])
  expect(io.prepare.mock.calls.map(([args]) => args.ackFamily))
    .toEqual(environment === 'test' ? ['CONTRL', 'APERAK'] : ['CONTRL'])
})

it('45 sekunder före beslutet vid 219 s lämnar hela filen till en tidig tur', async () => {
  for (const row of accepted(999)) rows.set(row.transactionId, row)
  const canStart = () => Date.now() < 220_000
  io.process.mockImplementation(async ({ commitDurableE66PointDelivery }) => {
    wait(45_000)
    const turn = await commitDurableE66PointDelivery({
      p_actor_user_id: scope.actorUserId, p_company_id: scope.companyId, p_environment: scope.environment,
      p_source_message_id: sourceId, p_message_code: 'E66', p_transactions: [...rows.values()],
    }, randomUUID(), true)
    if (!turn) return { ackIds: [] }
    expect(turn.replies.size).toBe(0)
    await turn.finish()
    return { ackIds: [], durableQualificationCommitted: true }
  })
  io.rpc.mockResolvedValueOnce({ data: claim() })
  expect(await qualifyNextDurableE66(scope, undefined, false, canStart)).toEqual(progress)
  expect(Date.now()).toBe(264_000)
  expect(io.rpc.mock.calls.map(([name]) => name)).toEqual(['gridex_claim_e66_qualification_v1'])
  expect(io.prepare).not.toHaveBeenCalled()

  // Utan sparat beslut tar nästa körning ett nytt lås. Samma förarbete får nu plats.
  vi.setSystemTime(0)
  io.rpc.mockResolvedValueOnce({ data: claim() }).mockImplementationOnce(async name => {
    expect(name).toBe('gridex_commit_e66_point_delivery_v1')
    wait(42_000)
    return { data: sourceId }
  })
  expect(await qualifyNextDurableE66(scope, undefined, false, canStart)).toEqual(progress)
  expect(Date.now()).toBe(87_000)
  expect(calls('gridex_commit_e66_point_delivery_v1')).toBe(1)
  expect(calls('gridex_yield_e66_point_delivery_v1')).toBe(1)
  expect(calls('gridex_step_e66_point_delivery_v1')).toBe(0)
  expect(await qualifyNextDurableE66(scope, undefined, false, canStart)).toEqual(done)
  expect(io.finalize).toHaveBeenCalledTimes(999)
  expect(io.process).toHaveBeenCalledTimes(2)
})
