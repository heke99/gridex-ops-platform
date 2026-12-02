// scenario: 7
// Effektivisering 7: an unchanged sweep of 200 open deadlines reads the source
// messages per company in bounded groups instead of once per deadline. A failing
// group read is still reported per affected timer and the sweep continues.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ reads: [] as Array<{ table: string; ops: string[] }>, failSourceFor: null as string | null }))
const timers: Row[] = Array.from({ length: 200 }, (_, i) => ({
  id: `t-${i}`, company_id: i % 2 ? 'co-a' : 'co-b', ediel_message_id: `m-${i}`, timer_type: 'aperak_due',
  warning_at: '2099-01-01T00:00:00Z', critical_at: '2099-01-02T00:00:00Z', due_at: '2099-01-03T00:00:00Z', status: 'open', payload: {},
}))
const sources: Row[] = timers.map(t => ({ id: t.ediel_message_id, company_id: t.company_id, environment: 'test', direction: 'inbound', message_family: 'PRODAT', raw_payload: '' }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: async () => undefined }))
vi.mock('@/lib/ediel/sla/ackTimerCompletion', () => ({ inboundAckTimerCompletion: () => null }))
vi.mock('@/lib/supabase/service', () => {
  function from(table: string) {
    const ops: string[] = []
    const filters: Array<(row: Row) => boolean> = []
    let single = false
    const run = () => {
      io.reads.push({ table, ops })
      if (table === 'ediel_sla_timers') {
        if (ops.some(op => op.startsWith('in:status:["expired"]'))) return { data: [], error: null }
        return { data: ops.includes('head') ? null : timers, error: null, count: 0 }
      }
      if (table === 'ediel_messages' && ops.some(op => op.startsWith('select:id,company_id,environment,direction,message_family,raw_payload'))) {
        if (io.failSourceFor && filters.length && sources.filter(r => filters.every(f => f(r))).some(r => r.company_id === io.failSourceFor)) {
          return { data: null, error: { message: 'synthetic source read failure' } }
        }
        const rows = sources.filter(r => filters.every(f => f(r)))
        return { data: single ? rows[0] ?? null : rows, error: null }
      }
      return { data: single ? null : [], error: null }
    }
    const q: Record<string, unknown> = {}
    q.select = (cols: string, opts?: { head?: boolean }) => { ops.push('select:' + cols); if (opts?.head) ops.push('head'); return q }
    q.eq = (k: string, v: unknown) => { ops.push(`eq:${k}`); filters.push(r => r[k] === v); return q }
    q.in = (k: string, v: unknown[]) => { ops.push(`in:${k}:${JSON.stringify(v)}`); filters.push(r => v.includes(r[k])); return q }
    for (const op of ['not', 'or', 'order', 'limit', 'lte', 'update']) q[op] = () => { ops.push(op); return q }
    q.maybeSingle = async () => { single = true; return run() }
    q.then = (resolve: (v: unknown) => unknown) => resolve(run())
    return q
  }
  return { supabaseService: { from } }
})

import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'

beforeEach(() => { io.reads.length = 0; io.failSourceFor = null })
const sourceReads = () => io.reads.filter(r => r.table === 'ediel_messages' && r.ops.some(op => op.includes('raw_payload')) && !r.ops.some(op => op.startsWith('eq:related_message_id')))

it('reads 200 deadline sources in grouped reads per company', async () => {
  const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-12-01T00:00:00Z', limit: 200 })
  expect(result.readFailures).toEqual([])
  expect(sourceReads().length).toBeLessThanOrEqual(2)
})

it('reports a failed group read on each affected timer and continues with the other company', async () => {
  io.failSourceFor = 'co-a'
  const result = await checkAckDeadlines({ actorUserId: 'actor', now: '2026-12-01T00:00:00Z', limit: 200 })
  expect(result.readFailures).toHaveLength(100)
  expect(result.readFailures.every(f => f.companyId === 'co-a' && f.stage === 'source' && f.retry === 'next_sweep')).toBe(true)
  const ackReads = io.reads.filter(r => r.table === 'ediel_messages' && r.ops.includes('eq:related_message_id'))
  expect(ackReads).toHaveLength(100)
})
