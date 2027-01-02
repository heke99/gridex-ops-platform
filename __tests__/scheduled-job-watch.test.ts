import { renderToStaticMarkup } from 'react-dom/server'
import { scheduledJobPanel } from '@/app/admin/system-health/scheduledJobPanel'
import { GET as tenantEmail } from '@/app/api/internal/email/outbox/process/route'
import { GET as manualEmail } from '@/app/api/internal/manual-email/outbox/process/route'
import { GET as health } from '@/app/api/internal/system/health/route'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import vercel from '@/vercel.json'
import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { nextScheduledTime, scheduledJobIssues, type ScheduledJobState } from '@/lib/ops/scheduledJobStatus'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'
import { platformAdminCheckDdl } from './helpers/platformAdminCheck'

vi.mock('@/lib/ops/health', () => ({
  getOpsHealth: async () => ({
    rows: [{ status: 'blocking', check_key: 'sample' }],
    schemaReady: true,
    checkVersion: 'v5',
  }),
}))

const io = vi.hoisted(() => {
  const insert = vi.fn().mockResolvedValue({ error: null })
  return { rpc: vi.fn(), prepare: vi.fn(), drain: vi.fn(), manual: vi.fn(), insert, from: () => ({ insert }) }
})
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: io.prepare }))
vi.mock('@/lib/email/emailOutbox', () => ({ processTenantEmailOutbox: io.drain }))
vi.mock('@/lib/email/manualEmailOutbox', () => ({ processManualEmailOutbox: io.manual }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const db = new PGlite()
const admin = randomUUID()
const ordinary = randomUUID()
const secret = randomUUID()
type Snapshot = { now: string; jobs: ScheduledJobState[] }
const slot = '2025-03-29T22:00:00Z'
const utc = (minutes: number) => new Date(Date.parse(slot) + minutes * 60000).toISOString()
const job = vercel.crons[0].path

async function snapshot(actor = admin) {
  return (await db.query<{ state: Snapshot }>('SELECT public.gridex_admin_scheduled_outcomes_v1($1) state', [actor]))
    .rows[0].state
}
async function record(job: string, started: string, ok: boolean) {
  await db.query('SELECT public.gridex_record_scheduled_outcome_v1($1,$2,$3)', [job, started, ok])
}
function request(path: string, automatic = true) {
  return new NextRequest('https://unit.invalid' + path, {
    headers: {
      authorization: 'Bearer ' + secret,
      'user-agent': automatic ? 'vercel-cron/1.0' : 'manual',
    },
  })
}

beforeAll(async () => {
  vi.stubEnv('CRON_SECRET', secret)
  await db.exec(`
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    ${platformAdminCheckDdl()}
    CREATE SCHEMA gridex_ediel_readiness;
    ${functionDdl('gridex_ediel_readiness.actor_is_super_admin_v1')}
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT current_setting('request.jwt.claim.role',true)
    $$;
    INSERT INTO auth.users(id) VALUES ('${admin}'),('${ordinary}');
    INSERT INTO public.user_profiles(id) VALUES ('${admin}'),('${ordinary}');
    INSERT INTO public.admin_users(user_id,role) VALUES ('${admin}','super_admin'),('${ordinary}','platform_admin');
    ${readMigration('20270120680693_scheduled_job_watch.sql')}
    UPDATE gridex_scheduled_watch.jobs SET enabled_at='${slot}';
    SET ROLE service_role;
    SET request.jwt.claim.role='service_role';
  `)
  io.rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('gridex_record_scheduled_outcome_v1')
    await record(args.p_job, args.p_started_at, args.p_ok)
    return { error: null }
  })
}, 60000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await db.close()
})

