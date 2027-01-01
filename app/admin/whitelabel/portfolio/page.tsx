import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { CustomerPortfolioPanel, PortfolioInsightsPanel } from '@/components/admin/analytics/CustomerPortfolioViews'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { getCustomerPortfolio, getCustomerPortfolioInsights, getWhiteLabelCompanyDetail, type WhiteLabelPlatformOption } from '@/lib/analytics/customerPortfolio'
import { formatMwh, formatNumber } from '@/lib/analytics/utils'
import { resolveWhiteLabelPortfolio, summarizeWhiteLabelOverview } from './scope'

export const dynamic = 'force-dynamic'

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }

const portfolioPath = '/admin/whitelabel/portfolio'

function queryFor(month: string, platform?: string, company?: string) {
  const query = new URLSearchParams({ month: month.slice(0, 7) })
  if (platform) query.set('platform', platform)
  if (company) query.set('company', company)
  return query.toString()
}

function PlatformPicker({ platforms, platformId, month }: {
  platforms: WhiteLabelPlatformOption[]
  platformId: string
  month: string
}) {
  if (platforms.length < 2) return null

  return (
    <form action={portfolioPath} method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="month" value={month.slice(0, 7)} />
      <label className="text-sm font-bold text-slate-700">
        Plattform
        <select name="platform" defaultValue={platformId} className="mt-1 block rounded-2xl border border-slate-300 px-3 py-2">
          {platforms.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">Byt plattform</button>
    </form>
  )
}

export default async function WhiteLabelPortfolioPage({ searchParams }: PageProps) {
  const admin = await requireAdminPageAccess({ anyOf: ['whitelabel.read'] })
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, entry)
  }
  const scope = await resolveWhiteLabelPortfolio(params, true)
  if (scope.state !== 'ready') {
    const recovery = scope.state === 'stale_company'
      ? `${portfolioPath}?${queryFor(scope.month, scope.platform.id)}`
      : scope.state === 'stale_platform' ? `${portfolioPath}?${queryFor(scope.month)}` : portfolioPath
    return (
      <div className="min-h-screen">
        <AdminHeader title="Portföljöversikt" userEmail={admin.email} />
        <div className="space-y-3 p-4 sm:p-6 xl:p-8">
          <p role="status" className="text-sm font-semibold text-slate-800">{scope.message}</p>
          {scope.state === 'incomplete' ? (
            <PlatformPicker platforms={scope.platforms} platformId={scope.platform.id} month={scope.month} />
          ) : scope.state !== 'no_platform' ? (
            <Link href={recovery} className="text-sm font-bold text-emerald-800 underline">
              {scope.state === 'stale_company' ? 'Visa alla bolag' : 'Välj portföljurval på nytt'}
            </Link>
          ) : null}
        </div>
      </div>
    )
  }

  const { platforms, platform, tenants, selected, from, month } = scope
  const detail = selected ? await getWhiteLabelCompanyDetail(() => Promise.all([
    getCustomerPortfolio(selected.companyId, from, month),
    getCustomerPortfolioInsights(selected.companyId, from, month),
  ])) : null
  const totals = summarizeWhiteLabelOverview(tenants)
  const href = (company?: string) => `${portfolioPath}?${queryFor(month, platform.id, company)}`
  const exportHref = `${portfolioPath}/export?${queryFor(month, platform.id, selected?.companyId)}`

  return (
    <div className="min-h-screen">
      <AdminHeader title={`Portföljöversikt – ${platform.name}`} subtitle="Endast läsbehörighet. Kunder, fullmakter, mätvärden och prognos för alla bolag under plattformen." userEmail={admin.email} workspaceName="Min plattform" />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <PlatformPicker platforms={platforms} platformId={platform.id} month={month} />
        <form action={portfolioPath} method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="platform" value={platform.id} />
          <label className="text-sm font-bold text-slate-700">
            Bolag
            <select name="company" defaultValue={selected?.companyId ?? ''} className="mt-1 block rounded-2xl border border-slate-300 px-3 py-2">
              <option value="">Alla bolag</option>
              {tenants.map((row) => <option key={row.companyId} value={row.companyId}>{row.companyName}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold text-slate-700">
            Månad
            <input type="month" name="month" defaultValue={month.slice(0, 7)} className="mt-1 block rounded-2xl border border-slate-300 px-3 py-2" />
          </label>
          <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">Visa</button>
        </form>

        {selected && !detail ? (
          <p role="status" className="text-sm font-semibold text-slate-800">
            {selected.companyName} har lämnat plattformen. Bara de sparade månadssiffrorna i översikten visas.{' '}
            <Link href={href()} className="font-bold text-emerald-800 underline">Visa alla bolag</Link>
          </p>
        ) : selected && detail ? (
          <>
            <p className="text-sm font-bold text-slate-600">
              <Link href={href()} className="text-emerald-800 underline">← Alla bolag</Link> · {selected.companyName} ·{' '}
              <a href={exportHref} className="text-emerald-800 underline">Exportera CSV</a>
            </p>
            <CustomerPortfolioPanel {...detail[0]} />
            <PortfolioInsightsPanel insights={detail[1]} />
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-slate-600">
              Alla bolag · <a href={exportHref} className="text-emerald-800 underline">Exportera CSV</a>
            </p>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Bolag" value={formatNumber(tenants.length)} />
              <Stat label="Aktiva kunder" value={formatNumber(totals.activeCustomers)} hint={`+${formatNumber(totals.newCustomers)} nya, −${formatNumber(totals.churnedCustomers)} lämnade`} />
              <Stat label="Fullmakter / mätvärdesbegäran" value={`${formatNumber(totals.poaRequested)} / ${formatNumber(totals.meteringRequestsTotal)}`} hint="Skapade fullmakter och skickade begäranden i månaden" />
              <Stat label="Prognos 12 mån" value={formatMwh(totals.forecast12mKwh)} hint={`Månad ${formatMwh(totals.forecastMonthKwh)} · 3 mån ${formatMwh(totals.forecast3mKwh)} · 6 mån ${formatMwh(totals.forecast6mKwh)}`} />
            </section>
            <div className="overflow-x-auto rounded-3xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-black uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Bolag</th>
                    <th className="px-4 py-3 text-right">Aktiva</th>
                    <th className="px-4 py-3 text-right">Nya</th>
                    <th className="px-4 py-3 text-right">Lämnade</th>
                    <th className="px-4 py-3 text-right">Netto</th>
                    <th className="px-4 py-3 text-right">Skapade fullmakter</th>
                    <th className="px-4 py-3 text-right">Giltiga fullmakter</th>
                    <th className="px-4 py-3 text-right">Mätvärdesbegäran</th>
                    <th className="px-4 py-3 text-right">Prognos månad</th>
                    <th className="px-4 py-3 text-right">3 mån</th>
                    <th className="px-4 py-3 text-right">6 mån</th>
                    <th className="px-4 py-3 text-right">12 mån</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {tenants.map((row) => (
                    <tr key={row.companyId}>
                      <td className="px-4 py-3 font-bold"><Link href={href(row.companyId)} className="text-emerald-800 underline">{row.companyName}</Link></td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.activeCustomers)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.newCustomers)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.churnedCustomers)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.netChange)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.poaRequested)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.poaActive)}</td>
                      <td className="px-4 py-3 text-right">{formatNumber(row.meteringRequestsTotal)}</td>
                      <td className="px-4 py-3 text-right">{formatMwh(row.forecastMonthKwh)}</td>
                      <td className="px-4 py-3 text-right">{formatMwh(row.forecast3mKwh)}</td>
                      <td className="px-4 py-3 text-right">{formatMwh(row.forecast6mKwh)}</td>
                      <td className="px-4 py-3 text-right">{formatMwh(row.forecast12mKwh)}</td>
                    </tr>
                  ))}
                  {tenants.length === 0 ? <tr><td colSpan={12} className="px-4 py-6 text-center font-semibold text-slate-500">Inga bolag är kopplade till plattformen ännu.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-black text-slate-700">{label}</p>
      <p className="mt-2 text-2xl font-black tracking-tight text-slate-950 tabular-nums">{value}</p>
      {hint ? <p className="mt-2 text-xs font-bold text-slate-500">{hint}</p> : null}
    </div>
  )
}
