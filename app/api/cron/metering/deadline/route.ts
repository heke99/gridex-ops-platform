import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { type NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { runInternalJob } from '@/lib/analytics/internalJobs'
import { stockholmHourForInstant } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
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
      await runInternalJob(companyId, job)
      return {}
    })
    return analyticsCronResponse({ checked: results.length, failed })
  } catch (error) {
    return analyticsCronFailure(job, error)
  }
}
