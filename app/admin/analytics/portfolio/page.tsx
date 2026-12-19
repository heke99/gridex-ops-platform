import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { CustomerPortfolioPanel, PortfolioInsightsPanel } from '@/components/admin/analytics/CustomerPortfolioViews'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { getCustomerPortfolio, getCustomerPortfolioInsights } from '@/lib/analytics/customerPortfolio'
import { addMonths, monthStart } from '@/lib/analytics/utils'

export const dynamic = 'force-dynamic'

type PageProps = { searchParams: Promise<{ month?: string }> }

export default async function CustomerPortfolioPage({ searchParams }: PageProps) {
  const admin = await requireAdminPageKeyAccess('analytics.workspace')
  const companyId = admin.companyId
  const params = await searchParams
  const month = monthStart(params.month)

  if (!companyId) {
    return <div className="p-8">Bolag saknas.</div>
  }

  const exportParams = new URLSearchParams({ month: month.slice(0, 7), expected_company_id: companyId })
  const from = addMonths(month, -11)
  const [portfolio, insights] = await Promise.all([
    getCustomerPortfolio(companyId, from, month),
    getCustomerPortfolioInsights(companyId, from, month),
  ])

  return (
    <div className="min-h-screen">
      <AdminHeader title="Portföljöversikt" subtitle="Aktiva, nya och lämnade kunder per månad, fullmakter, mätvärdesbegäranden och förbrukningsprognos framåt." userEmail={admin.email} />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <Link className="inline-flex rounded-xl bg-emerald-800 px-4 py-2 text-sm font-bold text-white" href="/admin/analytics/activity">Verksamhetsstatistik</Link>
        <form className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-bold text-slate-700">
            Månad
            <input type="month" name="month" defaultValue={month.slice(0, 7)} className="mt-1 block rounded-2xl border border-slate-300 px-3 py-2" />
          </label>
          <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">Visa</button>
          <a href={`/admin/analytics/portfolio/export?${exportParams}`} className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-black text-slate-800 hover:bg-slate-50">Exportera CSV</a>
        </form>
        <CustomerPortfolioPanel {...portfolio} />
        <PortfolioInsightsPanel insights={insights} />
      </div>
    </div>
  )
}
