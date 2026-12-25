import Link from 'next/link'
import SelfBillingDocument from '@/components/admin/customers/SelfBillingDocument'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { formatDate, formatKwh } from '@/lib/customer-portal/format'
import { readPortalProduction, type PortalProduction } from '@/lib/customer-portal/production'
import { kronorFromOre } from '@/lib/production/oreText'

export const dynamic = 'force-dynamic'

const card = 'rounded-3xl border border-slate-200 bg-white p-6 shadow-sm', kr = (ore: string | null) => ore === null ? 'Inte klart ännu' : `${kronorFromOre(ore)} kr`
const monthName = (month: string) => new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
const HOLDS: Record<string, string> = { vat_status_missing: 'Vi väntar på din momsuppgift. Kontakta oss så hjälper vi dig.', vat_status_needs_decision: 'Vi granskar din momsuppgift.' }
const BOOKINGS: Record<string, string> = { opening: 'Saldo från tidigare', credited: 'Ersättning', fee: 'Avgift', applied: 'Avdrag på elfaktura', reversed: 'Återfört från stoppad faktura', payout_approved: 'Utbetalning', payout_failed: 'Utbetalningen gick inte fram, beloppet är tillbaka', correction: 'Rättelse' }

function Customer({ entry }: { entry: PortalProduction }) {
  const balance = BigInt(entry.balanceOre)
  return (
    <>
      <section className={card}>
        <h2 className="text-lg font-semibold">{balance < BigInt(0) ? 'Att reglera på nästa faktura' : 'Sparat hos oss'}</h2>
        <p className="mt-2 text-3xl font-semibold tracking-tight">{kr(balance < BigInt(0) ? String(-balance) : entry.balanceOre)}</p>
        {entry.payouts.filter(p => p.status === 'approved').map((p, index) => <p key={index} className="mt-2 text-sm text-slate-600">{kr(p.amountOre)} är på väg till ditt konto{p.accountLastDigits ? ` som slutar på ${p.accountLastDigits}` : ''}{p.dueOn ? `. Betalas senast ${formatDate(p.dueOn)}` : ''}.</p>)}
      </section>
      <section className="grid gap-5 md:grid-cols-2">
        {entry.months.map(month => {
          const kwh = month.lines.reduce((sum, line) => sum + Number(line.kwh), 0)
          return <article key={month.statementId} className={`${card} text-sm`}>
            <h3 className="text-base font-semibold first-letter:uppercase">{monthName(month.periodMonth)}</h3>
            {month.facilityId ? <p className="text-slate-600">Anläggning {month.facilityId}</p> : null}
            <dl className="mt-3 grid grid-cols-2 gap-2">
              <dt>Du producerade</dt><dd className="text-right">{formatKwh(kwh)}</dd>
              <dt>Ersättning</dt><dd className="text-right">{kr(month.compensationOre)}</dd>
              {month.feeOre !== null && BigInt(month.feeOre) !== BigInt(0) ? <><dt>Avgift</dt><dd className="text-right">{kr(String(-BigInt(month.feeOre)))}</dd></> : null}
            </dl>
            <p className="mt-3 text-slate-600">{month.settled ? 'Ersättningen är bokad.' : month.hold ? HOLDS[month.hold] ?? 'Vi granskar månaden. Ersättningen väntar tills det är klart.' : 'Ersättningen kommer med på din nästa faktura.'}</p>
          </article>
        })}
      </section>
      {entry.months.length === 0 ? <p className={`${card} text-sm`}>Det finns ingen uträknad månad ännu.</p> : null}
      {entry.bookings.length ? <section className={`${card} text-sm`}><h2 className="text-lg font-semibold">Vad som har hänt</h2>
        <table className="mt-3 w-full text-left"><tbody>{entry.bookings.filter(row => BOOKINGS[row.kind]).map((row, index) => <tr key={index} className="border-t"><td className="py-2 pr-3">{formatDate(row.bookedAt)}</td><td className="py-2 pr-3">{BOOKINGS[row.kind]}{row.periodMonth ? `, ${monthName(row.periodMonth)}` : ''}{row.invoiceNumber ? `, faktura ${row.invoiceNumber}` : ''}</td><td className="whitespace-nowrap py-2 text-right">{kr(row.amountOre)}</td></tr>)}</tbody></table></section> : null}
      {entry.documents.length ? <section className={`${card} space-y-4`}><h2 className="text-lg font-semibold">Självfakturor</h2><p className="text-sm text-slate-600">Vi gör fakturan åt dig. Du behöver inte skicka någon egen.</p>{entry.documents.map(document => <details key={document.id}><summary className="cursor-pointer text-sm font-semibold">{document.number} · {document.issuedOn}</summary><SelfBillingDocument document={document} /></details>)}</section> : null}
    </>
  )
}

export default async function PortalProductionPage() {
  const entries = await readPortalProduction(await getCustomerPortalContext()).catch(() => null)
  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Min produktion</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">Här ser du elen du har sålt till oss och vad du får för den. Det som dras av står också på <Link className="underline" href="/portal/fakturor">din faktura</Link>.</p>
      </section>
      {entries === null ? <p role="alert" className={card}>Din produktion kan inte visas just nu. Försök igen senare.</p>
        : entries.length === 0 ? <p className={card}>Ditt konto har ingen produktion.</p> : entries.map(entry => <Customer key={entry.customerId} entry={entry} />)}
    </div>
  )
}
