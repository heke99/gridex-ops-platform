import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/automation/scheduledAuth', () => ({ authorizeScheduledRequest: () => true }))

import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'

const path = '/api/cron/ediel/recipient-checks'
const privateReason = 'private@example.invalid'
const blocked = { status: 'blocked', reason: privateReason }
const held = { outcome: 'held', reason: privateReason }
const checked = { outcome: 'checked' }
const registry = { verified: 0, contacts: 129, retired: 0, held: 129, stopped: 'done' }
const rechecked = { switching: 0, metering: 0, held: 2, stopped: 'enough' }
const result = { checked: 0, unclear: 0, held: 3, stopped: 'time' }

async function run(summary: object, ok: boolean, job = path) {
  const request = new NextRequest('https://unit.invalid' + job, { headers: { 'user-agent': 'vercel-cron/1.0' } })
  const body = { ok: true, ...summary }
  const action = vi.fn(async () => Response.json(body))
  const response = await observeScheduledJob(request, action)
  expect(action).toHaveBeenCalledTimes(1)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(body)
  expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_record_scheduled_outcome_v1', {
    p_job: job, p_ok: ok, p_started_at: expect.any(String),
  })
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  const logged = JSON.stringify([vi.mocked(console.error).mock.calls, rpc.mock.calls])
  vi.restoreAllMocks()
  expect(logged).not.toContain(privateReason)
})

describe('scheduled work returning HTTP 200 without progress', () => {
  it.each([
    { summary: { registry, result: { checked: 4 } }, stage: 'registry', count: 129 },
    { summary: { rechecked }, stage: 'rechecked', count: 2 },
    { summary: { result }, stage: 'recipients', count: 3 },
    { summary: { result: [held, blocked] }, stage: 'results', count: 2 },
    { summary: { results: [held, held] }, stage: 'results', count: 2 },
    { summary: { result: { results: [blocked, blocked] } }, stage: 'results', count: 2 },
  ])('alerts on $stage without exposing the reason or retrying', async ({ summary, stage, count }) => {
    await run(summary, false)
    expect(console.error).toHaveBeenCalledExactlyOnceWith('gridex_scheduled_job_all_blocked', { path, stage, count })
  })

  it.each([
    { registry: { ...registry, verified: 1 } },
    { rechecked: { ...rechecked, switching: 1 } },
    { rechecked: { ...rechecked, metering: 1 } },
    { result: { ...result, checked: 1 } },
    { result: { ...result, held: 0, stopped: 'idle' } },
    { result: { results: [held, checked] } },
    { result: [blocked, { ...blocked, reason: 'different' }] },
    { results: [], history: [held, held] },
    { result: { results: [{ outcome: 'skipped_locked' }] } },
  ])('does not alarm on idle, historical, mixed or progressing work %#', async (summary) => {
    await run(summary, true)
    expect(console.error).not.toHaveBeenCalled()
  })

  const full = '/api/cron/ediel/actor-readiness?mode=full'
  const routes = { prepared: 0, opened: 0, held: 129, failed: 0, remaining: 0, heldReasons: { [privateReason]: 129 } }
  it.each([
    { summary: routes, ok: false },
    { summary: { ...routes, heldReasons: {} }, ok: false },
    { summary: { ...routes, remaining: 2, heldReasons: { [privateReason]: 129, next_run: 2 } }, ok: false },
    { summary: { ...routes, heldReasons: { first: 1, second: 128 } }, ok: true },
    { summary: { ...routes, held: 0, remaining: 4, heldReasons: { next_run: 4 } }, ok: true },
    { summary: { ...routes, prepared: 1 }, ok: true },
    { summary: { ...routes, opened: 1 }, ok: true },
  ])('inspects actual grid-owner route counts in the full actor run %#', async ({ summary, ok }) => {
    await run({ mode: 'full', result: { actor_readiness: { ok: true, gridOwnerRoutes: summary } } }, ok, full)
    if (ok) expect(console.error).not.toHaveBeenCalled()
    else expect(console.error).toHaveBeenCalledExactlyOnceWith('gridex_scheduled_job_all_blocked',
      { path: full, stage: 'gridOwnerRoutes', count: 129 })
  })

  it('does not apply the grid owner counters to an unrelated job', async () => {
    await run({ result }, true, '/api/cron/gdpr/ai-retention')
  })
})
