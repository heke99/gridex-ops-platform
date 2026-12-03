// OPS-1711-56: unbound ACK timers (no company or source message) must not consume the sweep's row budget;
// they are reported as a separate operator count and never attributed to a company.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'

const io = vi.hoisted(() => ({ timers: [] as Array<Record<string, unknown>>, updates: [] as unknown[] }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const preds: Array<(row: Record<string, unknown>) => boolean> = []
  let limit = Infinity, updating = false, counting = false
  const filters: Record<string, unknown> = {}
  const query: Record<string, unknown> = {}
  query.select = (_c: string, o?: { count?: string }) => { counting = o?.count === 'exact'; return query }
  let sourceIds: unknown[] | null = null
  query.in = (k: string, v: unknown[]) => { if (table === 'ediel_messages' && k === 'id') sourceIds = v; preds.push(r => v.includes(r[k])); return query }
  query.eq = (k: string, v: unknown) => { filters[k] = v; preds.push(r => r[k] === v); return query }
  query.is = (k: string, v: unknown) => { preds.push(r => (r[k] ?? null) === v); return query }
  query.not = (k: string, _op: string, v: unknown) => { preds.push(r => (r[k] ?? null) !== v); return query }
  query.or = (expr: string) => { preds.push(r => expr.split(',').some(p => { const [k] = p.split('.'); return (r[k] ?? null) === null })); return query }
  for (const op of ['order', 'lte']) query[op] = () => query
  query.limit = (n: number) => { limit = n; return query }
  query.update = () => { updating = true; return query }
  query.maybeSingle = async () => ({ data: { id: filters.id, company_id: filters.company_id, environment: 'test', message_family: 'PRODAT' }, error: null })
  query.then = (resolve: (v: unknown) => unknown) => {
    // Sources are read per company in groups (Effektivisering 7).
    if (table === 'ediel_messages' && sourceIds) return resolve({ data: sourceIds.map(id => ({ id, company_id: filters.company_id, environment: 'test', message_family: 'PRODAT' })), error: null })
    if (table !== 'ediel_sla_timers') return resolve({ data: [], error: null })
    if (updating) { io.updates.push(filters.id); return resolve({ data: [{ id: filters.id }], error: null }) }
    const rows = io.timers.filter(r => preds.every(p => p(r)))
    return resolve({ data: counting ? null : rows.slice(0, limit), count: counting ? rows.length : null, error: null })
  }
  return query
} } }))

beforeEach(() => {
  io.updates = []
  io.timers = [
    ...Array.from({ length: 3 }, (_, i) => ({ id: `unbound-${i}`, company_id: null, ediel_message_id: null, timer_type: 'aperak_due', status: 'open', due_at: '2026-09-30T10:00:00Z' })),
    { id: 'bound', company_id: 'tenant-a', ediel_message_id: 'source-a', timer_type: 'aperak_due', status: 'open', due_at: '2026-09-30T12:00:00Z' },
  ]
})

describe('OPS-1711-56 unbound ACK timers', () => {
  it('reaches a bound overdue timer even when unbound rows fill the limit', async () => {
    const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z', limit: 2 })
    expect(io.updates).toEqual(['bound'])
    expect(result).toMatchObject({ expired: 1, unboundTimers: 3 })
  })
})
