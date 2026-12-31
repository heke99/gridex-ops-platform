// OPS-1711-29: a local source/acknowledgement read failure on one timer must not stop the sweep for later tenants.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'

const io = vi.hoisted(() => ({
  failSourceFor: null as string | null,
  failAckFor: null as string | null,
  failTimers: false,
  failUpdateFor: null as string | null,
  updates: [] as Array<{ id: unknown; company: unknown }>,
  event: vi.fn(),
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
const timers = [
  { id: 'timer-a', company_id: 'tenant-a', ediel_message_id: 'source-a', timer_type: 'aperak_due', status: 'open', due_at: '2026-09-30T12:00:00Z' },
  { id: 'timer-b', company_id: 'tenant-b', ediel_message_id: 'source-b', timer_type: 'aperak_due', status: 'open', due_at: '2026-09-30T12:10:00Z' },
]
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Record<string, unknown> = {}
  let updating: Record<string, unknown> | null = null
  let statuses: unknown = null
  const query: Record<string, unknown> = {}
  for (const op of ['select', 'order', 'limit', 'lte', 'not', 'or']) query[op] = () => query
  let sourceIds: unknown[] | null = null
  query.in = (column: string, values: unknown) => { if (column === 'status') statuses = values; if (column === 'id') sourceIds = values as unknown[]; return query }
  query.eq = (column: string, value: unknown) => { filters[column] = value; return query }
  query.update = (values: Record<string, unknown>) => { updating = values; return query }
  query.maybeSingle = async () => {
    if (filters.id === io.failSourceFor) return { data: null, error: { message: 'source read failed' } }
    return { data: { id: filters.id, company_id: filters.company_id, environment: 'test', message_family: 'PRODAT' }, error: null }
  }
  query.then = (resolve: (value: unknown) => unknown) => {
    if (table === 'ediel_sla_timers' && updating) {
      if (filters.id === io.failUpdateFor) return resolve({ data: null, error: { message: 'row refused' } })
      io.updates.push({ id: filters.id, company: filters.company_id })
      return resolve({ data: [{ id: filters.id }], error: null })
    }
    if (table === 'ediel_sla_timers') {
      if (io.failTimers) return resolve({ data: null, error: { message: 'timer read failed' } })
      return resolve({ data: Array.isArray(statuses) && statuses.includes('open') ? timers : [], error: null })
    }
    // Sources are read per company in groups (Effektivisering 7).
    if (table === 'ediel_messages' && sourceIds) {
      if (sourceIds.includes(io.failSourceFor)) return resolve({ data: null, error: { message: 'source read failed' } })
      return resolve({ data: sourceIds.map(id => ({ id, company_id: filters.company_id, environment: 'test', message_family: 'PRODAT' })), error: null })
    }
    if (table === 'ediel_messages' && filters.related_message_id === io.failAckFor) return resolve({ data: null, error: { message: 'ack read failed' } })
    return resolve({ data: [], error: null })
  }
  return query
} } }))

beforeEach(() => { io.failSourceFor = null; io.failAckFor = null; io.failTimers = false; io.failUpdateFor = null; io.updates = []; io.event.mockReset(); io.event.mockResolvedValue(null) })

describe('OPS-1711-29 ack deadline sweep row isolation', () => {
  it('reports a source read failure on its own row and still expires the later tenant', async () => {
    io.failSourceFor = 'source-a'
    const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z' })
    expect(io.updates).toEqual([{ id: 'timer-b', company: 'tenant-b' }])
    expect(result).toMatchObject({ expired: 1, updated: 1 })
    expect(result.readFailures).toEqual([{ timerId: 'timer-a', companyId: 'tenant-a', stage: 'source', reason: 'source read failed', retry: 'next_sweep' }])
  })
  it('reports an acknowledgement read failure without classifying that timer', async () => {
    io.failAckFor = 'source-a'
    const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z' })
    expect(io.updates).toEqual([{ id: 'timer-b', company: 'tenant-b' }])
    expect(result.readFailures).toEqual([{ timerId: 'timer-a', companyId: 'tenant-a', stage: 'acknowledgements', reason: 'ack read failed', retry: 'next_sweep' }])
  })
  it('PROD-227: a timer whose new status is refused does not stop the later tenant', async () => {
    io.failUpdateFor = 'timer-a'
    const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z' })
    expect(io.updates).toEqual([{ id: 'timer-b', company: 'tenant-b' }])
    expect(result).toMatchObject({ expired: 1, updated: 1 })
    expect(result.readFailures).toEqual([{ timerId: 'timer-a', companyId: 'tenant-a', stage: 'status', reason: 'row refused', retry: 'next_sweep' }])
  })
  it('updates both timers and reports no failures when reads succeed', async () => {
    const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z' })
    expect(io.updates).toHaveLength(2)
    expect(result).toMatchObject({ expired: 2, updated: 2, readFailures: [] })
  })
  it('keeps a systemic timer selection failure as a thrown sweep error', async () => {
    io.failTimers = true
    await expect(checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z' })).rejects.toMatchObject({ message: 'timer read failed' })
  })
})
