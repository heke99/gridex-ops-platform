// scenario: 8
// ediel-defect: C1-Z04-BEVAKNING
// Effektivisering 8: one atomic command per overdue candidate (no count lookup
// per candidate), and a read or write failure is reported explicitly instead of
// looking like "no overdue work". Z14 reminders are one set-based command.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  reads: [] as string[], rpc: vi.fn(),
  rows: { ack: [] as object[] },
  readError: false,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'in', 'is', 'not', 'lt', 'eq', 'order']) chain[method] = () => chain
      chain.limit = async () => {
        io.reads.push(table)
        return io.readError ? { data: null, error: { message: 'synthetic read failure' } } : { data: io.rows.ack, error: null }
      }
      return chain
    },
  },
}))
vi.spyOn(console, 'warn').mockImplementation(() => undefined)

import { createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'

const id = (n: number) => `5c3e0008-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = '5c3e0008-0000-4000-8000-000000000001'
const ack = (n: number) => ({ id: id(n), company_id: company, sent_at: '2027-01-01T00:00:00Z' })
const z03 = (n: number) => ({ id: id(n), company_id: company, request_type: 'supplier_switch', sent_at: '2027-01-01T09:00:00Z' })
const checkedAt = '2027-01-03T09:00:00Z'
let candidates: object[][] = []
const answer = (name: string) => name === 'gridex_z04l_watch_candidates_v1' ? (candidates.shift() ?? [])
  : name === 'gridex_z03l_reception_v1' ? null
  : name === 'gridex_record_z04l_overdue_task_v1' ? 'created' : name === 'gridex_ediel_z14_reminders_v1' ? 0 : true
beforeEach(() => {
  io.reads.length = 0; io.rpc.mockReset(); io.readError = false
  io.rows = { ack: [ack(1), ack(2)] }
  candidates = [[z03(3)]]
})

it('uses one reception read and one atomic command per candidate, one bounded read, one candidate page and one reminder command', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  const result = await createInboundOverdueTasks({ checkedAt })
  expect(io.reads).toEqual(['outbound_requests'])
  expect(io.rpc.mock.calls.map(call => call[0])).toEqual([
    'gridex_record_inbound_overdue_task_v1', 'gridex_record_inbound_overdue_task_v1',
    'gridex_z04l_watch_candidates_v1', 'gridex_z03l_reception_v1', 'gridex_record_z04l_overdue_task_v1', 'gridex_ediel_z14_reminders_v1',
  ])
  expect(result).toMatchObject({ ackOverdue: 2, z04Overdue: 1, z14Overdue: 0, unavailable: [], failedWrites: 0 })
})

it('pages the Z04L candidates with the key (sent_at, id) until a short page', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  candidates = [[z03(3), z03(4)], [z03(5)]]
  expect(await createInboundOverdueTasks({ checkedAt, limit: 2 })).toMatchObject({ z04Overdue: 3 })
  const pages = io.rpc.mock.calls.filter(call => call[0] === 'gridex_z04l_watch_candidates_v1').map(call => call[1])
  expect(pages).toEqual([
    expect.objectContaining({ p_after_sent_at: null, p_after_id: null, p_limit: 2, p_request_types: ['supplier_switch'] }),
    expect.objectContaining({ p_after_sent_at: '2027-01-01T09:00:00Z', p_after_id: id(4), p_limit: 2 }),
  ])
})

it('keeps scanning Z04L pages when PostgreSQL microseconds advance but UUIDs decrease', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  const rows = [
    { ...z03(4), sent_at: '2027-01-01T10:00:00.123001+01:00' },
    { ...z03(3), sent_at: '2027-01-01T09:00:00.123002Z' },
    { ...z03(5), company_id: id(9), sent_at: '2027-01-01T09:00:00.123002+00:00' },
  ]
  candidates = rows.map(row => [row])
  const result = await createInboundOverdueTasks({ checkedAt, limit: 1, z04MaxPages: 4 })
  expect(result).toMatchObject({ z04Overdue: 3, deferred: [], unavailable: [], failedWrites: 0 })
  const pages = io.rpc.mock.calls.filter(([name]) => name === 'gridex_z04l_watch_candidates_v1')
  expect(pages.map(([, args]) => [args.p_after_sent_at, args.p_after_id])).toEqual([
    [null, null], ...rows.map(row => [row.sent_at, row.id]),
  ])
  const writes = io.rpc.mock.calls.filter(([name]) => name === 'gridex_record_z04l_overdue_task_v1')
  expect(writes.map(([, args]) => [args.p_company_id, args.p_request_id]))
    .toEqual(rows.map(row => [row.company_id, row.id]))
})

it('rejects a backwards Z04L cursor even when its UUID increases within the millisecond', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
    candidates = [
      [{ ...z03(3), sent_at: '2027-01-01T09:00:00.123002Z' }],
      [{ ...z03(4), sent_at: '2027-01-01T09:00:00.123001Z' }],
      [z03(5)],
    ]
    const result = await createInboundOverdueTasks({ checkedAt, limit: 1 })
    expect(result).toMatchObject({ unavailable: ['z04_overdue'], deferred: [] })
    expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_z04l_watch_candidates_v1')).toHaveLength(2)
    expect(String(error.mock.calls[0]?.[0])).toContain('z04l_cursor_stalled')
  } finally {
    error.mockRestore()
  }
})

it('reports the rest as deferred when the page limit is reached', async () => {
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  candidates = [[z03(3), z03(4)], [z03(5), z03(6)], [z03(7)]]
  const result = await createInboundOverdueTasks({ checkedAt, limit: 2, z04MaxPages: 2 })
  expect(result).toMatchObject({ z04Overdue: 4, deferred: ['z04_overdue'], unavailable: [] })
  expect(io.rpc.mock.calls.filter(call => call[0] === 'gridex_z04l_watch_candidates_v1')).toHaveLength(2)
})

it('aborts with an error when the cursor does not advance', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.rpc.mockImplementation(async (name: string) => ({ data: answer(name), error: null }))
  candidates = [[z03(3), z03(4)], [z03(3), z03(4)], [z03(5)]]
  const result = await createInboundOverdueTasks({ checkedAt, limit: 2 })
  expect(result).toMatchObject({ unavailable: ['z04_overdue'], deferred: [] })
  expect(io.rpc.mock.calls.filter(call => call[0] === 'gridex_z04l_watch_candidates_v1')).toHaveLength(2)
  expect(String(error.mock.calls[0]?.[0])).toContain('z04l_cursor_stalled')
})

it('reports a candidate read failure as unavailable instead of zero work', async () => {
  io.rpc.mockImplementation(async (name: string) => name === 'gridex_z04l_watch_candidates_v1'
    ? { data: null, error: { message: 'synthetic read failure' } } : { data: answer(name), error: null })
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
    .mockResolvedValueOnce({ data: [z03(3)], error: null })
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: 'created', error: null })
    .mockResolvedValueOnce({ data: 0, error: null })
  const result = await createInboundOverdueTasks({ checkedAt })
  expect(result).toMatchObject({ ackOverdue: 0, z04Overdue: 1, failedWrites: 1 })
})
