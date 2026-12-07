// scenario: 8
// ediel-defect: C1-Z04-BEVAKNING
// Effektivisering 8: one atomic command per overdue candidate (no count lookup
// per candidate), and a read or write failure is reported explicitly instead of
// looking like "no overdue work". Z14 reminders are one set-based command.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  reads: [] as string[], rpc: vi.fn(),
  rows: { Z03: [] as object[], Z13: [] as object[], ack: [] as object[] },
  readError: null as null | 'ack' | 'Z03' | 'Z13',
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: (table: string) => {
      let kind: 'ack' | 'Z03' | 'Z13' = 'ack'
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'in', 'is', 'not', 'lt', 'gte', 'order']) chain[method] = () => chain
      chain.eq = (column: string, value: 'Z03' | 'Z13') => { if (column === 'message_code') kind = value; return chain }
      chain.limit = async () => {
        io.reads.push(`${table}:${kind}`)
        return io.readError === kind ? { data: null, error: { message: 'synthetic read failure' } } : { data: io.rows[kind], error: null }
      }
      return chain
    },
  },
}))
vi.spyOn(console, 'warn').mockImplementation(() => undefined)

import { createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'

const row = (n: number) => ({ id: `5c3e0008-0000-4000-8000-${String(n).padStart(12, '0')}`, company_id: '5c3e0008-0000-4000-8000-000000000001',
  request_type: 'supplier_switch', sent_at: '2027-01-01T09:00:00Z', source_type: null, source_id: null })
const checkedAt = '2027-01-03T09:00:00Z'
const answer = (name: string) => name === 'gridex_record_z04l_overdue_task_v1' ? 'created' : name === 'gridex_ediel_z14_reminders_v1' ? 0 : true
beforeEach(() => {
  io.reads.length = 0; io.rpc.mockReset(); io.readError = null
  io.rows = { ack: [row(1), row(2)], Z03: [row(3)], Z13: [] }
})

it('uses one atomic command per candidate, two bounded reads and one reminder command', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  const result = await createInboundOverdueTasks({ checkedAt })
  expect(io.reads).toEqual(['outbound_requests:ack', 'outbound_requests:Z03'])
  expect(io.rpc.mock.calls.map(call => call[0])).toEqual([
    'gridex_record_inbound_overdue_task_v1', 'gridex_record_inbound_overdue_task_v1',
    'gridex_record_z04l_overdue_task_v1', 'gridex_ediel_z14_reminders_v1',
  ])
  expect(result).toMatchObject({ ackOverdue: 2, z04Overdue: 1, z14Overdue: 0, unavailable: [], failedWrites: 0 })
})

it('reports a read failure as unavailable instead of zero work', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  io.readError = 'Z03'
  const result = await createInboundOverdueTasks({ checkedAt })
  expect(result.unavailable).toEqual(['z04_overdue'])
  expect(result.ackOverdue).toBe(2)
})

it('reports a failed reminder command as unavailable', async () => {
  io.rpc.mockImplementation(async (name: string) => name === 'gridex_ediel_z14_reminders_v1'
    ? { data: null, error: { message: 'synthetic failure' } } : { data: answer(name), error: null })
  expect((await createInboundOverdueTasks({ checkedAt })).unavailable).toEqual(['z14_overdue'])
})

it('counts failed atomic writes separately from already existing tasks', async () => {
  io.rpc.mockResolvedValueOnce({ data: null, error: { message: 'synthetic write failure' } })
    .mockResolvedValueOnce({ data: false, error: null })
    .mockResolvedValueOnce({ data: 'created', error: null })
    .mockResolvedValueOnce({ data: 0, error: null })
  const result = await createInboundOverdueTasks({ checkedAt })
  expect(result).toMatchObject({ ackOverdue: 0, z04Overdue: 1, failedWrites: 1 })
})
