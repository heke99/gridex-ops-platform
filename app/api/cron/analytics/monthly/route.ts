import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { buildCompanyMonthlyMetrics, rebuildMeteringMonthlyConsumption } from '@/lib/analytics/monthlyMetricsBuilder'
import { addMonths, monthStart, readAnalyticsMonth } from '@/lib/analytics/utils'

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
  const { failed } = await runAnalyticsCompanyBatch('analytics/monthly', companies, async (companyId) => {
    // Corrections can arrive for any of the last 12 months; refresh their rollup
    // (it feeds the forecast history) before closing the month.
    await rebuildMeteringMonthlyConsumption(companyId, addMonths(month, -11), month)
    await buildCompanyMonthlyMetrics(companyId, month)
    return {}
  })
  return analyticsCronResponse({ month, companies: companies.length, failed })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
