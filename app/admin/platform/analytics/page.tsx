import { adminProblem } from '@/lib/admin/adminProblem'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { readPlatformOverview } from '@/lib/analytics/platformOverview'
import { formatMwh, formatNumber } from '@/lib/analytics/utils'
import PlatformAnalyticsForms from './PlatformAnalyticsForms'

export const dynamic = 'force-dynamic'

function exactTotal(values: Array<number | null>): number | null {
  let total = 0
  for (const value of values) {
    if (value === null) return null
    total += value
  }
  return total
}

function countValue(value: number | null): string {
  return value === null ? 'Saknas' : formatNumber(value)
}

function volumeValue(value: number | null): string {
  return value === null ? 'Saknas' : formatMwh(value)
}

export default async function PlatformAnalyticsPage() {
  const admin = await requirePlatformAdminAccess()
  const rows = await readPlatformOverview()
  const header = <AdminHeader title="Plattformsanalys" subtitle="Följ volymer, prognoser och uppgifternas kvalitet för varje bolag." userEmail={admin.email} workspaceMode="platform" />
  return (
    <div className="min-h-screen">
      {header}
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        {admin.isPlatformAdmin && admin.roles.some(isPlatformSuperAdminRole) && <Link className="inline-flex rounded-xl bg-emerald-800 px-4 py-2 text-sm font-bold text-white" href="/admin/platform/analytics/activity">Verksamhetsstatistik</Link>}
        <PlatformAnalyticsForms />
        {rows === null ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            {adminProblem('GX-PLATFORM-ANALYTICS-01', 'Bolagsunderlaget kunde inte bekräftas. Försök igen.')}
          </p>
        ) : <PlatformAnalyticsOverview rows={rows} />}
      </div>
    </div>
  )
}

