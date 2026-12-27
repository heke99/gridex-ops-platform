// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { E66_FILE_TURN_MS, storeE66PointDelivery, type E66PointDeliveryRpc } from '@/lib/inbound-mail/continueE66PointDelivery'
import { prepareDurableE66Work } from '@/lib/inbound-mail/runDurableE66'

const io = vi.hoisted(() => ({ rpc: vi.fn(), select: vi.fn(), evaluate: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.select }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: io.evaluate }))
vi.mock('@/lib/billing/sourceBasis', () => ({ loadQualifiedBillingValues: async () => [] }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-1', () => ({}))
vi.mock('@/lib/ediel/flows/utiltsNotSaved', () => ({}))
vi.mock('@/lib/ediel/db', () => ({}))
vi.mock('@/lib/inbound-mail/readyDurableE66', () => ({}))
vi.mock('@/lib/inbound-mail/normalizeDurableE66', () => ({}))
vi.mock('@/lib/inbound-mail/draftDurableE66Aperak', () => ({}))
vi.mock('@/lib/inbound-mail/runMixedDurableE66', () => ({}))
vi.mock('@/lib/inbound-mail/qualifyDurableE66', () => ({}))

const actorUserId = randomUUID(), mailboxId = randomUUID(), companyId = randomUUID(), sourceId = randomUUID()
const claim = { p_company: companyId, p_source: sourceId, p_actor: actorUserId, p_environment: 'test' as const, p_lease: randomUUID(), p_mailbox: mailboxId }
const input = { environment: 'test' as const, actorUserId, mailboxIds: [mailboxId], companyId: null }
const series = Array.from({ length: 999 }, (_, i) => ({
  transactionId: String(i + 1).padStart(3, '0'), disposition: 'accepted', stored: true, finalized: false,
}))
const rpc: E66PointDeliveryRpc = async (name, args) => {
  expect(args).toEqual(claim)
  if (name === 'gridex_step_e66_point_delivery_v1' || name === 'gridex_yield_e66_point_delivery_v1') return { data: true, error: null }
  if (name !== 'gridex_read_e66_point_delivery_v1') throw new Error('test_unexpected_step')
  return { data: { sourceId, transactions: series, observations: series.length }, error: null }
}

const pending = new Set<string>()
beforeEach(() => {
  vi.useFakeTimers({ now: 0, toFake: ['Date'] })
  io.rpc.mockReset()
  pending.clear()
  io.evaluate.mockReset().mockImplementation(async ({ meterValue }) => {
    expect(pending.delete(meterValue.id)).toBe(true)
  })
  io.select.mockReset().mockImplementation((company, table) => {
    expect([company, table]).toEqual([companyId, 'normalized_metering_values'])
    let refs = [...pending].sort()
    const filters = new Map<string, unknown>()
    const query = {
      eq: (key: string, value: string) => { filters.set(key, value); return query },
      is: (key: string, value: unknown) => { filters.set(key, value); return query },
      not: () => query,
      in: (key: string, ids: string[]) => {
        expect(key).toBe('source_transaction_reference')
        expect(ids.length).toBeLessThanOrEqual(4)
        refs = refs.filter(id => ids.includes(id))
        return query
      },
      gt: (key: string, cursor: string) => {
        if (key === 'source_transaction_reference') refs = refs.filter(id => id > cursor)
        return query
      },
      order: () => query,
      limit: async (size: number) => {
        expect(Object.fromEntries(filters)).toEqual({ source_message_id: sourceId, revision_status: 'current', billing_gate_evaluated_at: null })
        vi.setSystemTime(Date.now() + 90)
        return { data: refs.slice(0, size).map(id => ({
          source_transaction_reference: id, id: randomUUID(), source_metering_value_id: id,
        })), error: null }
      },
    }
    return query
  })
})
afterEach(() => { vi.useRealTimers() })

it('999 redan prövade serier kan besvaras direkt även när varje läsning tar 90 ms', async () => {
  for (let turn = 0; turn < 3; turn++) {
    const start = Date.now()
    const { batches } = await storeE66PointDelivery(rpc, claim, start + E66_FILE_TURN_MS, true)
    expect(batches.flat()).toEqual(series)
    expect(Date.now() - start).toBe(90)
  }
  expect(io.evaluate).not.toHaveBeenCalled()
})

it('går vidare till sista återstående serien efter en paus och lämnar osparade serier ifred', async () => {
  pending.add('000') // Serien saknar lagringskvitto.
  pending.add('999')
  const first = await storeE66PointDelivery(rpc, claim, Date.now() + 90, true)
  expect(first.batches).toEqual([])
  expect(await first.finish(0)).toEqual('paused')
  expect(io.evaluate).not.toHaveBeenCalled()
  const next = await storeE66PointDelivery(rpc, claim, Date.now() + E66_FILE_TURN_MS, true)
  expect(next.batches.flat()).toEqual(series)
  expect([...pending]).toEqual(['000'])
  expect(io.evaluate).toHaveBeenCalledTimes(1)
})

it('tillåter inga svar om en väntande rad saknar giltig referens', async () => {
  pending.add('')
  await expect(storeE66PointDelivery(rpc, claim, Date.now() + E66_FILE_TURN_MS, true)).rejects.toThrow('e66_point_delivery_reference_invalid')
  expect(io.evaluate).not.toHaveBeenCalled()
})

it('läser flera sidor utan att hoppa över eller pröva samma IDE två gånger', async () => {
  for (const { transactionId } of series) pending.add(transactionId)
  for (let i = 0; i < 3; i++) {
    const result = await storeE66PointDelivery(rpc, claim, Date.now() + E66_FILE_TURN_MS, true)
    if (i === 0) expect(result.batches).toEqual([])
    if (!pending.size) {
      expect(result.batches.flat()).toEqual(series)
      break
    }
    expect(await result.finish(0)).toBe('paused')
  }
  expect(pending.size).toBe(0)
  expect(io.evaluate).toHaveBeenCalledTimes(999)
})

// Ett original och tio delar per fil.
const ids = Array.from({ length: 46 * 11 }, () => randomUUID())
const scope = { companyId, mailboxId }
it.each([100, 12])('delar 506 källor och behåller turordning och gränsen %i i hela körningen', async limit => {
  const scopes = [scope, ...Array.from({ length: limit }, () => ({ companyId: randomUUID(), mailboxId }))]
  io.rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('gridex_prepare_e66_scheduler_v1')
    expect(args).toMatchObject({ p_environment: 'test', p_mailboxes: [mailboxId], p_company: null, p_actor: actorUserId })
    const { p_sources: sources, p_limit: count } = args
    if (sources.length > 500 || count > limit) return { error: { message: 'e66_scheduler_scope_required' } }
    const offset = sources[0] === ids[0] ? 0 : 1
    return { data: { scopes: scopes.slice(offset, offset + limit), ownedSources: [sources[0], sources.at(-1)] }, error: null }
  })
  const result = await prepareDurableE66Work({ ...input, sourceIds: [...ids, ids[0]] })
  expect(io.rpc.mock.calls.filter(([, args]) => args.p_limit === limit).map(([, args]) => args.p_sources)).toEqual([ids.slice(0, 500), ids.slice(500)])
  expect(result.ownedSources).toEqual(new Set([ids[0], ids[499], ids[500], ids[505]]))
  expect(result.scopes).toEqual(scopes.slice(0, limit).map(row => ({ ...row, actorUserId, environment: 'test' })))
})

