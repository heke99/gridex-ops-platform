'use client'

import { useActionState } from 'react'
import { decideCustomerRefundAction, type CustomerRefundActionState } from '@/app/admin/customers/[id]/customer-refund-actions'

const initialState: CustomerRefundActionState = { status: 'idle', message: '' }

/** Registers a payment made in the bank, or that the refund is not to be made. Nothing is paid from here. */
export function CustomerRefundForm({ companyId, customerId, refundId, today }: { companyId: string; customerId: string; refundId: string; today: string }) {
  const [state, formAction, pending] = useActionState(decideCustomerRefundAction, initialState)
  const noteId = `refund-note-${refundId}`
  const input = 'rounded-lg border border-slate-300 px-2 py-1 text-sm', label = 'grid gap-1 text-xs font-medium text-slate-900'
  const button = 'rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-60'
  return (
    <form action={formAction} className="mt-2 grid gap-2">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="refund_id" value={refundId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>Utbetald den<input type="date" name="paid_on" max={today} className={input} /></label>
        <label className={label}>Utbetalt belopp (kr)<input name="paid_amount" inputMode="decimal" className={input} /></label>
      </div>
      <label htmlFor={noteId} className="text-xs font-medium text-slate-900">Betalningsreferens eller skäl (krävs)</label>
      <input id={noteId} name="note" required maxLength={1000} className={input} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="decision" value="paid" disabled={pending} className={`${button} border-slate-900 bg-slate-900 text-white`}>Pengarna är utbetalda</button>
        <button type="submit" name="decision" value="cancelled" disabled={pending} className={`${button} border-slate-300 bg-white text-slate-900`}>Avbryt återbetalningen</button>
      </div>
      {state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={`text-xs ${state.status === 'error' ? 'text-red-800' : 'text-emerald-800'}`}>{state.message}</p> : null}
    </form>
  )
}
