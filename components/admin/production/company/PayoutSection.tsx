import Link from 'next/link'
import { proposePayoutsAction } from '@/app/admin/billing/production/actions'
import { PayoutForms, WithoutInvoiceForm } from '@/components/admin/customers/lazyCustomerForms'
import { kronorFromOre } from '@/lib/production/oreText'
import { PAYOUT_REASON_TEXT, PAYOUT_STATUS_TEXT, PAYOUT_WARNING_TEXT, withoutInvoiceOre, type PayoutOverview, type WithoutInvoice } from '@/lib/production/payouts'
import PageLinks, { PAGE_SIZE } from './PageLinks'
import SettingsForm from './SettingsForm'

const card = 'space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm'
const kr = (ore: string) => `${kronorFromOre(ore)} kr`
const customerLink = (customerId: string, name: string | null | undefined) => <Link className="font-semibold underline" href={`/admin/customers/${customerId}`}>{name || 'Kund'}</Link>

/** Månader med produktion där kunden inte har någon elfaktura att dra av på. */
export function WithoutInvoiceSection({ rows, month, names, companyId, canWrite }: { rows: WithoutInvoice[] | null; month: string; names: ReadonlyMap<string, string>; companyId: string; canWrite: boolean }) {
  return (
    <section id="utan-elfaktura" className={card}>
      <h2 className="text-lg font-black text-slate-950">Produktion utan elfaktura</h2>
      <p>Ibland producerar en kund el utan att få någon elfaktura den månaden. Godkänn beloppet här, annars ligger det kvar som ett ärende.</p>
      <form className="flex flex-wrap items-end gap-3"><label className="grid gap-1"><span className="text-xs font-bold text-slate-700">Till och med månad</span><input type="month" name="manad" defaultValue={month} required className="rounded-2xl border border-slate-300 px-4 py-2" /></label><button className="rounded-2xl border border-slate-300 px-4 py-2 font-semibold">Visa</button></form>
      {rows === null ? <p role="alert">Listan kunde inte läsas. Läs in sidan igen.</p> : rows.length === 0 ? <p>Inget att godkänna.</p> : rows.map(row => (
        <article key={row.customerId} className="space-y-2 border-t pt-3">
          <p>{customerLink(row.customerId, names.get(row.customerId))} · {row.parts.map(part => part.periodMonth).join(', ')} · <strong>{kr(withoutInvoiceOre(row))}</strong></p>
          {canWrite ? <WithoutInvoiceForm companyId={companyId} customerId={row.customerId} month={row.billingMonth} sha256={row.sha256} amountText={kr(withoutInvoiceOre(row))} /> : null}
        </article>
      ))}
    </section>
  )
}

/** Saldo per kund och utbetalningslistan. Bolaget betalar själv i sin bank. */
export default function PayoutSection({ overview, companyId, canWrite, page = 1 }: { overview: PayoutOverview | null; companyId: string; canWrite: boolean; page?: number }) {
  if (!overview) return <section id="saldo" className={card}><h2 className="text-lg font-black text-slate-950">Sparat och utbetalningar</h2><p role="alert">Saldon kunde inte läsas, eller så saknar du behörighet till dem.</p></section>
  const open = overview.payouts.filter(p => p.status === 'proposed' || p.status === 'approved'), done = overview.payouts.filter(p => !open.includes(p))
  const withBalance = overview.customers.filter(c => BigInt(c.balanceOre) !== BigInt(0))
  return (
    <section id="saldo" className={card}>
      <h2 className="text-lg font-black text-slate-950">Sparat och utbetalningar</h2>
      <p>Systemet flyttar aldrig pengar. 1. Skapa förslag. 2. Kontrollera kontot och godkänn. 3. Betala i er bank. 4. Markera som betald.</p>
      {overview.hiddenCustomers ? <p className="rounded-2xl bg-amber-50 p-4 text-amber-950">{overview.hiddenCustomers} skyddade kunder visas inte för dig.</p> : null}
      {canWrite ? <SettingsForm action={proposePayoutsAction} companyId={companyId} button="Skapa förslag på utbetalningar"><p>Kunder som har slutat får ett förslag av sig själva när slutfakturan är klar. Knappen tar också med överskott enligt era val. Kunder som behöver granskas tas inte med.</p></SettingsForm> : null}
      <PageLinks page={page} total={open.length} name="utbetalningar" anchor="saldo" />
      {open.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(payout => (
        <article key={payout.id} className="space-y-2 border-t pt-3">
          <p>{customerLink(payout.customerId, payout.name)} · <strong>{kr(payout.amountOre)}</strong> · {PAYOUT_REASON_TEXT[payout.reason]} · {PAYOUT_STATUS_TEXT[payout.status]}{payout.dueOn ? ` · betalas ${payout.dueOn}` : ''}{payout.approvedBy ? ` · godkänd av ${payout.approvedBy}` : ''}{payout.accountLastDigits ? ` · konto som slutar på ${payout.accountLastDigits}` : ''}</p>
          {canWrite ? <PayoutForms companyId={companyId} customerId={payout.customerId} payout={{ id: payout.id, status: payout.status }} /> : null}
        </article>
      ))}
      {canWrite && open.some(p => p.status === 'approved') ? <p><a className="font-semibold underline" href="/admin/billing/production/utbetalningar">Hämta lista över alla godkända utbetalningar</a></p> : null}
      {withBalance.length ? (
        <table className="w-full text-left"><thead><tr><th>Kund</th><th>Att tänka på</th><th className="text-right">Saldo</th></tr></thead><tbody>
          {withBalance.map(c => <tr key={c.customerId} className="border-t align-top"><td className="py-2 pr-3">{customerLink(c.customerId, c.name)}{c.leftOn ? <span className="block text-slate-600">Slutade {c.leftOn}</span> : null}</td><td className="py-2 pr-3">{c.warnings.map(code => <span key={code} className="block">{PAYOUT_WARNING_TEXT[code] ?? 'Kunden behöver granskas.'}</span>)}</td><td className="whitespace-nowrap py-2 text-right">{kr(c.balanceOre)}</td></tr>)}
        </tbody></table>
      ) : <p>Ingen kund har något sparat.</p>}
      {done.length ? <details><summary className="cursor-pointer font-semibold">Tidigare utbetalningar{overview.finishedPayouts > done.length ? ` (de senaste ${done.length} av ${overview.finishedPayouts})` : ''}</summary><ul className="mt-2 space-y-1">{done.map(p => <li key={p.id}>{customerLink(p.customerId, p.name)} · {kr(p.amountOre)} · {PAYOUT_STATUS_TEXT[p.status]}{p.reference ? ` · ${p.reference}` : ''}</li>)}</ul></details> : null}
    </section>
  )
}
