import { NextResponse } from 'next/server'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { payoutsCsv, readPayoutOverview } from '@/lib/production/payouts'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export const dynamic = 'force-dynamic'

/** Betalningslistan: bara godkända utbetalningar för det valda bolaget. */
export const GET = withProtectedCustomerMask(async function GET() {
  const context = await requirePermissionServer('billing_underlay.export')
  const { companyId } = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  if (!companyId) return NextResponse.json({ error: 'Välj ett bolag först.' }, { status: 400 })
  const overview = await readPayoutOverview(companyId, context.userId)
  return new NextResponse(`\ufeff${payoutsCsv(overview)}`, { headers: {
    'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="utbetalningar-produktion.csv"', 'cache-control': 'no-store',
  } })
})
