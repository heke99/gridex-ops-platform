import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { readAnalyticsMonth } from '@/lib/analytics/utils'
import { refreshMeteringPermissionLocks, runDailyMeteringControl, runPermissionDayBoundarySweep } from '@/lib/metering/dailyMeteringControl'
import { runAnalyticsRequest } from '@/lib/analytics/internalJobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  const month = readAnalyticsMonth(request.nextUrl.searchParams)
  if (month === null) {
    return NextResponse.json({ ok: false, error: 'Månaden måste anges som ÅÅÅÅ-MM.' }, { status: 400 })
  }
  let companies: string[]
  try {
    companies = await listAnalyticsCompanyIds()
  } catch (error) {
    return analyticsCronFailure('data-quality/scan', error)
  }
  // Dygnsskiftet för tillstånd är oberoende av analys och mätvärdeskontroll.
  // Vänta in alla kontroller för bolaget innan ett fel lämnas till batchens felhantering.
  const { results, failed } = await runAnalyticsCompanyBatch('data-quality/scan', companies, async (companyId) => {
    const now = new Date()
    const [quality, metering, permissions, locks] = await Promise.allSettled([
      runAnalyticsRequest(companyId, 'data-quality/scan', request.nextUrl.searchParams.has('month') ? month : null),
      runDailyMeteringControl({ companyId, now }),
      runPermissionDayBoundarySweep({ companyId, now }),
      refreshMeteringPermissionLocks(companyId),
    ])
    if (quality.status === 'rejected') throw quality.reason
    if (metering.status === 'rejected') throw metering.reason
    if (permissions.status === 'rejected') throw permissions.reason
    if (locks.status === 'rejected') throw locks.reason
    return { ...quality.value, meteringControl: metering.value, permissionDayBoundary: permissions.value, permissionLocks: locks.value }
  })
  return analyticsCronResponse({ month, results, failed })
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