it('en tom inkorg tar med tidigare arbete', async () => {
  io.rpc.mockResolvedValue({ data: { scopes: [scope], ownedSources: [] }, error: null })
  expect((await prepareDurableE66Work({ ...input, sourceIds: [] })).scopes).toHaveLength(1)
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

it('tar ett varv per bolag och brevlåda även när samma bolag finns i flera anrop', async () => {
  const other = { companyId, mailboxId: randomUUID() }
  io.rpc.mockResolvedValueOnce({ data: { scopes: [scope], ownedSources: [] }, error: null })
    .mockResolvedValueOnce({ data: { scopes: [scope, other], ownedSources: [] }, error: null })
  const result = await prepareDurableE66Work({ ...input, mailboxIds: [mailboxId, other.mailboxId], sourceIds: ids })
  expect(result.scopes).toEqual([scope, other].map(row => ({ ...row, actorUserId, environment: 'test' })))
})

it('godtar inte en källa från en annan del av körningen', async () => {
  io.rpc.mockResolvedValue({ data: { scopes: [], ownedSources: [ids[0]] }, error: null })
  await expect(prepareDurableE66Work({ ...input, sourceIds: ids })).rejects.toThrow('e66_schedule_source_invalid')
})

it('kontrollerar även sena svar när alla bolagsplatser redan är upptagna', async () => {
  const scopes = Array.from({ length: 100 }, () => ({ companyId: randomUUID(), mailboxId }))
  io.rpc.mockResolvedValueOnce({ data: { scopes, ownedSources: [] }, error: null })
    .mockResolvedValueOnce({ data: { scopes: [{ ...scope, mailboxId: randomUUID() }], ownedSources: [] }, error: null })
  await expect(prepareDurableE66Work({ ...input, sourceIds: ids })).rejects.toThrow('e66_schedule_scope_invalid')
})
