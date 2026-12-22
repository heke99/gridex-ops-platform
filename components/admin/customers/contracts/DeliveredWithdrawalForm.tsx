'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { deliveredWithdrawalAction, type DeliveredWithdrawalState } from '@/app/admin/customers/[id]/contracts/[contractId]/delivered-withdrawal-actions'
import { contractWithdrawalSummary, customerInvoicesPath, customerRefundsPath, withdrawalRefundText, type ContractWithdrawal } from '@/lib/customer-contracts/withdrawalDecision'
import { withdrawalSettlementReasons, withdrawalSettlementSummary } from '@/lib/customer-contracts/withdrawalSettlement'
import type { WithdrawalSettlementView } from '@/lib/customer-contracts/withdrawalSettlementStore'

// Ånger av ett signerat avtal: registrera kundens meddelande, besluta om ångern gäller och godkänn vad kunden ska betala.

const initialState: DeliveredWithdrawalState = { status: 'idle' }
const button = 'w-fit rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60'
const input = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900'

export default function DeliveredWithdrawalForm({ customerId, contractId, withdrawal, view, unavailable, canRegister, canDecide, today }: {
  customerId: string
  contractId: string
  /** The registered withdrawal: open until staff decide whether it applies. */
  withdrawal: ContractWithdrawal | null
  view: WithdrawalSettlementView | null
  /** The withdrawal or the settlement could not be read; nothing is shown as known. */
  unavailable: boolean
  canRegister: boolean
  canDecide: boolean
  /** The Swedish day today; a message cannot be given later than this. */
  today: string
}) {
  const [state, formAction, pending] = useActionState(deliveredWithdrawalAction, initialState)
  if (!view && !withdrawal && !canRegister && !unavailable) return null
  const settlement = view?.settlement ?? null
  const { assessment } = settlement ?? {}
  // Electricity supplied before a withdrawal in time: the compensation is the only question. Otherwise whether it applies comes first.
  const compensationOnly = settlement?.status === 'open' && withdrawal?.withinDeadline === true
  const showDecision = Boolean(withdrawal) && canDecide && (withdrawal!.open ? !compensationOnly : withdrawal!.decision?.decision === 'invalid')
  const showCompensation = settlement?.status === 'open' && (!withdrawal?.open || compensationOnly)
  const ids = (
    <>
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="customer_contract_id" value={contractId} />
    </>
  )
  return (
    <section aria-label="Ånger" className="mt-4 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
      <div>
        <h4 className="text-sm font-semibold text-slate-900">Ånger</h4>
        <p className="mt-1">{unavailable ? 'Uppgiften om ånger kunde inte hämtas. Ladda om sidan för att försöka igen.'
          : withdrawal ? contractWithdrawalSummary(withdrawal)
          : view ? withdrawalSettlementSummary(view.settlement, view.amount)
          : 'Har kunden ångrat avtalet per telefon, brev eller e-post? Registrera det här. Rätten att ångra prövas på samma sätt som i kundportalen.'}</p>
        {withdrawal?.decision?.reason ? <p className="mt-1">Skäl: {withdrawal.decision.reason}</p> : null}
        {!unavailable && withdrawal && view && settlement?.status !== 'released' ? <p className="mt-1">{withdrawalSettlementSummary(view.settlement, view.amount)}</p> : null}
        {withdrawal?.refunds.map((refund, index) => <p key={index} className="mt-1 font-semibold text-slate-900">{withdrawalRefundText(refund)}
          {refund.status === 'open' ? <> <Link href={customerRefundsPath(customerId)} className="underline">Öppna Återbetalningar</Link></> : null}</p>)}
        {withdrawal?.paymentChecks.map((check, index) => <p key={index} className="mt-1 font-semibold text-slate-900">{check.title}. <Link href={customerInvoicesPath(customerId)} className="underline">Öppna kundens fakturor</Link></p>)}
      </div>
      {showDecision ? (
        <form action={formAction} className="grid gap-3">
          <input type="hidden" name="intent" value="decide" />
          {ids}
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-semibold text-slate-900">{withdrawal?.open ? 'Gäller ångern?' : 'Ändra beslutet'}</legend>
            <label className="flex items-center gap-2"><input type="radio" name="decision" value="valid" required />{settlement
              ? 'Ångern gäller. Fullmakten återkallas och leveransen avslutas' : 'Ångern gäller. Bytet stoppas, avtalet avslutas och fullmakten återkallas'}</label>
            {withdrawal?.open && withdrawal.withinDeadline !== true
              ? <label className="flex items-center gap-2"><input type="radio" name="decision" value="invalid" required />Ångern gäller inte. Avtalet fortsätter att gälla</label> : null}
          </fieldset>
          <label className="grid gap-1">
            Skäl till beslutet (skickas till kunden)
            <input type="text" name="reason" required minLength={3} maxLength={500} className={input} />
          </label>
          <button type="submit" disabled={pending} className={button}>{pending ? 'Sparar …' : 'Spara beslutet'}</button>
        </form>
      ) : null}
      {canRegister ? (
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          {ids}
          <label className="grid gap-1">
            Dagen då kunden lämnade eller skickade meddelandet
            <input type="date" name="received_on" required max={today} className={input} />
          </label>
          <label className="grid gap-1">
            Hur kom meddelandet?
            <select name="received_channel" required defaultValue="" className={input}>
              <option value="" disabled>Välj</option>
              <option value="phone">Telefon</option>
              <option value="letter">Brev</option>
              <option value="email">E-post</option>
              <option value="other">På annat sätt</option>
            </select>
          </label>
          <label className="grid min-w-60 flex-1 gap-1">
            Anteckning (frivilligt)
            <input type="text" name="note" maxLength={1000} className={input} />
          </label>
          <button type="submit" disabled={pending} className={button}>{pending ? 'Registrerar …' : 'Registrera ångern'}</button>
        </form>
      ) : null}
      {showCompensation && settlement && assessment ? (
        <>
          <ul className="list-disc space-y-1 pl-5">
            {withdrawalSettlementReasons(assessment).map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
          {assessment.issuedInvoices.length ? <p>Utfärdade fakturor för avtalet: {assessment.issuedInvoices.join(', ')}. De ändras inte av beslutet utan krediteras för sig.</p> : null}
          {settlement.choiceRequired ? <p className="font-semibold text-slate-900">Välj först vad som ska gälla för leveransen, under Avtal för pågående leverans.</p>
            : canDecide ? (
              <form action={formAction} className="grid gap-3">
                <input type="hidden" name="intent" value="settle" />
                {ids}
                <fieldset className="grid gap-2">
                  <legend className="mb-1 font-semibold text-slate-900">Vad ska kunden betala?</legend>
                  {assessment.entitled ? <label className="flex items-center gap-2"><input type="radio" name="decision" value="charge" required />Avtalets elpris för elen före ångern, utan andra avgifter</label> : null}
                  <label className="flex items-center gap-2"><input type="radio" name="decision" value="none" required />0 kr för den levererade elen</label>
                  {settlement.releasable ? <label className="flex items-center gap-2"><input type="radio" name="decision" value="released" required />Ångern gäller inte. Avtalet fortsätter och faktureras som vanligt</label> : null}
                </fieldset>
                <label className="grid gap-1">
                  Skäl till beslutet
                  <input type="text" name="reason" required minLength={3} maxLength={500} className={input} />
                </label>
                <button type="submit" disabled={pending} className={button}>{pending ? 'Sparar …' : 'Godkänn beslutet'}</button>
              </form>
            ) : null}
        </>
      ) : null}
      {!withdrawal && settlement?.reason && settlement.status !== 'open' ? <p>Skäl: {settlement.reason}</p> : null}
      {state.status !== 'idle' ? (
        <p role={state.status === 'refused' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 ${state.status === 'refused'
          ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{state.message}</p>
      ) : null}
    </section>
  )
}
