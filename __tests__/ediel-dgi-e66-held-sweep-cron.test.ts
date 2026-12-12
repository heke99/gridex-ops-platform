// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), hållbarhet
// Ediel-driftcronen (befintlig route, oförändrad CRON_SECRET-auth) kör svepet för hållna DGI-E66
// per miljö med tidsbudget, och ett misslyckat svep döljs aldrig bakom en grön körning.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ drift: vi.fn(), purge: vi.fn(), sweep: vi.fn() }))
vi.mock('@/lib/ediel/ops/driftAlarms', () => ({ runEdielDriftAlarms: io.drift }))
vi.mock('@/lib/ediel/retention/operationalLogRetention', () => ({ purgeEdielOperationalLogs: io.purge }))
vi.mock('@/lib/ediel/services/heldDgiE66Sweep', () => ({ sweepHeldDgiE66: io.sweep }))

import { POST } from '@/app/api/cron/ediel/drift-alarms/route'

const request = (query = '?environment=production', secret: string | null = 'cron-secret') => new NextRequest(`https://ops.example.test/api/cron/ediel/drift-alarms${query}`,
  { method: 'POST', headers: secret ? { authorization: `Bearer ${secret}` } : {} })
const run = { company: 'x', reprocessed: ['m'], failed: [], claimedElsewhere: [], alreadySettled: [], status: 'done' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', 'cron-secret'); vi.stubEnv('EDIEL_CRON_SECRET', '')
  io.drift.mockImplementation(async ({ environment }: { environment: string }) => ({ environment, alarms: [], unavailable: {}, failedWrites: 0 }))
  io.purge.mockResolvedValue({})
  io.sweep.mockImplementation(async ({ environment }: { environment: string }) => ({ environment, status: 'done', heldFound: 1,
    runs: [{ companyId: 'c1', assignmentId: 'a1', decision: 'approved', result: run }] }))
})
afterEach(() => vi.unstubAllEnvs())

it('runs the held DGI-E66 sweep for the requested environment with a time budget and reports it', async () => {
  const before = Date.now()
  const response = await POST(request())
  expect(response.status).toBe(200)
  expect(io.sweep).toHaveBeenCalledTimes(1)
  const [input] = io.sweep.mock.calls[0]
  expect(input.environment).toBe('production')
  expect(input.deadlineMs).toBeGreaterThan(before)
  expect(input.deadlineMs).toBeLessThanOrEqual(Date.now() + 60_000)
  const body = await response.json()
  expect(body).toMatchObject({ ok: true, heldDgiE66: [{ environment: 'production', status: 'done', heldFound: 1,
    runs: [{ companyId: 'c1', assignmentId: 'a1', decision: 'approved', status: 'done', reprocessed: 1, failed: 0, claimedElsewhere: 0 }] }] })
})

it('sweeps both environments when none is requested', async () => {
  await POST(request(''))
  expect(io.sweep.mock.calls.map(([input]) => input.environment)).toEqual(['production', 'test'])
})

it('a failed sweep degrades the run instead of hiding behind a green status', async () => {
  io.sweep.mockResolvedValue({ environment: 'production', status: 'failed', reason: 'ediel_automation_actor_unavailable', heldFound: 2, runs: [] })
  const response = await POST(request())
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ ok: false, heldDgiE66: [{ status: 'failed', reason: 'ediel_automation_actor_unavailable' }] })
})

it('an unauthorized call runs neither the drift alarms nor the sweep', async () => {
  expect((await POST(request('?environment=production', null))).status).toBe(401)
  expect((await POST(request('?environment=production', 'wrong-secret'))).status).toBe(401)
  expect(io.drift).not.toHaveBeenCalled()
  expect(io.sweep).not.toHaveBeenCalled()
})
