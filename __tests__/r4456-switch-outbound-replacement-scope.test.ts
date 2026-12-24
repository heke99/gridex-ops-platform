// r4456: NY.63
// När ett nytt bytesförsök ersätter ett äldre avbryts bara det egna bolagets utskick i samma miljö.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown> & { id: string, status: string, payload: { environment: string } }
const io = vi.hoisted(() => ({ rows: [] as unknown[], events: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'outbound_requests') return { insert: (row: unknown) => { io.events.push(row); return { select: () => ({ single: async () => ({ data: row, error: null }) }) } } }
  return { update: (change: object) => {
    const tests: ((row: Row) => boolean)[] = []
    const value = (row: Row, column: string) => column === 'payload->>environment' ? row.payload.environment : row[column]
    const query = {
      eq: (column: string, wanted: unknown) => { tests.push(row => value(row, column) === wanted); return query },
      neq: (column: string, wanted: unknown) => { tests.push(row => value(row, column) !== wanted); return query },
      select: async () => {
        const hit = (io.rows as Row[]).filter(row => tests.every(test => test(row)))
        for (const row of hit) Object.assign(row, change)
        return { data: hit, error: null }
      },
    }
    return query
  } }
} } }))
import { cancelSupplierSwitchOutboundAttemptsForReplacement } from '@/lib/cis/db-outbound'

const row = (id: string, changes: Record<string, unknown> = {}) => ({ id, company_id: 'bolag-a', source_type: 'supplier_switch_request', source_id: 'byte', request_type: 'supplier_switch', status: 'queued', payload: { environment: 'test' }, ...changes })
beforeEach(() => { io.events = []; io.rows = [row('eget'), row('annat-bolag', { company_id: 'bolag-b' }), row('produktion', { payload: { environment: 'production' } }), row('annat-byte', { source_id: 'byte-2' }), row('redan', { status: 'cancelled' })] })

it('andra bolag, miljöer och byten lämnas orörda', async () => {
  const cancelled = await cancelSupplierSwitchOutboundAttemptsForReplacement({ companyId: 'bolag-a', actorUserId: 'handläggare', sourceId: 'byte', environment: 'test' })
  expect(cancelled.map(item => item.id)).toEqual(['eget'])
  expect((io.rows as Row[]).map(item => [item.id, item.status])).toEqual([['eget', 'cancelled'], ['annat-bolag', 'queued'], ['produktion', 'queued'], ['annat-byte', 'queued'], ['redan', 'cancelled']])
  expect(io.events).toHaveLength(1)
})
