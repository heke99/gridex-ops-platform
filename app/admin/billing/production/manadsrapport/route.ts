import { NextResponse } from 'next/server'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { readMonthReport, reportCsv } from '@/lib/production/monthReport'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { parseBillingMonth } from '@/lib/time/stockholm'

export const dynamic = 'force-dynamic'

/** Månadsrapporten som fil, bara för det valda bolaget. */
export const GET = withProtectedCustomerMask(async function GET(request: Request) {
  const context = await requirePermissionServer('billing_underlay.read')
  const { companyId } = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  if (!companyId) return NextResponse.json({ error: 'Välj ett bolag först.' }, { status: 400 })
  let month: string
  try { month = parseBillingMonth(new URL(request.url).searchParams.get('manad') ?? '').value } catch { return NextResponse.json({ error: 'Välj en månad.' }, { status: 400 }) }
  const report = await readMonthReport(companyId, context.userId, month)
  return new NextResponse(`\ufeff${reportCsv(report)}`, { headers: {
    'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="produktion-${month}.csv"`, 'cache-control': 'no-store',
  } })
})
