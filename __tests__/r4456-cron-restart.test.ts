// r4456: 19.1
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { cron, jobs } from './helpers/cronHarness'
import { A, B, C } from './helpers/alarmMailDatabase'

beforeAll(() => cron.start(new Date('2026-12-01T00:00:00Z')), 180000)
afterAll(cron.stop)
it('keeps the operations list in schedule order', () => {
  const list = readFileSync('docs/ediel/schemalagda-jobb.md', 'utf8')
  expect([...list.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1])).toEqual(jobs.map((j) => j.path))
})
it.each(jobs)(
  '$path',
  async ({ path }) => {
    const name = path.split('?')[0].split('/').at(-1)!
    const job = path.replace('/api/cron/', '')
    const internal = cron.tracked && ['analytics/daily', 'analytics/monthly', 'forecast/run', 'data-quality/scan', 'metering/deadline'].includes(job)
    if (internal) vi.setSystemTime(new Date(job === 'forecast/run' ? '2026-12-07T04:05:00Z' : '2026-12-01T05:00:00Z'))
    if (name === 'deadline') vi.setSystemTime(new Date('2026-12-01T08:00:00Z'))
    if (name === 'alarm-mail') {
      await cron.db().exec(`set session_replication_role=replica;
     insert into ediel_drift_alarms(company_id,environment,alarm_kind,alarm_key,severity,summary)
       select id,'production','ack_deadline_overdue',id::text,'critical','Prov' from companies;
     set session_replication_role=origin;`)
    }

    // Some jobs consist of just one atomic RPC. Cut after a second request where there is one.
    const second = [
      'inbound-mail/cron',
      'drift-alarms',
      'email/outbox/process',
      'actor-readiness',
      'webhooks/dispatch',
      'grid-areas/import/cron',
      'analytics/daily',
      'analytics/monthly',
      'forecast/run',
      'metering/deadline',
      'scan',
      'ai-retention',
    ]
    // Månadskörningen läser först bolagen, varje bolags senaste start och öppna ärenden. Den sjätte begäran startar körningen.
    // De interna jobben läser bolagen tills en sida är tom, alltså två begäranden. Den tredje tar låset.
    const at = path.endsWith('/billing/monthly') ? 6 : internal ? 3 : second.some((suffix) => path.split('?')[0].endsWith('/' + suffix)) ? 2 : 1
    expect(await cron.interrupt(path, at)).toBe(true)
    // Advance beyond the original claim. Leave the database and lease rows intact.
    const hour = ['spot-prices', 'end-to-end', 'customer-data-purge', 'portal-retention']
    const monthly = path.endsWith('/billing/monthly')
    const area = path.endsWith('/grid-areas/import/cron')
    const minutes = monthly
      ? 361
      : hour.includes(name) || path.endsWith('/reconciliation/daily')
        ? 61
        : area || name === 'test-customer-wipe-storage'
          ? 11
          : 1
    vi.setSystemTime(Date.now() + minutes * 60000)
    if (internal) {
      // Only the lease of the interrupted job ages. The original claim must still exist.
      const lost = await cron.db().query(`update automation_locks
        set locked_at=locked_at-interval '61 minutes', expires_at=expires_at-interval '61 minutes'
        where lock_key like 'internal-job:%:' || $1 returning company_id`, [job])
      expect(lost.rows.length).toBeGreaterThan(0)
    }
    const pair = await Promise.all([cron.run(path), cron.run(path)])
    const replay = await cron.run(path)
    const exclusive =
      area ||
      ['end-to-end', 'customer-data-purge', 'portal-retention', 'test-customer-wipe-storage'].includes(name) ||
      path.endsWith('/reconciliation/daily')
    const ok = name === 'health' ? 503 : 200
    // Månadskörningen svarar 207 när den andra körningen håller ett bolag. Bolaget ska då stå som upptaget, aldrig som fel.
    const busy = monthly ? pair.filter((r) => r.status === 207) : []
    for (const r of busy) expect(r.body).toMatchObject({ ok: false, failed: 0, postponed: 0, busy: expect.any(Number) })
    expect(busy.length).toBeLessThan(2)
    expect(pair.filter((r) => !busy.includes(r)).map((r) => r.status).sort()).toEqual(busy.length ? [ok] : [ok, exclusive ? 409 : ok])
    expect(replay.status).toBe(ok)
    for (const { body, status } of [...pair, replay]) {
      if (status === 409) expect(body).toMatchObject({ code: 'automation_already_running' })
      else if (status === 503)
        expect(body.checks.filter((c: { status: string }) => c.status === 'blocking')).toEqual([
          expect.objectContaining({ check_key: 'queue:ediel_delivery_uncertain', issue_count: 3 }),
        ])
      else if (status !== 207) expect(body.ok).not.toBe(false)
      if (monthly)
        expect(body).toMatchObject({ processed: 3, failed: 0, approval_required: true, mode: 'prepare_only' })
    }
    if (monthly) expect(replay.body).toMatchObject({ completed: 3, busy: 0 })
    if (name === 'deadline') expect(replay.body.checked).toBe(3)
    if (path.endsWith('mode=gates')) expect(replay.body.result.capability_gates.selfTest.result).toBe('failed')
    if (internal) {
      const receipts = await cron.db().query(`select company_id, succeeded_at is not null as done, token is null as released
        from gridex_internal_jobs.periods where job=$1 order by company_id`, [job])
      expect(receipts.rows).toEqual([A, B, C].map(company_id => ({ company_id, done: true, released: true })))
    }
    expect(cron.errors).toEqual([])
    expect(cron.unsupported).toEqual([])
  },
  100000,
)