it('covers every configured path, including query variants and jobs that never started', async () => {
  const state = await snapshot()
  expect(state.jobs.map((row) => row.job).sort()).toEqual(vercel.crons.map((row) => row.path).sort())
  const overdue = scheduledJobIssues({ ...state, now: utc(32 * 1440) })
  expect(new Set(overdue.map((row) => row.title)).size).toBe(vercel.crons.length)
  expect(overdue.every((row) => !row.failed && row.action.length > 20)).toBe(true)
  for (const { path } of vercel.crons) {
    const source = readFileSync('app' + path.split('?')[0] + '/route.ts', 'utf8')
    expect(source).toMatch(/export async function GET\([^)]*\) \{\s*return observeScheduledJob\(request,/)
  }
  expect(scheduledJobIssues({ ...state, now: utc(5) })).toEqual([])
  expect(
    scheduledJobIssues({ ...state, now: utc(6) })
      .map((row) => row.path)
      .sort(),
  ).toEqual(
    vercel.crons
      .filter((r) => nextScheduledTime(r.schedule, Date.parse(slot)) === Date.parse(utc(1)))
      .map((r) => r.path)
      .sort(),
  )
})

it.each([
  ['0-58/2 * * * *', '2025-03-30T00:58:37Z', '2025-03-30T01:00:00Z'],
  ['3-58/5 * * * *', '2025-03-30T00:58:00Z', '2025-03-30T01:03:00Z'],
  ['20 */6 * * *', '2025-03-30T00:20:00Z', '2025-03-30T06:20:00Z'],
  ['50 4 1 * *', '2025-12-01T04:50:00Z', '2026-01-01T04:50:00Z'],
  ['5 4 * * 1', '2025-03-24T04:05:00Z', '2025-03-31T04:05:00Z'],
  ['0 7,8 * * *', '2025-10-26T07:00:00Z', '2025-10-26T08:00:00Z'],
])('computes the first due UTC minute for %s', (schedule, input, expected) => {
  expect(nextScheduledTime(schedule, Date.parse(input))).toBe(Date.parse(expected))
})

it('keeps one failure through repeats, ignores old replies and closes on newer success', async () => {
  await record(job, utc(2), false)
  await record(job, utc(2), false)
  await record(job, utc(4), false)
  await record(job, utc(3), true)
  const issues = async (min: number) =>
    scheduledJobIssues({ ...(await snapshot()), now: utc(min) }).filter((row) => row.path === job)
  expect(await issues(5)).toMatchObject([{ failed: true, since: Date.parse(utc(2)) }])
  await record(job, utc(6), true)
  await record(job, utc(5), false)
  expect(await issues(12)).toEqual([])
  expect(await issues(13)).toMatchObject([{ failed: false, since: Date.parse(utc(8)) }])
  await record(job, utc(14), false)
  expect(await issues(14)).toMatchObject([{ failed: true, since: Date.parse(utc(14)) }])
})

it('rejects unauthorized reads, unknown jobs, future receipts and direct writes', async () => {
  await expect(snapshot(ordinary)).rejects.toMatchObject({ code: '42501' })
  await expect(record('unknown', slot, true)).rejects.toMatchObject({ code: '22023' })
  await expect(record(job, '2999-01-01T00:00:00Z', true)).rejects.toMatchObject({ code: '22023' })
  await expect(db.exec('DELETE FROM gridex_scheduled_watch.jobs')).rejects.toMatchObject({ code: '42501' })
  for (const role of ['anon', 'authenticated']) {
    const grants = await db.query(
      `SELECT has_function_privilege($1,'public.gridex_record_scheduled_outcome_v1(text,timestamptz,boolean)','execute') writer,
      has_function_privilege($1,'public.gridex_admin_scheduled_outcomes_v1(uuid)','execute') reader`,
      [role],
    )
    expect(grants.rows).toEqual([{ writer: false, reader: false }])
  }
})

it.each(vercel.crons)('records a real outcome for $path without consuming the original response', async ({ path }) => {
  const response = Response.json({ ok: true })
  const result = await observeScheduledJob(request(path), async () => response)
  expect(result).toBe(response)
  expect(await result.json()).toEqual({ ok: true })
  expect(io.rpc.mock.lastCall?.[1]).toEqual({ p_job: path, p_started_at: expect.any(String), p_ok: true })
  const current = (await snapshot()).jobs.find((row) => row.job === path)!
  expect(current.started_at).not.toBeNull()
  expect(current.failed_since).toBeNull()
})

it('never confuses manual, unconfigured or unauthorized calls with scheduled work', async () => {
  const before = io.rpc.mock.calls.length
  for (const req of [
    request(job, false),
    request(job + '&other=true'),
    new NextRequest('https://unit.invalid' + job, { headers: { 'user-agent': 'vercel-cron/1.0' } }),
  ]) {
    const handler = vi.fn(async () => Response.json({ ok: false }, { status: 401 }))
    expect((await observeScheduledJob(req, handler)).status).toBe(401)
    expect(handler).toHaveBeenCalledOnce()
  }
  expect(io.rpc.mock.calls.length).toBe(before)
})

it.each([
  [503, { ok: true }],
  [207, { ok: false }],
  [200, { ok: false }],
  [200, { ok: true, result: { failed: 1 } }],
] as const)('reports HTTP %s or partial errors without storing their content', async (status, body) => {
  const call = vi.fn(async () => Response.json(body, { status }))
  expect((await observeScheduledJob(request(job), call)).status).toBe(status)
  expect(call).toHaveBeenCalledOnce()
  expect(io.rpc.mock.lastCall?.[1]).toEqual({ p_job: job, p_started_at: expect.any(String), p_ok: false })
})

it('preserves the original exception and never replays a job if its receipt cannot be written', async () => {
  const failure = Error('simulated')
  const call = vi.fn(async () => {
    throw failure
  })
  io.rpc.mockRejectedValueOnce(Error('unavailable'))
  await expect(observeScheduledJob(request(job), call)).rejects.toBe(failure)
  expect(call).toHaveBeenCalledOnce()
  expect(io.rpc.mock.lastCall?.[1].p_ok).toBe(false)
})

it('renders a single item and next step for two consecutive failed health calls, only for the superadmin', async () => {
  const path = '/api/internal/system/health'
  for (let i = 0; i < 2; i++) {
    const response = await health(request(path))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false })
  }
  io.rpc.mockImplementationOnce(async (name, args) => {
    expect(name).toBe('gridex_admin_scheduled_outcomes_v1')
    return { data: await snapshot(args.p_actor_user_id), error: null }
  })
  const html = renderToStaticMarkup(await scheduledJobPanel(admin))
  expect(html.match(/Systemets driftkontroll/g)).toHaveLength(1)
  expect(html).toContain('Läs fel och blockeringar längre ned på sidan.')
  expect(html).not.toContain(path)
  io.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } })
  expect(await scheduledJobPanel(ordinary)).toBeNull()
  io.rpc.mockRejectedValueOnce(Error('unavailable'))
  expect(renderToStaticMarkup(await scheduledJobPanel(admin))).toContain('Kontrollera databasanslutningen')
})

