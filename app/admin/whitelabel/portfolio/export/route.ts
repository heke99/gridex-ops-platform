import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { getCustomerPortfolio, getWhiteLabelCompanyDetail, portfolioMonthsCsv } from '@/lib/analytics/customerPortfolio'
import { resolveWhiteLabelPortfolio, whiteLabelOverviewCsv } from '../scope'

export const dynamic = 'force-dynamic'

export const GET = withProtectedCustomerMask(async function GET(request: NextRequest) {
  await requireAdminPageAccess({ anyOf: ['whitelabel.read'] })
  const scope = await resolveWhiteLabelPortfolio(request.nextUrl.searchParams)
  if (scope.state !== 'ready') {
    const status = scope.state === 'invalid' ? 400 : scope.state === 'incomplete' ? 503 : 404
    const error = scope.state === 'stale_company' ? 'Bolaget tillhör inte plattformen.' : scope.message
    return NextResponse.json({ error }, { status })
  }

  const { from, month, platform, selected, tenants } = scope
  const subject = selected ? selected.companyId : `plattform-${platform.id}`
  let csv: string
  if (selected) {
    const portfolio = await getWhiteLabelCompanyDetail(() => getCustomerPortfolio(selected.companyId, from, month))
    if (!portfolio) return NextResponse.json({ error: 'Bolaget har lämnat plattformen. Bara översikten kan exporteras.' }, { status: 404 })
    csv = portfolioMonthsCsv(portfolio.months, portfolio.forecastMonths)
  } else {
    csv = whiteLabelOverviewCsv(platform.id, month, tenants)
  }
  return new NextResponse(`\ufeff${csv}`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="kundportfolj-${subject}-${month.slice(0, 7)}.csv"`,
      'cache-control': 'no-store',
    },
  })
})
