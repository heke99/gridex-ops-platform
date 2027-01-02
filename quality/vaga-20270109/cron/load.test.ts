import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import * as canonical from '../../../__tests__/helpers/fullCanonicalSchemaDatabase'
import { cron, jobs } from '../../../__tests__/helpers/cronHarness'
import { applyForwardMigration } from '../../../__tests__/helpers/forwardMigration'
import { current, observe, open, stats } from './database'

// One historical week from the first of the month covers monthly and Monday jobs.
// The database rejects source cutoffs in the future.
const start = Date.parse('2026-12-01T00:00:00Z')
function matches(field: string, value: number) {
  return field.split(',').some((term) => {
    const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(term)
    if (!m) throw Error('unsupported_schedule')
    const lo = m[1] === '*' ? 0 : Number(m[1])
    return (
      value >= lo && value <= (m[1] === '*' ? Infinity : Number(m[2] ?? lo)) && (value - lo) % Number(m[3] ?? 1) === 0
    )
  })
}
function due(minute: number) {
  const d = new Date(start + minute * 60000)
  const values = [d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCDay()]
  return jobs.filter((j) => j.schedule.split(' ').every((f, i) => matches(f, values[i])))
}
const calendar = Array.from({ length: 7 * 1440 }, (_, minute) => ({ minute, group: due(minute) }))
const times = new Map(jobs.map((j) => [j, calendar.filter((x) => x.group.includes(j))]))
const peak = [...calendar].sort((a, b) => b.group.length - a.group.length)[0]

