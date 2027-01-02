import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { readAnalyticsMonth } from '@/lib/analytics/utils'
import { runAnalyticsRequest } from '@/lib/analytics/internalJobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  if (request.nextUrl.searchParams.get('company_id')) {
    return NextResponse.json({ ok: false, error: 'company_id accepteras inte i cron. Använd platform admin UI för bolagsspecifika körningar.' }, { status: 400 })
  }
  const month = readAnalyticsMonth(request.nextUrl.searchParams, { monthsAfter: 1 })
  if (month === null) {
    return NextResponse.json({ ok: false, error: 'Månaden måste anges som ÅÅÅÅ-MM.' }, { status: 400 })
  }
  let companies: string[]
  try {
    companies = await listAnalyticsCompanyIds()
  } catch (error) {
    return analyticsCronFailure('forecast/run', error)
  }
  const { results, failed } = await runAnalyticsCompanyBatch('forecast/run', companies, (companyId) =>
    runAnalyticsRequest(companyId, 'forecast/run', request.nextUrl.searchParams.has('month') ? month : null))
  return analyticsCronResponse({ month, results, failed })
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
