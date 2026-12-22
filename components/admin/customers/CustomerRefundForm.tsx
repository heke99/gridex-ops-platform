'use client'

import { useActionState } from 'react'
import { decideCustomerRefundAction, type CustomerRefundActionState } from '@/app/admin/customers/[id]/customer-refund-actions'

const initialState: CustomerRefundActionState = { status: 'idle', message: '' }

const INPUT = 'rounded-lg border border-slate-300 px-2 py-1 text-sm', BUTTON = 'rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-60'

function ActionMessage({ state }: { state: CustomerRefundActionState }) {
  return state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={`text-xs ${state.status === 'error' ? 'text-red-800' : 'text-emerald-800'}`}>{state.message}</p> : null
}

/** Opens a cancelled refund again, with the amount that is left to pay back now. */
export function ReopenCustomerRefundForm({ companyId, customerId, refundId }: { companyId: string; customerId: string; refundId: string }) {
  const [state, formAction, pending] = useActionState(decideCustomerRefundAction, initialState)
  const noteId = `refund-reopen-note-${refundId}`
  return (
    <form action={formAction} className="mt-2 grid gap-2">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="refund_id" value={refundId} />
      <label htmlFor={noteId} className="text-xs font-medium text-slate-900">Skäl till att öppna igen (krävs)</label>
      <input id={noteId} name="note" required maxLength={1000} className={INPUT} />
      <p className="text-xs text-slate-600">Beloppet räknas om till det som är kvar att betala tillbaka.</p>
      <div><button type="submit" name="decision" value="reopen" disabled={pending} className={`${BUTTON} border-slate-300 bg-white text-slate-900`}>Öppna igen</button></div>
      <ActionMessage state={state} />
    </form>
  )
}

/** Registers a payment made in the bank, or that the refund is not to be made. Nothing is paid from here. */
export function CustomerRefundForm({ companyId, customerId, refundId, today }: { companyId: string; customerId: string; refundId: string; today: string }) {
  const [state, formAction, pending] = useActionState(decideCustomerRefundAction, initialState)
  const noteId = `refund-note-${refundId}`
  const label = 'grid gap-1 text-xs font-medium text-slate-900'
  return (
    <form action={formAction} className="mt-2 grid gap-2">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="refund_id" value={refundId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>Utbetald den<input type="date" name="paid_on" max={today} className={INPUT} /></label>
        <label className={label}>Utbetalt belopp (kr)<input name="paid_amount" inputMode="decimal" className={INPUT} /></label>
      </div>
      <label htmlFor={noteId} className="text-xs font-medium text-slate-900">Betalningsreferens eller skäl (krävs)</label>
      <input id={noteId} name="note" required maxLength={1000} className={INPUT} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="decision" value="paid" disabled={pending} className={`${BUTTON} border-slate-900 bg-slate-900 text-white`}>Pengarna är utbetalda</button>
        <button type="submit" name="decision" value="cancelled" disabled={pending} className={`${BUTTON} border-slate-300 bg-white text-slate-900`}>Avbryt återbetalningen</button>
      </div>
      <ActionMessage state={state} />
    </form>
  )
}
