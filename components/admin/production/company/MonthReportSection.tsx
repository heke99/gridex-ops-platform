import Link from 'next/link'
import { kronorFromOre } from '@/lib/production/oreText'
import { RETENTION_SOURCES, reportProblems, reportRows, type MonthReport, type ProductionRetention } from '@/lib/production/monthReport'

const minus = (text: string) => text.replace('-', '−')

/** Månadens summor för bolaget, med kontrollen att allt går ihop, och hur länge underlaget sparas. */
export default function MonthReportSection({ report, month, retention }: { report: MonthReport | null; month: string; retention: ProductionRetention | null }) {
  const problems = report ? reportProblems(report) : []
  return (
    <section id="manadsrapport" className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Månadsrapport</h2>
      <p>Summan för hela bolaget. En bokning hör till den månad då den gjordes.</p>
      <form action="#manadsrapport" className="flex flex-wrap items-end gap-3"><label className="grid gap-1"><span className="text-xs font-bold text-slate-700">Månad</span><input type="month" name="rapport" defaultValue={month} required className="rounded-2xl border border-slate-300 px-4 py-2" /></label><button className="rounded-2xl border border-slate-300 px-4 py-2 font-semibold">Visa</button></form>
      {report ? <>
        {problems.length ? <div role="alert" className="space-y-1 rounded-2xl border-2 border-red-600 bg-red-50 p-4 text-red-900"><p className="text-base font-bold">Rapporten går inte ihop. Använd den inte i bokföringen.</p>{problems.map(text => <p key={text}>{text}</p>)}</div>
          : <p role="status" className="rounded-2xl bg-emerald-50 p-4 text-emerald-900">Kontrollerat: rapporten går ihop.</p>}
        {report.finished ? null : <p>Månaden är inte slut. Summorna kan ändras.</p>}
        <table className="w-full max-w-2xl text-left"><thead className="sr-only"><tr><th>Rad</th><th>Belopp</th></tr></thead><tbody>
          {reportRows(report).map(row => <tr key={row.label} className={`border-t ${row.total ? 'font-bold' : ''} ${row.part ? 'text-slate-600' : ''}`}><td className={`py-2 pr-3 ${row.part ? 'pl-5' : ''}`}>{row.label}</td><td className="whitespace-nowrap py-2 text-right tabular-nums">{minus(kronorFromOre(row.ore))} kr</td></tr>)}
        </tbody></table>
        <p><a className="font-semibold underline" href={`/admin/billing/production/manadsrapport?manad=${report.month}`}>Hämta som fil (CSV)</a></p>
      </> : <p role="alert">Rapporten kunde inte läsas, eller så saknar du behörighet till den.</p>}
      {retention ? <details><summary className="cursor-pointer font-semibold">Så länge sparas underlaget</summary>
        <div className="mt-2 space-y-2">
          <p>Till och med det sjunde året efter det år då räkenskapsåret slutade. Inget tas bort automatiskt.</p>
          {retention.rows.some(row => row.keptThrough === null) ? <p>{retention.fiscalYearEnd ? 'Rader utan känt räkenskapsår sparas tills vidare.' : 'Räkenskapsårets slut är inte angivet. Allt sparas tills vidare.'} <Link className="underline" href="/admin/ediel/metering-retention">Räkenskapsårets slut</Link></p> : null}
          <ul>{retention.rows.map(row => <li key={`${row.source}${row.fiscalYearEnd}`}>{RETENTION_SOURCES[row.source] ?? 'Annat underlag'}: {row.records} st, sparas {row.keptThrough ? `till och med ${row.keptThrough}` : 'tills vidare'}</li>)}</ul>
        </div></details> : null}
    </section>
  )
}
