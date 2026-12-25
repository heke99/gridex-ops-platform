// r4456: 19.2
import { expect, it, vi } from 'vitest'
import { cron, jobs } from './helpers/cronHarness'
import { at, due, minutes } from './helpers/newYearSchedule'

it('runs every scheduled invocation in chronological order across New Year', async () => {
  const schedule = jobs.map(({ path }) => ({ path, times: new Set(due(path)) }))
  const failures: string[] = []
  let runs = 0
  try {
    await cron.start(at(0))
    for (const minute of minutes) {
      vi.setSystemTime(at(minute))
      for (const { path, times } of schedule) {
        if (!times.has(minute)) continue
        cron.reset()
        const { status, body } = await cron.run(path)
        runs++
        const health = path.endsWith('/system/health')
        if (
          status !== (health ? 503 : 200) ||
          (!health && body.ok === false) ||
          cron.errors.length ||
          cron.unsupported.length
        ) {
          failures.push(
            [minute, path, status, JSON.stringify(body).slice(0, 200), cron.errors[0], cron.unsupported[0]].join(' '),
          )
        }
        // The local series starts on 30 December. Health runs before the first
        // settlement backfills all four price areas for the rest of December.
        if (health)
          expect(body.checks.filter((c: { status: string }) => c.status === 'blocking')).toEqual([
            expect.objectContaining({ check_key: 'queue:ediel_delivery_uncertain', issue_count: 3 }),
            expect.objectContaining({ check_key: 'spot_reference_window_incomplete', issue_count: 4 }),
          ])
        if (path.endsWith('/billing/monthly'))
          expect(body).toMatchObject({ billingMonth: '2026-12', processed: 3, failed: 0, completed: 3 })
      }
    }
    expect(runs).toBe(3694)
    const after = await cron.run('/api/internal/system/health')
    expect(after.body.checks.filter((c: { status: string }) => c.status === 'blocking')).toEqual([
      expect.objectContaining({ check_key: 'queue:ediel_delivery_uncertain', issue_count: 3 }),
    ])
    expect(failures.slice(0, 6)).toEqual([])
    expect(
      (
        await cron
          .db()
          .query(
            "select price_area from spot_price_monthly_summaries where status='locked' and interval_count=2976 order by 1",
          )
      ).rows,
    ).toEqual(['SE1', 'SE2', 'SE3', 'SE4'].map((price_area) => ({ price_area })))
    expect((await cron.db().query('select id from customer_invoices')).rows).toEqual([])
  } finally {
    await cron.stop()
  }
}, 900000)
