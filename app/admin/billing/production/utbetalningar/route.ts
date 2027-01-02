import { adminProblem } from '@/lib/admin/adminProblem'
import { NextResponse } from 'next/server'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { payoutsCsv, readApprovedPayouts } from '@/lib/production/payouts'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export const dynamic = 'force-dynamic'

/** Betalningslistan: bara godkända utbetalningar för det valda bolaget. */
export const GET = withProtectedCustomerMask(async function GET() {
  const context = await requirePermissionServer('billing_underlay.export')
  const { companyId } = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  if (!companyId) return NextResponse.json({ error: 'Välj ett bolag först.' }, { status: 400 })
  let approved: Awaited<ReturnType<typeof readApprovedPayouts>>
  try { approved = await readApprovedPayouts(companyId, context.userId) } catch (error) {
    if ((error as Error)?.message !== 'production_payout_list_incomplete') throw error
    return NextResponse.json({ error: adminProblem('GX-BILLING-F18', 'Listan ändrades medan den lästes. Ingen fil har skapats. Försök igen.') }, { status: 409 })
  }
  return new NextResponse(`\ufeff${payoutsCsv(approved)}`, { headers: {
    'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="utbetalningar-produktion.csv"', 'cache-control': 'no-store',
  } })
})
