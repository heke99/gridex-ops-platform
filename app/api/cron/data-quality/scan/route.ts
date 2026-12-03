import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { scanCompanyDataQuality } from '@/lib/analytics/dataQuality'
import { readAnalyticsMonth } from '@/lib/analytics/utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  const month = readAnalyticsMonth(request.nextUrl.searchParams)
  if (month === null) {
    return NextResponse.json({ ok: false, error: 'Månaden måste anges som ÅÅÅÅ-MM.' }, { status: 400 })
  }
  const companies = await listAnalyticsCompanyIds()
  const results = []
  for (const companyId of companies) {
    results.push({ companyId, ...(await scanCompanyDataQuality(companyId, month)) })
  }
  return NextResponse.json({ ok: true, month, results })
}

export async function GET(request: NextRequest) {
  return POST(request)
}
