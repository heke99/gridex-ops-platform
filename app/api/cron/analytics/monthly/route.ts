import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { addMonths, monthStart, readAnalyticsMonth } from '@/lib/analytics/utils'
import { runAnalyticsRequest } from '@/lib/analytics/internalJobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  const month = readAnalyticsMonth(request.nextUrl.searchParams, {
    monthsBefore: 11,
    defaultMonth: addMonths(monthStart(), -1),
  })
  if (month === null) {
    return NextResponse.json({ ok: false, error: 'Månaden måste anges som ÅÅÅÅ-MM.' }, { status: 400 })
  }
  let companies: string[]
  try {
    companies = await listAnalyticsCompanyIds()
  } catch (error) {
    return analyticsCronFailure('analytics/monthly', error)
  }
  const { failed } = await runAnalyticsCompanyBatch('analytics/monthly', companies, (companyId) =>
    runAnalyticsRequest(companyId, 'analytics/monthly', request.nextUrl.searchParams.has('month') ? month : null))
  return analyticsCronResponse({ month, companies: companies.length, failed })
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