function PlatformAnalyticsOverview({ rows }: { rows: NonNullable<Awaited<ReturnType<typeof readPlatformOverview>>> }) {
  const totalForecast = exactTotal(rows.map(row => row.forecastKwh))
  const totalActual = exactTotal(rows.map(row => row.actualKwh))
  const missingValues = exactTotal(rows.map(row => row.missingMeteringValues))
  const openIssues = exactTotal(rows.map(row => row.openIssues))
  const customerBlockers = exactTotal(rows.map(row => row.customerBlockers))
  const customers = exactTotal(rows.map(row => row.customers))
  const failedEdiel = exactTotal(rows.map(row => row.failedEdiel))
  const unresolvedEdiel = exactTotal(rows.map(row => row.unresolvedEdiel))
  const companyRows = rows.slice(0, 250)
  const issueRows = openIssues === null ? [] : rows
    .filter(row => row.openIssues !== null && row.openIssues > 0)
    .sort((a, b) => (b.openIssues ?? 0) - (a.openIssues ?? 0) || a.companyId.localeCompare(b.companyId))
  const leadingCompany = issueRows[0]

  return (
    <>
      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card label="Aktiva elbolag" value={formatNumber(rows.filter((row) => String(row.companyStatus).toLowerCase() === 'active').length)} hint={`${formatNumber(rows.length)} bolag totalt`} />
        <Card label="Kunder totalt" value={countValue(customers)} hint={customers === null ? 'Ofullständigt underlag' : 'Alla bolag i översikten'} />
        <Card label="Prognosvolym" value={volumeValue(totalForecast)} hint={totalActual === null ? 'Faktiskt utfall saknas' : `${formatMwh(totalActual)} faktiskt utfall`} />
        <Card label="Öppna avvikelser" value={countValue(openIssues)} hint={openIssues === null ? 'Ofullständigt underlag' : 'Registrerade datakvalitetsavvikelser'} />
      </section>
      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card label="Misslyckade Ediel" value={countValue(failedEdiel)} hint={failedEdiel === null ? 'Ofullständigt underlag' : 'Meddelanden med felstatus'} />
        <Card label="Olösta Ediel" value={countValue(unresolvedEdiel)} hint={unresolvedEdiel === null ? 'Ofullständigt underlag' : 'Meddelanden som väntar på åtgärd eller svar'} />
        <Card label="Kundblockerare" value={countValue(customerBlockers)} hint={customerBlockers === null ? 'Ofullständigt underlag' : 'Öppna blockerare'} />
        <Card label="Saknade mätvärden" value={countValue(missingValues)} hint={missingValues === null ? 'Ofullständigt underlag' : 'Månadens mätvärdesstatistik'} />
        <Card label="Bolag med flest öppna avvikelser"
          value={openIssues === null ? 'Saknas' : leadingCompany?.companyName ?? 'Inga öppna avvikelser'}
          hint={openIssues === null ? 'Ofullständigt underlag' : leadingCompany ? `${countValue(leadingCompany.openIssues)} öppna avvikelser` : 'Datakvalitet'} />
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-5">
          <h2 className="text-lg font-black text-slate-950">Bolag</h2>
          {companyRows.length < rows.length && (
            <p className="mt-1 text-sm font-semibold text-slate-600">Visar {formatNumber(companyRows.length)} av {formatNumber(rows.length)} bolag</p>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
              <tr>
                <th className="px-5 py-4">Bolag</th>
                <th className="px-5 py-4">Kunder</th>
                <th className="px-5 py-4">Mätpunkter</th>
                <th className="px-5 py-4">Prognos</th>
                <th className="px-5 py-4">Saknade mätvärden</th>
                <th className="px-5 py-4">Öppna avvikelser</th>
                <th className="px-5 py-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {companyRows.map(row => (
                <tr key={row.companyId}>
                  <td className="px-5 py-4"><Link href={`/admin/platform/companies/${row.companyId}/analytics`} className="font-black text-emerald-800 hover:underline">{row.companyName}</Link></td>
                  <td className="px-5 py-4">{countValue(row.customers)}</td>
                  <td className="px-5 py-4">{countValue(row.meteringPoints)}</td>
                  <td className="px-5 py-4">{volumeValue(row.forecastKwh)}</td>
                  <td className="px-5 py-4">{countValue(row.missingMeteringValues)}</td>
                  <td className="px-5 py-4">{countValue(row.openIssues)}</td>
                  <td className="px-5 py-4">{row.companyStatus ?? 'okänd'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-5">
          <h2 className="text-lg font-black text-slate-950">Bolag med mest avvikelser</h2>
          <p className="mt-1 text-sm font-semibold text-slate-600">
            {openIssues === null ? 'Rangordningen saknas eftersom avvikelseunderlaget är ofullständigt.' : 'Sorterat på öppna datakvalitetsavvikelser.'}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
              <tr>
                <th className="px-5 py-4">Bolag</th>
                <th className="px-5 py-4">Öppna avvikelser</th>
                <th className="px-5 py-4">Misslyckade Ediel</th>
                <th className="px-5 py-4">Olösta Ediel</th>
                <th className="px-5 py-4">Saknade mätvärden</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {issueRows.slice(0, 10).map((row) => (
                <tr key={row.companyId}>
                  <td className="px-5 py-4"><Link href={`/admin/platform/companies/${row.companyId}/analytics`} className="font-black text-emerald-800 hover:underline">{row.companyName}</Link></td>
                  <td className="px-5 py-4">{countValue(row.openIssues)}</td>
                  <td className="px-5 py-4">{countValue(row.failedEdiel)}</td>
                  <td className="px-5 py-4">{countValue(row.unresolvedEdiel)}</td>
                  <td className="px-5 py-4">{countValue(row.missingMeteringValues)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function Card({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-black text-slate-700">{label}</p>
      <p className="mt-2 text-3xl font-black tracking-tight text-slate-950">{value}</p>
      <p className="mt-2 text-xs font-bold text-slate-500">{hint}</p>
    </div>
  )
}