it('keeps the three uncertain deliveries in each queue and one alarm per company', async () => {
  const rows = async (sql: string) => (await cron.db().query(sql)).rows
  const companies = [A, B, C].map((company_id) => ({ company_id }))
  for (const table of ['manual_email_outbox', 'tenant_email_outbox', 'ediel_outbox']) {
    expect(await rows('select company_id from ' + table + " where status='delivery_uncertain' order by 1")).toEqual(
      companies,
    )
  }
  expect(await rows('select company_id from ediel_messages order by 1')).toEqual(companies)
  expect(
    await rows(
      "select company_id from ediel_drift_alarms where status='open' and alarm_kind='ack_deadline_overdue' order by 1",
    ),
  ).toEqual(companies)
  expect(
    await rows(
      "select m.company_id,count(distinct t.id)::int as deliveries from ops_alarm_mails m join tenant_email_outbox t on t.id=m.outbox_id where t.status='sent' group by 1 order by 1",
    ),
  ).toEqual(companies.map((c) => ({ ...c, deliveries: 1 })))
  expect(cron.provider).toHaveBeenCalledTimes(3)
  expect(
    await rows(
      "select company_id,count(distinct open_key)::int n,count(*)::int total from data_quality_issues where status='open' group by 1 order by 1",
    ),
  ).toEqual(companies.map((c) => ({ ...c, n: 2, total: 2 })))
  expect(
    await rows(
      "select price_area from spot_price_monthly_summaries where status='locked' and interval_count=2880 order by 1",
    ),
  ).toEqual(['SE1', 'SE2', 'SE3', 'SE4'].map((price_area) => ({ price_area })))
  expect(
    await rows("select distinct company_id from billing_automation_runs where status='completed' order by 1"),
  ).toEqual(companies)
  expect(
    await rows(
      "select status,metadata ? 'replacedBy' as replaced from billing_automation_runs where status<>'completed'",
    ),
  ).toEqual([{ status: 'failed', replaced: true }])
  expect(await rows('select id from customer_invoices')).toEqual([])
  expect(await rows('select id from customer_operation_tasks')).toEqual([])
  expect(await rows('select status from platform_data_import_runs')).toEqual([{ status: 'running' }])
  expect(await rows('select lock_key from automation_locks where expires_at>now()')).toEqual([])
})
