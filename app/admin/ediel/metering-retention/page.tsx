import { adminProblem } from '@/lib/admin/adminProblem'
// SV.09 och R5.14: hur länge mätvärden sparas, vad som får gallras och varför resten behålls.
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { listMeteringRetention, RETENTION_REASONS, RETENTION_ROLES, retentionErrorMessage } from '@/lib/gdpr/meteringRetention'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'
import { formatAdminDate } from '@/lib/ui/format'
import { saveFiscalYearEndAction } from './actions'

export const dynamic = 'force-dynamic'

const TITLE = 'Lagringstid för mätvärden'
const field = 'mt-1 block rounded border border-slate-400 p-2'
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined
const months = (value: number | null) => value === null ? 'ingen beslutad tid' : `${value} månader`

function requestedDay(value: string | undefined): string {
  try { return strictIsoDate(value) } catch { return currentStockholmCalendarDate() }
}

export default async function MeteringRetentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requireAdminPageAccess({ allOf: ['metering.read'] })
  const params = await searchParams
  if (!access.companyId) return <main className="p-6"><h1 className="text-xl font-semibold">{TITLE}</h1><p>Välj ett bolag.</p></main>
  const day = requestedDay(one(params.day)), error = one(params.error)
  const [list, canWrite] = await Promise.all([
    listMeteringRetention({ companyId: access.companyId, day, after: one(params.after) }).catch(() => null),
    canPresentCompanyOperationalAction({ allOf: [BILLING_SETTINGS_PERMISSION] }, access.companyId),
  ])
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <AdminHeader title={TITLE} subtitle="Vad som får gallras en viss dag, och varför resten behålls." />
      {error ? <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{retentionErrorMessage(error)}</p> : null}
      {params.ok ? <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">{one(params.ok) === 'removed' ? 'Räkenskapsårets slut är borttaget. Fakturadatum plus 18 månader används i stället.' : 'Räkenskapsårets slut är sparat.'}</p> : null}
      <p className="text-sm">Raderingen av mätvärden är inte påslagen. Listan är bara ett underlag, och den visar inga mätvärden.</p>
      {list ? <>
        {list.incomplete && <p role="alert">{adminProblem('GX-RETENTION-ROW','Listan är ofullständig. Vissa mätperioder saknar giltiga uppgifter.','repair')}</p>}
        <section aria-labelledby="tider" className="space-y-3 text-sm">
          <h2 id="tider" className="text-lg font-semibold">Så räknas tiden</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Mätvärden bakom en faktura: {months(list.policy.accountingMonths)} efter det kalenderår då räkenskapsåret slutade.</li>
            <li>Övriga mätvärden: {months(list.policy.otherMonths)} efter det kalenderår de avser.</li>
            <li>Mätvärden som tagits emot som energitjänsteföretag, eller i okänd roll, får inte gallras före {formatAdminDate('2029-01-01')}.</li>
            <li>{list.policy.fiscalYearEnd ? `Räkenskapsåret slutar ${formatAdminDate(list.policy.fiscalYearEnd)}, och samma månad varje år därefter.`
              : 'Räkenskapsårets slut är inte angivet. Fakturadatum plus 18 månader används i stället, så värdena kan sparas längre än nödvändigt.'}</li>
          </ul>
          {canWrite ? (
            <form action={saveFiscalYearEndAction} className="flex flex-wrap items-end gap-3">
              <label>Räkenskapsårets sista dag<input name="fiscal_year_end" type="date" defaultValue={list.policy.fiscalYearEnd ?? ''} className={field} /></label>
              <button name="intent" value="save" className="rounded border border-emerald-700 px-3 py-2">Spara</button>
              {list.policy.fiscalYearEnd ? <button name="intent" value="remove" className="rounded border px-3 py-2">Ta bort</button> : null}
            </form>
          ) : null}
        </section>
        <section aria-labelledby="lista" className="space-y-3">
          <h2 id="lista" className="text-lg font-semibold">Mätvärden per anläggning och år</h2>
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <label>Visa läget den dag<input name="day" type="date" required defaultValue={day} className={field} /></label>
            <button className="rounded border px-3 py-2">Visa</button>
          </form>
          {list.rows.length === 0 ? <p className="text-sm">Det finns inga mätvärden att visa.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b">{['Anläggning', 'År', 'Period', 'Roll', 'Tillstånd', 'Tidigaste dag', `Läget ${formatAdminDate(day)}`].map(head => <th key={head} scope="col" className="p-2">{head}</th>)}</tr></thead>
                <tbody>
                  {list.rows.map(row => (
                    <tr key={[row.facilityId, row.periodStart, row.periodEnd, ...row.permissionIds, ...row.reasonCodes].join()} className="border-b align-top">
                      <td className="p-2">{row.facilityId}</td>
                      <td className="p-2">{row.calendarYear}</td>
                      <td className="p-2">{formatAdminDate(row.periodStart)}–{formatAdminDate(new Date(Date.parse(row.periodEnd) - 1))}</td>
                      <td className="p-2">{row.roles.map(role => RETENTION_ROLES[role]).join(', ')}</td>
                      <td className="p-2">{row.permissionIds.length ? row.permissionIds.map(id => <span key={id} className="block break-all">{id}</span>) : '–'}</td>
                      <td className="p-2">{row.earliestErasureDay ? formatAdminDate(row.earliestErasureDay) : 'Okänd'}</td>
                      <td className="p-2">{row.erasable ? 'Får gallras' : `Behålls: ${row.reasonCodes.map(code => RETENTION_REASONS[code] ?? 'annat skäl').join('. ')}.`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.nextFacility ? <Link className="text-sm underline" href={`?${new URLSearchParams({ day, after: list.nextFacility })}`}>Visa fler anläggningar</Link> : null}
        </section>
      </> : <p role="alert">{adminProblem('GX-EDIEL-METERING-RETENTION-01', 'Uppgifterna kunde inte läsas. Försök igen.')}</p>}
    </main>
  )
}
