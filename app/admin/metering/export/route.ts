import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextResponse } from 'next/server'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { attachMeteringReportTimes, listCompanyMeteringValuesForExport, meteringValuesCsv } from '@/lib/admin/meteringReportTimes'

export const dynamic = 'force-dynamic'

/** PROV.A29: all of the selected company's metering values, paged without a silent limit, with both time bases and the report instant. */
export const GET = withProtectedCustomerMask(async function GET() {
  const context = await requirePermissionServer('metering.read')
  const { companyId } = await resolveAdminSelectedCompanyReadScope(context)
  if (!companyId) return NextResponse.json({ error: 'Välj ett bolag innan mätvärden exporteras.' }, { status: 400 })
  const values = await attachMeteringReportTimes(companyId, await listCompanyMeteringValuesForExport(companyId))
  return new NextResponse(`\ufeff${meteringValuesCsv(values)}`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="matvarden-rapporttid.csv"',
      'cache-control': 'no-store',
    },
  })
})