it.each([
  ['/api/internal/webhooks/dispatch', { data: { fanout: { failed: 1 } } }],
  ['/api/internal/webhooks/dispatch', { data: { deliveries: { failed: 1 } } }],
  ['/api/internal/webhooks/dispatch', { data: { deliveries: { deliveryUncertain: 1 } } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { sModeEndWatch: { error: 'failed' } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { energySharingStartDay: { error: 'failed' } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { sModeEndWatch: { tasks: [{ ok: false }] } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { energySharingStartDay: { runs: [{ status: 'failed' }] } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { internalJobs: { failed: 1 } }],
  ['/api/cron/ediel/drift-alarms?environment=production', { heldDgiE66: [{ energySharing: { failed: 1 } }] }],
  ['/api/cron/ediel/drift-alarms?environment=production', { releasedE66: [{ error: 'failed' }] }],
  ['/api/internal/inbound-mail/cron?environment=test', { result: { results: [{ outcome: 'partial' }] } }],
  ['/api/internal/inbound-mail/cron?environment=test', { result: { failedJobs: 1 } }],
  ['/api/internal/inbound-mail/cron?environment=test', { result: { debug: { configurationError: 'missing' } } }],
  ['/api/cron/ediel/recipient-checks', { result: { stopped: 'lost' } }],
  ['/api/cron/ediel/recipient-checks', { registry: { stopped: 'failed' }, rechecked: { stopped: 'done' }, result: { stopped: 'done' } }],
  ['/api/cron/ediel/recipient-checks', { registry: { stopped: 'done' }, rechecked: { stopped: 'failed' }, result: { stopped: 'done' } }],
] as const)('counts partial HTTP 200 on %s and accepts healthy recovery', async (path, detail) => {
  for (const [summary, expected] of [
    [{ ok: true, ...detail }, false],
    [
      {
        ok: true,
        data: { deliveries: { failed: 0 } },
        result: { failedJobs: 0, results: [{ outcome: 'skipped_locked' }] },
        sModeEndWatch: { skipped: 'before_effective_date' },
        registry: { stopped: 'done' },
        rechecked: { stopped: 'done' },
      },
      true,
    ],
  ] as const) {
    const response = await observeScheduledJob(request(path), async () => Response.json(summary))
    expect(await response.json()).toEqual(summary)
    expect(io.rpc.mock.lastCall?.[1]).toEqual({ p_job: path, p_started_at: expect.any(String), p_ok: expected })
  }
})

it('counts withdrawal preparation failure and deferral while still draining and preserving the public result', async () => {
  const path = '/api/internal/email/outbox/process'
  const result = { sent: 0, failed: 0, errors: [] }
  io.drain.mockResolvedValue(result)
  io.prepare
    .mockRejectedValueOnce(Error('simulation'))
    .mockResolvedValueOnce({ deferred: 1 })
    .mockResolvedValueOnce({ deferred: 0 })
  for (const ok of [false, false, true]) {
    const response = await tenantEmail(request(path))
    expect(response.status).toBe(200)
    expect((await response.json()).ok).toBe(true)
    expect(io.insert.mock.lastCall?.[0].status).toBe(ok ? 'completed' : 'completed_with_errors')
    expect(io.rpc.mock.lastCall?.[1]).toEqual({ p_job: path, p_started_at: expect.any(String), p_ok: ok })
  }
  expect(io.drain).toHaveBeenCalledTimes(3)
})

it('counts provider errors omitted from the public summary of a manual outbox run', async () => {
  const path = '/api/internal/manual-email/outbox/process'
  io.manual.mockResolvedValueOnce({ sent: 0, failed: 0, errors: ['simulation'] })
  const response = await manualEmail(request(path))
  expect(response.status).toBe(200)
  expect(JSON.stringify(await response.json())).not.toContain('simulation')
  expect(io.rpc.mock.lastCall?.[1]).toEqual({ p_job: path, p_started_at: expect.any(String), p_ok: false })
})
