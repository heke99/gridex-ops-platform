import { beforeEach, expect, it, vi } from 'vitest'
import { updateEdielMessageStatus, updateEdielTestRunStatus } from '@/lib/ediel/db'

const from = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

// Simulate the row as it exists at UPDATE time, after the admin read.
const events: Record<string, unknown>[] = []
let current: Record<string, unknown>
const original = { id: 'm', company_id: 'A', direction: 'outbound', environment: 'test', test_flag: 1, status: 'queued' }
const run = { id: 'r', company_id: 'A', environment: 'test', environment_type: 'agt_test', is_stale: false,
  status: 'running', configuration_snapshot_id: 'snap', completed_at: null }
const cancelMessage = () => updateEdielMessageStatus({ actorUserId: 'user', edielMessageId: 'm', status: 'cancelled',
  agtCancellation: { companyId: 'A', expectedStatus: 'queued' } })
const cancelRun = () => updateEdielTestRunStatus({ actorUserId: 'user', companyId: 'A', testRunId: 'r', status: 'cancelled',
  agtCancellation: { expectedStatus: 'running', snapshotId: 'snap' } })

beforeEach(() => {
  vi.resetAllMocks()
  events.length = 0
  from.mockImplementation(() => {
    let patch: Record<string, unknown> = {}
    let matches = true
    return {
      update(value: Record<string, unknown>) { patch = value; return this },
      eq(key: string, value: unknown) { matches &&= current[key] === value; return this },
      is(key: string, value: unknown) { matches &&= current[key] === value; return this },
      select() { return this },
      maybeSingle() { return { data: matches ? current : null, error: null } },
      insert(event: Record<string, unknown>) { events.push(event); return this },
      single() {
        if (!matches) return { error: new Error('row_changed') }
        current = { ...current, ...patch }
        return { data: current, error: null }
      },
    }
  })
})

it.each([{ status: 'sent' }, { status: 'provider_accepted' }, { company_id: 'B' },
  { environment: 'production' }, { test_flag: 0 }, { direction: 'inbound' }])(
  'does not cancel a message if the stored row changed %j', async patch => {
    current = { ...original, ...patch }
    await expect(cancelMessage()).rejects.toThrow('row_changed')
    expect(current).toEqual({ ...original, ...patch })
    expect(from).toHaveBeenCalledOnce()
  },
)
it.each([{ status: 'passed' }, { status: 'failed' }, { status: 'cancelled' }, { is_stale: true },
  { environment_type: 'tgt_test' }, { company_id: 'B' }, { configuration_snapshot_id: 'other' },
  { completed_at: '2026-12-19T13:00:00Z' }])('preserves a concurrently changed test run %j', async patch => {
  current = { ...run, ...patch }
  await expect(cancelRun()).rejects.toThrow('row_changed')
  expect(current).toEqual({ ...run, ...patch })
})
it('can cancel the still active attempt in its original snapshot', async () => {
  current = run
  expect(await cancelRun()).toMatchObject({ status: 'cancelled', id: 'r', company_id: 'A' })
})

it('cancels the unchanged queued message and records a scoped audit event', async () => {
  current = original
  expect(await cancelMessage()).toMatchObject({ company_id: 'A', id: 'm', status: 'cancelled' })
  expect(events).toEqual([expect.objectContaining({ company_id: 'A', ediel_message_id: 'm', created_by: 'user' })])
})
