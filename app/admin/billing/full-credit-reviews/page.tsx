import { accessRefusal } from '@/lib/admin/accessRefusal'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import FullCreditFinanceReview from './FullCreditFinanceReview'

export const dynamic = 'force-dynamic'

type Props = { searchParams: Promise<{ intent?: string | string[] }> }

export default async function FullCreditFinanceReviewPage({ searchParams }: Props) {
  const financePermission = 'billing_adjustment.full_credit_decide'
  const admin = await requirePermissionServer(financePermission)
  // This financial permission is granted explicitly to the selected company.
  if (!admin.permissions.includes(financePermission)) redirect(accessRefusal.fullCredit)
  const canReadBilling = admin.isPlatformAdmin || admin.permissions.includes('billing_underlay.read')
  const { intent } = await searchParams
  const requestedId = typeof intent === 'string' ? intent.trim() : ''
  const intentId = UUID_PATTERN.test(requestedId) ? requestedId.toLowerCase() : null

  return (
    <div className="min-h-screen bg-slate-50/60">
      <AdminHeader title="Ekonomigranskning av helkredit" userEmail={admin.email} />
      <main className="mx-auto max-w-4xl space-y-4 p-4 lg:p-6">
        <Link href={canReadBilling ? '/admin/billing' : '/admin'} className="text-sm font-semibold underline">
          {canReadBilling ? 'Till fakturor' : 'Till översikten'}
        </Link>
        <form method="get" action="/admin/billing/full-credit-reviews"
          className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <label className="min-w-0 flex-1 text-sm">
            <span className="font-semibold text-slate-950">Ärende-ID</span>
            <input name="intent" defaultValue={requestedId.length <= 36 ? requestedId : ''} required maxLength={36}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">
            Öppna ärende
          </button>
          {intent !== undefined && !intentId
            ? <p role="alert" className="w-full text-sm text-amber-900">Ange ett giltigt ärende-ID från helkreditbegäran.</p>
            : null}
        </form>
        {intentId ? <FullCreditFinanceReview key={intentId} intentId={intentId} /> : null}
      </main>
    </div>
  )
}
