import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { buildCompanyMonthlyMetrics } from '@/lib/analytics/monthlyMetricsBuilder'
import { scanCompanyDataQuality } from '@/lib/analytics/dataQuality'
import { refreshDashboardAlerts } from '@/lib/analytics/alerts'
import { addMonths, readAnalyticsMonth } from '@/lib/analytics/utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  const month = readAnalyticsMonth(request.nextUrl.searchParams, { monthsBefore: 1 })
  if (month === null) {
    return NextResponse.json({ ok: false, error: 'Månaden måste anges som ÅÅÅÅ-MM.' }, { status: 400 })
  }
  let companies: string[]
  try {
    companies = await listAnalyticsCompanyIds()
  } catch (error) {
    return analyticsCronFailure('analytics/daily', error)
  }
  const { results, failed } = await runAnalyticsCompanyBatch('analytics/daily', companies, async (companyId) => {
    await buildCompanyMonthlyMetrics(companyId, month)
    // Late values and back-dated supply changes still land in last month's figures.
    // Its stored portfolio forecast is never overwritten.
    await buildCompanyMonthlyMetrics(companyId, addMonths(month, -1))
    const quality = await scanCompanyDataQuality(companyId, month)
    await refreshDashboardAlerts(companyId)
    return { issues: quality.issues }
  })
  return analyticsCronResponse({ month, companies: results.length, results, failed })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
