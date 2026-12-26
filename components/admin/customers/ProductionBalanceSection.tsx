import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { kronorFromOre } from '@/lib/production/oreText'
import { LEDGER_TEXT, PAYOUT_REASON_TEXT, PAYOUT_STATUS_TEXT, PAYOUT_WARNING_TEXT, readCustomerBalance, readProductionWithoutInvoice, withoutInvoiceOre } from '@/lib/production/payouts'
import { previousStockholmBillingMonth, stockholmDateForInstant } from '@/lib/time/stockholm'
import { BalanceForm, PayoutForms, ProposeForm, WithoutInvoiceForm } from './lazyCustomerForms'

/** PF.16: vad kunden har sparat, varför, och vad som betalas ut. */
export default async function ProductionBalanceSection({ companyId, customerId, actorUserId, canWrite }: { companyId: string; customerId: string; actorUserId: string; canWrite: boolean }) {
  const month = previousStockholmBillingMonth()
  const [card, waiting] = await Promise.all([
    readCustomerBalance(companyId, actorUserId, customerId).catch(() => null),
    readProductionWithoutInvoice(companyId, actorUserId, month, customerId).catch(() => null),
  ])
  if (!card) return <p role="alert">Kundens saldo för elproduktion kunde inte läsas.</p>
  // En kund utan produktion ser bara en liten rad där ett tidigare saldo kan läggas in.
  const empty = !card.history.length && !card.payouts.length && !waiting?.length
  if (empty && !canWrite) return null
  const scope = { companyId, customerId }, balance = BigInt(card.balanceOre), kr = (ore: string) => `${kronorFromOre(ore)} kr`
  const book = <details><summary className="cursor-pointer font-semibold">Lägg in tidigare saldo eller rätta</summary><BalanceForm {...scope} requestId={randomUUID()} hasOpening={card.history.some(row => row.kind === 'opening')} /></details>
  if (empty) return <section id="production-balance" className="space-y-2 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm"><h3 className="text-lg font-semibold">Saldo för elproduktion</h3>
    <p>{waiting === null ? 'Produktion utan elfaktura kunde inte läsas.' : 'Inget är bokat för kunden.'}</p>{book}</section>
  const open = card.payouts.some(payout => payout.status === 'proposed')
  return (
    <section id="production-balance" className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
      <h3 className="text-lg font-semibold">Saldo för elproduktion</h3>
      <p className="text-2xl font-semibold">{kr(card.balanceOre)}</p>
      <p>{balance > BigInt(0) ? 'Kunden har pengar sparade. De dras av på nästa elfaktura eller betalas ut enligt bolagets val.' : balance < BigInt(0) ? 'Kunden har fått för mycket. Beloppet regleras på nästa faktura.' : 'Kunden har inget sparat.'}</p>
      {card.leftOn && balance > BigInt(0) ? <p className="rounded-2xl bg-amber-50 p-4 text-amber-950">Kunden slutade {card.leftOn}. Resten ska betalas ut efter godkännande.</p> : null}
      {balance !== BigInt(0) && card.warnings.length ? <ul className="list-disc rounded-2xl bg-amber-50 p-4 pl-8 text-amber-950">{card.warnings.map(code => <li key={code}>{PAYOUT_WARNING_TEXT[code] ?? 'Kunden behöver granskas.'}</li>)}</ul> : null}
      {waiting === null ? <p role="alert">Produktion utan elfaktura kunde inte läsas.</p> : waiting.map(row => (
        <div key={row.sha256} className="space-y-2 border-t pt-3">
          <p className="font-semibold">Produktion utan elfaktura till och med {row.billingMonth}: {kr(withoutInvoiceOre(row))}</p>
          <p>{row.parts.map(part => part.periodMonth).join(', ')}</p>
          {canWrite ? <WithoutInvoiceForm {...scope} month={row.billingMonth} sha256={row.sha256} amountText={kr(withoutInvoiceOre(row))} /> : null}
        </div>
      ))}
      {card.payouts.map(payout => (
        <div key={payout.id} className="space-y-2 border-t pt-3">
          <p className="font-semibold">Utbetalning {kr(payout.amountOre)} · {PAYOUT_STATUS_TEXT[payout.status]}</p>
          <p>{PAYOUT_REASON_TEXT[payout.reason]}{payout.dueOn ? ` · betalas ${payout.dueOn}` : ''}{payout.accountLastDigits ? ` · konto som slutar på ${payout.accountLastDigits}` : ''}{payout.approvedBy ? ` · godkänd av ${payout.approvedBy}` : ''}{payout.reference ? ` · ${payout.reference}` : ''}</p>
          {canWrite ? <PayoutForms {...scope} payout={{ id: payout.id, status: payout.status }} /> : null}
        </div>
      ))}
      {canWrite && !open && BigInt(card.availableOre) > BigInt(0) ? <details><summary className="cursor-pointer font-semibold">Betala ut</summary><ProposeForm {...scope} requestId={randomUUID()} suggestion={card.suggestion} availableText={kr(card.availableOre)} /></details> : null}
      {card.history.length ? <details open={card.history.length <= 6}><summary className="cursor-pointer font-semibold">Historik</summary>
        <table className="mt-2 w-full text-left"><thead><tr><th>Dag</th><th>Vad</th><th className="text-right">Belopp</th></tr></thead><tbody>
          {card.history.map(row => <tr key={row.id} className="border-t align-top"><td className="py-2 pr-3">{stockholmDateForInstant(row.bookedAt)}</td>
            <td className="py-2 pr-3">{LEDGER_TEXT[row.kind] ?? 'Bokning'}{row.periodMonth ? ` ${row.periodMonth}` : ''}{row.invoiceId ? <> · <Link className="underline" href={`/admin/billing/invoices/${row.invoiceId}`}>faktura {row.invoiceNumber ?? 'utan nummer'}</Link></> : null}{row.reason ? ` · ${row.reason}` : ''}{row.bookedBy ? ` · ${row.bookedBy}` : ''}</td>
            <td className="whitespace-nowrap py-2 text-right">{kr(row.amountOre)}</td></tr>)}
        </tbody></table></details> : null}
      {canWrite ? book : null}
    </section>
  )
}
