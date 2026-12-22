import { type NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { alertOverdueMeterValues, runInvoiceDeadlineControl } from '@/lib/billing/invoiceDeadlineControl'
import { runDailyMeteringControl } from '@/lib/metering/dailyMeteringControl'
import { stockholmHourForInstant } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  // Vercel schedules in UTC. Only one invocation falls in the local deadline hour.
  const now = new Date()
  if (stockholmHourForInstant(now) !== 9) return NextResponse.json({ ok: true, skipped: true })

  const job = 'metering/deadline'
  try {
    const companies = await listAnalyticsCompanyIds()
    const { results, failed } = await runAnalyticsCompanyBatch(job, companies, async (companyId) => {
      // Independent controls: one failing never hides the other, and the company is still reported as failed.
      const settled = await Promise.allSettled([
        runDailyMeteringControl({ companyId, now }).then(result => alertOverdueMeterValues(result)),
        runInvoiceDeadlineControl({ companyId, now }),
      ])
      for (const result of settled) if (result.status === 'rejected') throw result.reason
      return {}
    })
    return analyticsCronResponse({ checked: results.length, failed })
  } catch (error) {
    return analyticsCronFailure(job, error)
  }
}
