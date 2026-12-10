import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { scanCompanyDataQuality } from '@/lib/analytics/dataQuality'
import { readAnalyticsMonth } from '@/lib/analytics/utils'
import { runDailyMeteringControl, runPermissionDayBoundarySweep } from '@/lib/metering/dailyMeteringControl'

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
  // Den dagliga mätvärdeskontrollen och dygnsskiftessvepet (steg 9) körs i samma dagliga jobb per bolag. Saknas databasfunktionerna larmar de och bolaget räknas som misslyckat.
  const { results, failed } = await runAnalyticsCompanyBatch('data-quality/scan', companies, async (companyId) => ({
    ...(await scanCompanyDataQuality(companyId, month)),
    meteringControl: await runDailyMeteringControl({ companyId }),
    permissionDayBoundary: await runPermissionDayBoundarySweep({ companyId }),
  }))
  return analyticsCronResponse({ month, results, failed })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
