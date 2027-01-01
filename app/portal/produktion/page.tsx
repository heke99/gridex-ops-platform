import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { Fragment } from 'react'
import Link from 'next/link'
import SelfBillingDocument from '@/components/admin/customers/SelfBillingDocument'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { formatDate, formatKwh } from '@/lib/customer-portal/format'
import { readPortalProduction, readPortalProductionDay, type PortalProduction, type PortalProductionDay } from '@/lib/customer-portal/production'
import { kronorFromOre } from '@/lib/production/oreText'

export const dynamic = 'force-dynamic'

const card = 'rounded-3xl border border-slate-200 bg-white p-6 shadow-sm', kr = (ore: string | null) => ore === null ? 'Inte klart ännu' : `${kronorFromOre(ore)} kr`
const monthName = (month: string) => new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
const HOLDS: Record<string, string> = { vat_status_missing: 'Vi väntar på din momsuppgift. Kontakta oss så hjälper vi dig.', vat_status_needs_decision: 'Vi granskar din momsuppgift.' }
const BOOKINGS: Record<string, string> = { opening: 'Saldo från tidigare', credited: 'Ersättning', fee: 'Avgift', applied: 'Avdrag på elfaktura', reversed: 'Återfört från stoppad faktura', payout_approved: 'Utbetalning', payout_failed: 'Utbetalningen gick inte fram, beloppet är tillbaka', correction: 'Rättelse' }

const VAT: Record<string, string> = { exempt: 'Undantagen från moms', taxable: 'Momspliktig', outside_vat: 'Utanför momsen', foreign_seller: 'Säljare utanför Sverige' }
const number = (value: string) => value.replace('.', ','), clock = (at: string) => new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' }).format(new Date(at))

