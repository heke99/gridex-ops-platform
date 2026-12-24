// OPS-1711-36: manual reprocessing reports the processing receipt and the queue-status sync separately,
// with the reason when the sync abstains, and never overrides a worker's lock.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ jobs: [] as Array<Record<string, unknown>>, process: vi.fn(), closeCase: vi.fn(), redirect: vi.fn((target: string): never => { throw new Error(`REDIRECT:${target}`) }) }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'synthetic-admin' }) }))
vi.mock('@/lib/inbound-mail/edielInboundProcessor', () => ({ processInboundEmailMessage: io.process }))
vi.mock('@/lib/inbound-mail/unreadableMailCase', async original => ({ ...await original<object>(), closeUnreadableMailCase: io.closeCase }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'inbound_processing_jobs') throw new Error(`unexpected table ${table}`)
  const filters: Array<(row: Row) => boolean> = []
  let patch: Row | null = null
  const run = () => {
    const hits = io.jobs.filter(row => filters.every(filter => filter(row)))
    if (patch) for (const row of hits) Object.assign(row, patch)
    return hits.map(row => ({ ...row }))
  }
  const query: Record<string, unknown> = {
    select: () => query, update: (value: Row) => { patch = value; return query },
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
    is: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
    in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
    order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
  }
  return query
} } }))

import { reprocessInboundEmailAction } from '@/app/admin/inbound-mail/actions'
import { describeInboundReprocessFeedback } from '@/lib/inbound-mail/reprocessFeedback'

const MESSAGE = '36000000-0000-4000-8000-000000000001'
async function reprocess() {
  const form = new FormData()
  form.set('id', MESSAGE)
  await expect(reprocessInboundEmailAction(form)).rejects.toThrow('REDIRECT:')
  return new URL(String(io.redirect.mock.calls.at(-1)?.[0]), 'https://synthetic.invalid')
}

beforeEach(() => {
  io.redirect.mockClear()
  io.closeCase.mockReset().mockResolvedValue(undefined)
  io.process.mockReset().mockResolvedValue({ status: 'processed', companyId: null, parseResultId: null })
  io.jobs = [{ id: 'job-1', inbound_email_message_id: MESSAGE, status: 'manual_review', locked_by: null, locked_at: null, updated_at: '2026-11-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z' }]
})

describe('OPS-1711-36 reprocess feedback', () => {
  it('reports a synchronised queue status after reprocessing an idle job', async () => {
    const target = await reprocess()
    expect(target.pathname).toBe(`/admin/inbound-mail/${MESSAGE}`)
    expect(target.searchParams.get('reprocess')).toBe('processed')
    expect(target.searchParams.get('job_sync')).toBe('synced')
    expect(io.jobs[0]).toMatchObject({ status: 'done' })
  })

  it('reports the reason when a worker holds the job and leaves the lock untouched', async () => {
    Object.assign(io.jobs[0], { status: 'processing', locked_by: 'worker:z', locked_at: '2026-11-01T00:00:01Z' })
    const target = await reprocess()
    expect(target.searchParams.get('reprocess')).toBe('processed')
    expect(target.searchParams.get('job_sync')).toBe('worker_owns_job')
    expect(io.jobs[0]).toMatchObject({ status: 'processing', locked_by: 'worker:z' })
    expect(io.process).toHaveBeenCalledTimes(1)
  })

  it('reports when no active job exists', async () => {
    io.jobs = []
    expect((await reprocess()).searchParams.get('job_sync')).toBe('no_active_job')
  })

  it('closes the case about an unreadable mail once it is handled, never while it is under review', async () => {
    await reprocess()
    expect(io.closeCase.mock.calls).toEqual([[{ mailId: MESSAGE, companyId: null, resolution: 'mail_became_readable', actorUserId: 'synthetic-admin' }]])
    io.closeCase.mockClear()
    io.process.mockResolvedValue({ status: 'manual_review', companyId: null, parseResultId: null })
    await reprocess()
    expect(io.closeCase).not.toHaveBeenCalled()
  })

  it('describes processing receipt and queue status as separate lines and ignores unknown values', () => {
    expect(describeInboundReprocessFeedback({ reprocess: 'processed', job_sync: 'worker_owns_job' })).toEqual({
      processing: 'Ombearbetningen gav status: processed.',
      queue: 'Köstatusen uppdaterades inte: en arbetare håller jobbet. Vyn uppdateras när arbetaren har avslutat eller vid nästa avstämning.',
    })
    expect(describeInboundReprocessFeedback({ reprocess: '<script>', job_sync: 'bogus' })).toBeNull()
  })
})
