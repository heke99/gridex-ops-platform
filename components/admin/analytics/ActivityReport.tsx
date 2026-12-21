import Link from 'next/link'
import { unstable_rethrow } from 'next/navigation'
import { activityReport, mandates } from '@/lib/analytics/activityReport'
import type { ActivityMode } from '@/lib/analytics/activityScope'

export type ActivityProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }
const paths = {
  company: '/admin/analytics',
  platform: '/admin/platform/analytics',
  whitelabel: '/admin/whitelabel',
}
const field = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium'
const link = 'font-semibold text-emerald-800 underline underline-offset-4'
const number = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })
const display = (value: number | null) => (value === null ? '—' : number.format(value))

export default async function ActivityReport({ mode, searchParams }: ActivityProps & { mode: ActivityMode }) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) {
    if (v !== undefined) for (const item of Array.isArray(v) ? v : [v]) params.append(k, item)
  }
  const path = paths[mode] + '/activity'
  let report
  try {
    report = await activityReport(mode, params)
  } catch (error) {
    unstable_rethrow(error)
    return (
      <div role="alert" className="p-8">
        Kontrollera datum och behörighet. Underlaget kunde inte hämtas.{' '}
        <Link className={link} href={path}>
          Återställ urval
        </Link>
      </div>
    )
  }
  const { current, previous, companies, platformId, platforms, lines } = report
  const query = new URLSearchParams({
    period: report.period,
    date: report.date,
    from: current.from,
    to: current.to,
    mandate: report.mandate,
  })
  if (platformId) query.set('platform', platformId)
  if (mode === 'company') query.set('expected_company_id', companies[0].id)
  const selected = params.get('company')
  const download = new URLSearchParams(query)
  if (selected) download.set('company', selected)
  const focus = lines
    .filter((row) =>
      [
        'Nya kunder vid första signering',
        'Nya kunder vid första leveransstart',
        'Avslut',
        mandates[report.mandate as keyof typeof mandates],
      ].includes(row.key),
    )
    .slice(0, 4)
  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-8">
      <header>
        <p className="text-sm font-bold text-emerald-800">
          {companies.length === 1 ? companies[0].name : companies.length + ' bolag'}
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">Verksamhetsstatistik</h1>
        <p className="mt-2 text-sm text-slate-600">
          {current.from} – {current.to} jämfört med {previous.from} – {previous.to}
        </p>
      </header>
      {platformId && platforms.length > 1 && (
        <form className="flex items-end gap-3">
          {Array.from(query)
            .filter(([key]) => key !== 'platform')
            .map(([key, value]) => (
              <input key={key} type="hidden" name={key} value={value} />
            ))}
          <label>
            Plattform
            <select className={field} name="platform" defaultValue={platformId}>
              {platforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button className="rounded-xl bg-slate-900 px-4 py-2 text-white">Byt plattform</button>
        </form>
      )}
      <form className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold">
        {platformId && <input type="hidden" name="platform" value={platformId} />}
        {selected && <input type="hidden" name="company" value={selected} />}
        <label>
          Period
          <select className={field} name="period" defaultValue={report.period}>
            {Object.entries({
              day: 'Dag',
              week: 'Vecka',
              month: 'Månad',
              year: 'År',
              custom: 'Eget intervall',
            }).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Datum i perioden
          <input className={field} type="date" name="date" defaultValue={report.date} />
        </label>
        <label>
          Fullmakter
          <select className={field} name="mandate" defaultValue={report.mandate}>
            {Object.entries({
              signed: 'Signerade',
              sent: 'Skickade nu',
              active: 'Aktiva nu',
              revoked: 'Återkallade',
              expired: 'Utgångna nu',
              created: 'Skapade',
            }).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Eget intervall från
          <input className={field} type="date" name="from" defaultValue={current.from} />
        </label>
        <label>
          Till och med
          <input className={field} type="date" name="to" defaultValue={current.to} />
        </label>
        <button className="rounded-xl bg-emerald-800 px-5 py-2.5 text-white">Visa</button>
      </form>
      {selected && (
        <Link className={link} href={path + '?' + query}>
          Visa alla behöriga bolag
        </Link>
      )}
      {companies.length > 1 && (
        <details>
          <summary className="cursor-pointer font-semibold">Visa ett bolag</summary>
          <div className="mt-2 flex flex-wrap gap-4">
            {companies.map((c) => (
              <Link className={link} key={c.id} href={path + '?' + query + '&company=' + c.id}>
                {c.name}
              </Link>
            ))}
          </div>
        </details>
      )}
      {!lines.length ? (
        <p>Inga bolag i urvalet.</p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {focus.map((row) => (
              <div key={row.key} className="rounded-2xl border border-slate-200 bg-white p-5">
                <dt className="text-sm font-semibold text-slate-600">{row.key}</dt>
                <dd className="mt-3 text-3xl font-bold tabular-nums">{display(row.current)}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-4">
            <h2 className="mr-auto text-xl font-bold">Nyckeltal per bolag</h2>
            <a className={link} href={path + '/export?' + download + '&format=xlsx'}>
              Hämta Excel
            </a>
            <a className={link} href={path + '/export?' + download + '&format=csv'}>
              Hämta CSV
            </a>
          </div>
          <p className="text-sm text-slate-600">
            Godkända och avvisade utskick avser hela meddelanden. Blandade transaktionsutfall ingår inte i dessa
            två mått. Avslut räknas vid kundens sista leveransslut oavsett orsak. Uppsägningar (alla typer)
            räknar varje avtal där kunden eller leverantören sade upp avtalet eller kunden ångrade sig i perioden,
            oavsett orsak och leveransdatum. Avvisade och avbrutna avtal räknas separat: avtal som avvisades eller
            vars kundflöde avbröts utan uppsägning eller ånger, till exempel vid arkivering. Ett avtal räknas i
            högst ett av de två måtten. Mätvärden avser aktuella
            versioner utanför karantän. Aktuell status jämförs inte bakåt. Streck betyder att värdet saknas eller
            inte kan jämföras.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Verksamhetsstatistik för vald period och föregående period</caption>
              <thead className="bg-slate-100">
                <tr>
                  {['Bolag', 'Nyckeltal', 'Vald period', 'Föregående', 'Skillnad'].map((k, i) => (
                    <th key={k} scope="col" className={'p-3 ' + (i > 1 ? 'text-right' : '')}>
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((row, index) => (
                  <tr className="border-t border-slate-100 even:bg-slate-50" key={index}>
                    <td className="p-3">{row.company}</td>
                    <th className="p-3 font-medium" scope="row">
                      {row.key}
                    </th>
                    {[
                      row.current,
                      row.previous,
                      row.current === null || row.previous === null ? null : row.current - row.previous,
                    ].map((v, i) => (
                      <td key={i} className="p-3 text-right tabular-nums">
                        {display(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
