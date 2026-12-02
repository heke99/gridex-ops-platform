import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { runCompanyForecast } from '@/lib/forecasting/forecastRuns'
import { readAnalyticsMonth } from '@/lib/analytics/utils'
import { hasCustomerAnalyticsData } from '@/lib/analytics/monthlyMetricsBuilder'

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
  const { results, failed } = await runAnalyticsCompanyBatch('forecast/run', companies, async (companyId) => {
    if (!(await hasCustomerAnalyticsData(companyId))) return { items: 0, missing: 0, skipped: 'no_customer_data' }
    return { ...(await runCompanyForecast({ companyId, periodStart: month })) }
  })
  return analyticsCronResponse({ month, results, failed })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