function Customer({ entry, day }: { entry: PortalProduction; day: PortalProductionDay | null }) {
  const balance = BigInt(entry.balanceOre)
  return (
    <>
      <section className={card}>
        <h2 className="text-lg font-semibold">{balance < BigInt(0) ? 'Att reglera på nästa faktura' : 'Sparat hos oss'}</h2>
        <p className="mt-2 text-3xl font-semibold tracking-tight">{kr(balance < BigInt(0) ? String(-balance) : entry.balanceOre)}</p>
        {entry.payouts.filter(p => p.status === 'approved').map((p, index) => <p key={index} className="mt-2 text-sm text-slate-600">{kr(p.amountOre)} är på väg till ditt konto{p.accountLastDigits ? ` som slutar på ${p.accountLastDigits}` : ''}{p.dueOn ? `. Betalas senast ${formatDate(p.dueOn)}` : ''}.</p>)}
        {entry.payouts.filter(p => p.status === 'confirmed' && p.completedAt).slice(0, 3).map((p, index) => <p key={index} className="mt-2 text-sm text-slate-600">{kr(p.amountOre)} betalades {formatDate(p.completedAt!)}{p.accountLastDigits ? ` till konto som slutar på ${p.accountLastDigits}` : ''}.</p>)}
        <p className="mt-4 text-sm text-slate-600">Moms: {entry.vat ? `${VAT[entry.vat.status] ?? 'Granskas'} sedan ${formatDate(entry.vat.validFrom)}${entry.vat.vatNumber ? `, momsnummer ${entry.vat.vatNumber}` : ''}` : 'Vi saknar din momsuppgift'}</p>
      </section>
      <section className="grid gap-5 md:grid-cols-2">
        {entry.months.map(month => {
          const kwh = month.lines.reduce((sum, line) => sum + Number(line.kwh), 0)
          const shown = day?.statementId === month.statementId ? day : null
          return <article key={month.statementId} className={`${card} text-sm`}>
            <h3 className="text-base font-semibold first-letter:uppercase">{monthName(month.periodMonth)}</h3>
            {month.facilityId ? <p className="text-slate-600">Anläggning {month.facilityId}</p> : null}
            <dl className="mt-3 grid grid-cols-2 gap-2">
              <dt>Du producerade</dt><dd className="text-right">{formatKwh(kwh)}</dd>
              {month.lines.map((line, index) => line.averageOrePerKwh ? <Fragment key={index}><dt>Pris före moms{month.lines.length > 1 ? ` från ${formatDate(line.firstDay)}` : ''}</dt><dd className="text-right">{number(line.averageOrePerKwh)} öre/kWh</dd></Fragment> : null)}
              <dt>Villkor</dt><dd className="text-right">{month.contract ? 'Produktionsavtal' : 'Mottagningsvillkor'}</dd>
              <dt>Ersättning</dt><dd className="text-right">{kr(month.compensationOre)}</dd>
              {month.feeOre !== null && BigInt(month.feeOre) !== BigInt(0) ? <><dt>Avgift</dt><dd className="text-right">{kr(String(-BigInt(month.feeOre)))}</dd></> : null}
            </dl>
            <p className="mt-3 text-slate-600">{month.settled ? 'Ersättningen är bokad.' : month.hold ? HOLDS[month.hold] ?? 'Vi granskar månaden. Ersättningen väntar tills det är klart.' : 'Ersättningen kommer med på din nästa faktura.'}</p>
            {month.firstDay && month.lastDay ? <form action="/portal/produktion" className="mt-4 flex flex-wrap items-end gap-2"><input type="hidden" name="underlag" value={month.statementId} /><label className="grid gap-1"><span className="text-xs font-semibold text-slate-600">Kvart för kvart</span><input type="date" name="dag" required min={month.firstDay} max={month.lastDay} defaultValue={shown?.day ?? month.firstDay} className="rounded-xl border border-slate-300 px-3 py-2" /></label><button className="rounded-xl border border-slate-300 px-3 py-2 font-semibold">Visa dagen</button></form> : null}
            {shown ? shown.quarters.length ? <div className="mt-3 max-h-72 overflow-y-auto" tabIndex={0}><table className="w-full"><caption className="text-left font-semibold">{formatDate(shown.day)}</caption><tbody>{shown.quarters.map(q => <tr key={q.start} className="border-t"><td className="py-1">{clock(q.start)}–{clock(q.end)}</td><td className="py-1 text-right">{number(q.kwh)} kWh</td></tr>)}</tbody></table></div> : <p className="mt-3">Det finns inga mätvärden för dagen.</p> : null}
          </article>
        })}
      </section>
      {entry.months.length === 0 ? <p className={`${card} text-sm`}>Det finns ingen uträknad månad ännu.</p> : null}
      {entry.bookings.length ? <section className={`${card} text-sm`}><h2 className="text-lg font-semibold">Vad som har hänt</h2>
        <table className="mt-3 w-full text-left"><tbody>{entry.bookings.filter(row => BOOKINGS[row.kind]).map((row, index) => <tr key={index} className="border-t"><td className="whitespace-nowrap py-2 pr-3">{formatDate(row.bookedAt)}</td><td className="py-2 pr-3">{BOOKINGS[row.kind]}{row.periodMonth ? `, ${monthName(row.periodMonth)}` : ''}{row.invoiceNumber ? `, faktura ${row.invoiceNumber}` : ''}</td><td className="whitespace-nowrap py-2 text-right">{kr(row.amountOre)}</td></tr>)}</tbody></table></section> : null}
      {entry.documents.length ? <section className={`${card} space-y-4`}><h2 className="text-lg font-semibold">Självfakturor</h2><p className="text-sm text-slate-600">Vi gör fakturan åt dig. Du behöver inte skicka någon egen.</p>{entry.documents.map(document => <details key={document.id}><summary className="cursor-pointer text-sm font-semibold">{document.number} · {document.issuedOn}</summary><SelfBillingDocument document={document} /></details>)}</section> : null}
    </>
  )
}

export default async function PortalProductionPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const [entries, asked] = await Promise.all([getCustomerPortalContext().then(readPortalProduction).catch(() => null), searchParams])
  const statementId = asked?.underlag, day = asked?.dag
  const days = entries && typeof statementId === 'string' && typeof day === 'string' ? await mapWithConcurrency(entries, 6, entry => readPortalProductionDay(entry, statementId, day).catch(() => null)) : []
  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Min produktion</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">Här ser du elen du har sålt till oss och vad du får för den. Det som dras av står också på <Link className="underline" href="/portal/fakturor">din faktura</Link>.</p>
      </section>
      {entries === null ? <p role="alert" className={card}>Din produktion kan inte visas just nu. Försök igen senare.</p>
        : entries.length === 0 ? <p className={card}>Ditt konto har ingen produktion.</p> : entries.map((entry, index) => <Customer key={entry.customerId} entry={entry} day={days[index] ?? null} />)}
    </div>
  )
}
