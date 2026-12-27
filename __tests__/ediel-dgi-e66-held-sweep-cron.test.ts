// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), hållbarhet
// Ediel-driftcronen (befintlig route, oförändrad CRON_SECRET-auth) kör svepet för hållna DGI-E66
// per miljö med tidsbudget. Svepet ändrar inte driftkontrollernas HTTP-status: ett misslyckat svep
// står i sammanfattningen och larmas genom driftlarmen (held_dgi_e66_sweep).
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ jobs: vi.fn(), drift: vi.fn(), purge: vi.fn(), sweep: vi.fn(), alarms: vi.fn(), startDay: vi.fn(), sharing: vi.fn() }))
vi.mock('@/lib/analytics/internalJobs', () => ({ watchInternalJobs: io.jobs }))
vi.mock('@/lib/ediel/ops/driftAlarms', () => ({ runEdielDriftAlarms: io.drift }))
vi.mock('@/lib/ediel/retention/operationalLogRetention', () => ({ purgeEdielOperationalLogs: io.purge }))
vi.mock('@/lib/ediel/services/heldDgiE66Sweep', () => ({ sweepHeldDgiE66: io.sweep, raiseHeldDgiE66SweepAlarms: io.alarms }))
vi.mock('@/lib/ediel/services/heldSharingE66Sweep', () => ({ sweepHeldSharingE66: io.sharing }))
vi.mock('@/lib/ediel/energySharing/serviceRequest', () => ({ runDefaultEnergySharingStartDay: io.startDay }))

import { POST } from '@/app/api/cron/ediel/drift-alarms/route'

const request = (query = '?environment=production', secret: string | null = 'cron-secret') => new NextRequest(`https://ops.example.test/api/cron/ediel/drift-alarms${query}`,
  { method: 'POST', headers: secret ? { authorization: `Bearer ${secret}` } : {} })
const run = { company: 'x', reprocessed: ['m'], failed: [], claimedElsewhere: [], alreadySettled: [], status: 'done' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', 'cron-secret'); vi.stubEnv('EDIEL_CRON_SECRET', '')
  io.drift.mockImplementation(async ({ environment }: { environment: string }) => ({ environment, alarms: [], unavailable: {}, failedWrites: 0 }))
  io.jobs.mockResolvedValue({ completed: 0, failed: 0, alarms: 0 })
  io.purge.mockResolvedValue({})
  io.startDay.mockResolvedValue({ skipped: null, failedWrites: 0, runs: [] })
  io.sweep.mockImplementation(async ({ environment }: { environment: string }) => ({ environment, status: 'done', heldFound: 1,
    runs: [{ companyId: 'c1', assignmentId: 'a1', decision: 'approved', result: run }], companyIssues: [] }))
  io.alarms.mockResolvedValue({ raised: 0, resolved: 0, failedWrites: 0 })
  io.sharing.mockImplementation(async ({ environment }: { environment: string }) => ({ environment, heldFound: 0, reprocessed: [], companyIssues: [] }))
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

it.each([
  ['ediel_automation_actor_unavailable', 'failed'],
  ['held_dgi_e66_reprocess_failed', 'partial'],
  ['held_dgi_e66_discovery_failed', 'failed'],
] as const)('a sweep problem (%s) keeps the drift status, stays in the summary and is raised as an alarm', async (reason, status) => {
  const sweep = { environment: 'production', status, reason, heldFound: 2, runs: [], companyIssues: [{ companyId: 'c1', reason }] }
  io.sweep.mockResolvedValue(sweep)
  io.alarms.mockResolvedValue({ raised: 1, resolved: 0, failedWrites: 0 })
  const response = await POST(request())
  expect(response.status).toBe(200)
  expect(io.alarms).toHaveBeenCalledExactlyOnceWith(sweep)
  expect(await response.json()).toMatchObject({ ok: true, heldDgiE66: [{ status, reason, companyIssues: [{ companyId: 'c1', reason }], alarms: { raised: 1 } }] })
})

it('energidelningens startdag körs för den begärda miljön och redovisas, även när den misslyckas', async () => {
  const startDay = { skipped: null, failedWrites: 0, runs: [{ companyId: 'c1', assignmentId: 'a1', status: 'held', missing: ['z13_repeat_within_21_days'] }] }
  io.startDay.mockResolvedValue(startDay)
  expect(await (await POST(request())).json()).toMatchObject({ ok: true, energySharingStartDay: startDay })
  expect(io.startDay.mock.calls).toEqual([[['production']]])
  io.startDay.mockRejectedValue(new Error('x'))
  expect(await (await POST(request())).json()).toMatchObject({ energySharingStartDay: { error: 'energy_sharing_start_day_failed' } })
})

it('the drift checks alone still decide a degraded run', async () => {
  io.drift.mockResolvedValue({ environment: 'production', alarms: [], unavailable: { cron_missed: 'read failed' }, failedWrites: 0 })
  const response = await POST(request())
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ ok: false, heldDgiE66: [{ status: 'done' }] })
})

it('a thrown sweep is reported in the summary without changing the drift status', async () => {
  io.sweep.mockRejectedValue(new Error('sweep_import_failed'))
  const response = await POST(request())
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ ok: true, heldDgiE66: [{ status: 'failed', reason: 'sweep_import_failed' }] })
})

it('an unauthorized call runs neither the drift alarms nor the sweep', async () => {
  expect((await POST(request('?environment=production', null))).status).toBe(401)
  expect((await POST(request('?environment=production', 'wrong-secret'))).status).toBe(401)
  expect(io.drift).not.toHaveBeenCalled()
  expect(io.sweep).not.toHaveBeenCalled()
})

it('kör interna jobb bara för produktionsschemat med analysbehörighet', async () => {
  await POST(request('?environment=test'))
  expect(io.jobs).not.toHaveBeenCalled()
  vi.stubEnv('EDIEL_CRON_SECRET', 'only-ediel')
  await POST(request('?environment=production', 'only-ediel'))
  expect(io.jobs).not.toHaveBeenCalled()
  await POST(request())
  expect(io.jobs).toHaveBeenCalledOnce()
})

// r4456 25.21: energidelningens väntande mätvärden delar larm och tidsgräns med M-06.
it('fel i energidelningens svep larmas och öppna larm stängs inte då', async () => {
  const problem = { companyId: 'c2', reason: 'held_dgi_e66_reprocess_failed', messageIds: ['m2'] }
  io.sharing.mockResolvedValue({ environment: 'production', heldFound: 2, reprocessed: ['m1'], companyIssues: [problem] })
  expect(await (await POST(request())).json()).toMatchObject({ ok: true, heldDgiE66: [{ status: 'done', energySharing: { heldFound: 2, reprocessed: 1, failed: 1 } }] })
  expect(io.sharing.mock.calls[0][0]).toEqual(io.sweep.mock.calls[0][0])
  expect(io.alarms.mock.calls[0][0]).toMatchObject({ status: 'partial', companyIssues: [problem] })
  io.sharing.mockResolvedValue({ environment: 'production', heldFound: 0, reprocessed: [], companyIssues: [], unavailable: true })
  await POST(request())
  expect(io.alarms.mock.calls[1][0]).toMatchObject({ status: 'partial', companyIssues: [] })
})
