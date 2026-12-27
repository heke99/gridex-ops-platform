'use client'

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from 'react'
import { IDLE_CUSTOMER_ACTION_STATE as idle, type CustomerActionState } from '@/app/admin/customers/[id]/customer-action-state'
import { approveProductionPayoutAction, approveProductionWithoutInvoiceAction, bookProductionBalanceAction, completeProductionPayoutAction, proposeProductionPayoutAction } from '@/app/admin/customers/[id]/production-balance-actions'
import type { Payout } from '@/lib/production/payouts'

type Scope = { companyId: string; customerId: string }
const box = 'grid gap-3 rounded-2xl bg-slate-50 p-4 text-sm', field = 'block w-full rounded-lg border border-slate-300 bg-white p-2'

function Form({ action, scope, hidden, button, children }: { action: (previous: CustomerActionState, form: FormData) => Promise<CustomerActionState>; scope: Scope; hidden: Record<string, string>; button: string; children?: ReactNode }) {
  const [state, dispatch, pending] = useActionState(action, idle)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => dispatch(form))
  }
  return (
    <form action={dispatch} onSubmit={submit} className={box}>
      <input type="hidden" name="expected_company_id" value={scope.companyId} /><input type="hidden" name="customer_id" value={scope.customerId} />
      {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
      {state.message ? <p role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</p> : null}
      <div><button disabled={pending} className="rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50">{pending ? 'Sparar…' : button}</button></div>
    </form>
  )
}

export function BalanceForm({ requestId, hasOpening, ...scope }: Scope & { requestId: string; hasOpening: boolean }) {
  return (
    <Form action={bookProductionBalanceAction} scope={scope} hidden={{ request_id: requestId }} button="Boka på kundens saldo">
      <label>Vad gäller det?<select name="kind" required defaultValue={hasOpening ? 'correction' : ''} className={field}>
        <option value="" disabled>Välj</option>{hasOpening ? null : <option value="opening">Saldo från tidigare system</option>}<option value="correction">Rättelse</option></select></label>
      <label>Hur ändras saldot?<select name="direction" required defaultValue="" className={field}><option value="" disabled>Välj</option><option value="add">Kunden ska ha mer</option><option value="remove">Kunden ska ha mindre</option></select></label>
      <label>Belopp i kronor<input name="amount" inputMode="decimal" required className={field} /></label>
      <label>Skäl<input name="reason" required minLength={3} maxLength={500} className={field} /></label>
    </Form>
  )
}
export function ProposeForm({ requestId, suggestion, availableText, ...scope }: Scope & { requestId: string; suggestion: 'final' | 'surplus' | null; availableText: string }) {
  const [reason, setReason] = useState<string>(suggestion ?? 'manual')
  return (
    <Form action={proposeProductionPayoutAction} scope={scope} hidden={{ request_id: requestId }} button="Skapa förslag på utbetalning">
      <label>Vad ska betalas ut?<select name="reason" value={reason} onChange={event => setReason(event.target.value)} className={field}>
        {suggestion ? <option value={suggestion}>{suggestion === 'final' ? 'Allt som är kvar (kunden har slutat)' : 'Hela överskottet'}: {availableText}</option> : null}
        <option value="manual">Eget belopp, högst {availableText}</option></select></label>
      {reason === 'manual' ? <label>Belopp i kronor<input name="amount" inputMode="decimal" required className={field} /></label> : null}
    </Form>
  )
}
export function PayoutForms({ payout, ...scope }: Scope & { payout: Pick<Payout, 'id' | 'status'> }) {
  if (payout.status === 'proposed') return (
    <div className="grid gap-3 md:grid-cols-2">
      <Form action={approveProductionPayoutAction} scope={scope} hidden={{ payout_id: payout.id }} button="Godkänn utbetalningen">
        <label>Kontots sista 2–4 siffror<input name="account_last_digits" inputMode="numeric" pattern="[0-9]{2,4}" maxLength={4} autoComplete="off" required className={field} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" name="account_checked" value="yes" required />Jag har kontrollerat att kontot är kundens</label>
        <p>Ditt namn sparas som den som godkände. Inga pengar flyttas.</p>
      </Form>
      <Form action={completeProductionPayoutAction} scope={scope} hidden={{ payout_id: payout.id, outcome: 'cancelled' }} button="Dra tillbaka förslaget">
        <label>Skäl<input name="reference" required minLength={3} maxLength={200} className={field} /></label>
      </Form>
    </div>
  )
  if (payout.status !== 'approved') return null
  return (
    <Form action={completeProductionPayoutAction} scope={scope} hidden={{ payout_id: payout.id }} button="Spara resultatet">
      <label>Hur gick det?<select name="outcome" required defaultValue="" className={field}><option value="" disabled>Välj</option><option value="confirmed">Pengarna är betalda</option><option value="failed">Betalningen misslyckades</option></select></label>
      <label>Verifikat eller skäl (aldrig kontonummer)<input name="reference" required minLength={3} maxLength={200} className={field} /></label>
    </Form>
  )
}
export function WithoutInvoiceForm({ month, sha256, amountText, ...scope }: Scope & { month: string; sha256: string; amountText: string }) {
  return (
    <Form action={approveProductionWithoutInvoiceAction} scope={scope} hidden={{ billing_month: month, sha256 }} button={`Godkänn ${amountText}`}>
      <p>Beloppet läggs på kundens saldo och dras av på nästa elfaktura, eller betalas ut enligt bolagets val. Självfakturan skapas om kunden har godkänt det.</p>
    </Form>
  )
}