it('mäter samtliga schemaposter, även under överlapp', async () => {
  vi.spyOn(canonical, 'createFullCanonicalDatabase').mockImplementation(open)
  const results: { ms: number; index: number; phase: string }[] = []
  let observing = false
  let monitor = Promise.resolve()
  try {
    await cron.start(new Date(start))
    const db = cron.db()
    for (const migration of [
      '20270120680650_cron_read_indexes',
      '20270120680658_shared_outbound_pause',
      '20270120680664_ediel_shared_pause',
      '20270120680665_mail_pause_reason',
      '20270120680684_cron_reuse_read_plans',
      '20270120680688_forecast_missing_basis_batch',
      '20270120680689_quality_alert_single_snapshot',
      '20270120680691_quality_source_plan',
      '20270120680693_scheduled_job_watch',
      '20270120680704_scheduled_alarm_mail',
      '20270120680705_scheduled_alarm_recovery',
    ])
      await applyForwardMigration(db, migration)
    await db.exec(readFileSync('quality/vaga-20270109/cron/seed.sql', 'utf8'))
    await db.exec(readFileSync('quality/vaga-20270109/cron/regression.sql', 'utf8'))
    const counts = (
      await db.query(`select (select count(*) from companies) companies,
      (select count(*) from grid_owners) owners,(select count(*) from customers) customers,
      (select count(*) from customer_supply_periods) periods`)
    ).rows
    expect(counts).toEqual([{ companies: 20, owners: 150, customers: 5000, periods: 5000 }])
    // Compile once outside the timed interval. Reuse the same transport boundaries
    // as cronHarness, including the spy for outbound messages.
    const localRequire = createRequire(import.meta.url)
    const email = await vi.importMock<typeof import('@/lib/email/providers')>('@/lib/email/providers')
    expect(email.getEmailProvider().sendEmail).toBe(cron.provider)
    const get: Record<string, (request: NextRequest) => Promise<Response>> = localRequire(
      process.env.GRIDEX_CRON_DATABASE + '/routes.cjs',
    )(
      (id: string) => {
        if (id === 'server-only') return {}
        if (id === 'nodemailer')
          return {
            createTransport() {
              throw Error('delivery_forbidden')
            },
          }
        if (id === 'imapflow')
          return {
            ImapFlow: class {
              constructor() {
                throw Error('mailbox_forbidden')
              }
            },
          }
        return localRequire(id)
      },
      { email, schema: await vi.importMock('@/lib/platform/schemaReadiness') },
    )
    for (const job of jobs) expect(get[job.path.split('?')[0]]).toBeTypeOf('function')
    const receipts = process.env.GRIDEX_CRON_RECEIPTS === '1'
    async function invoke(path: string) {
      const response = await get[path.split('?')[0]](
        new NextRequest('https://unit.invalid' + path, {
          headers: {
            authorization: 'Bearer ' + process.env.CRON_SECRET,
            ...(receipts ? { 'user-agent': 'vercel-cron/1.0' } : {}),
          },
        }),
      )
      return { status: response.status, body: await response.json() }
    }
    cron.reset()
    observing = true
    monitor = (async () => {
      while (observing) {
        await observe()
        await sleep(20)
      }
    })()
    async function run(job: (typeof jobs)[number], minute: number, phase: string) {
      const row = { tx: 0, locks: 0, waiting: 0 }
      const begin = performance.now()
      const result = await current.run(row, () => invoke(job.path))
      const ms = Math.ceil(performance.now() - begin)
      if (job.path === '/api/cron/billing/monthly') {
        expect(result.body).toMatchObject({ processed: 20, failed: 0, busy: 0, postponed: 0 })
        expect(new Set(result.body.results.map((row: { companyId: string }) => row.companyId)).size).toBe(20)
      }
      const health = job.path.endsWith('/system/health')
      const ok = result.status === 200 && result.body.ok !== false
      const record = { phase, index: jobs.indexOf(job) + 1, minute, ms, status: result.status, ok, ...row }
      console.info('CRON67', JSON.stringify(record))
      results.push(record)
      return ok || (health && result.status === 503 && Array.isArray(result.body.checks))
    }
    expect([...times.values()].every((slots) => slots.length > 0)).toBe(true)
    const checks: boolean[] = []
    for (const slot of calendar) {
      const first = slot.group.filter((job) => times.get(job)![0] === slot)
      if (first.length) {
        vi.setSystemTime(new Date(start + slot.minute * 60000))
        for (const job of first) checks.push(await run(job, slot.minute, 'alone'))
      }
      // Replay the peak on the next day, and a 37-job backlog one day later.
      // Keep time moving forward, including for weekly jobs on Monday.
      if (slot.minute === peak.minute + 1440 || slot.minute === peak.minute + 2880) {
        const overlap = slot.minute === peak.minute + 1440
        vi.setSystemTime(new Date(start + slot.minute * 60000))
        const group = overlap ? peak.group : jobs
        checks.push(...(await Promise.all(group.map((job) => run(job, slot.minute, overlap ? 'overlap' : 'backlog')))))
      }
    }
    console.info(
      'SUMMARY67',
      JSON.stringify({
        ...stats,
        jobs: jobs.length,
        peakJobs: peak.group.length,
        minute: peak.minute,
        errors: cron.errors.length,
        unsupported: cron.unsupported.length,
        calls: results.length,
      }),
    )
    expect(checks).toHaveLength(2 * jobs.length + peak.group.length)
    expect(checks.every(Boolean)).toBe(true)
    expect(cron.unsupported.length + cron.errors.length).toBe(0)
    expect(cron.provider).not.toHaveBeenCalled()
    expect(stats.samples).toBeGreaterThan(0)
    expect(stats.peak).toBeGreaterThan(1)
    // A successful scan already reconciles alerts. All synthetic companies
    // have missing readings, so each must have an open quality alert.
    expect((await db.query(`select count(distinct company_id) total from dashboard_alerts
      where source='gridex_data_quality' and status='open' and alert_type='data_quality'`)).rows).toEqual([{ total: 20 }])
    expect((await db.query('select count(*) total from customer_invoices')).rows).toEqual([{ total: 0 }])
    expect((await db.query('select deadlocks from pg_stat_database where datname=current_database()')).rows).toEqual([
      { deadlocks: 0 },
    ])
    if (receipts) {
      expect((await db.query('select count(*) total from gridex_scheduled_watch.jobs where started_at is not null')).rows)
        .toEqual([{ total: jobs.length }])
    }
    expect(results.filter((x) => x.ms > 10000)).toEqual([])
  } finally {
    observing = false
    await monitor
    await cron.stop()
  }
}, 900000)
