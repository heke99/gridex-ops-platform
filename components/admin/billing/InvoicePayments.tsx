'use client'

import { useActionState, useId, useRef } from 'react'
import { invoicePaymentAction, type InvoicePaymentState } from '@/app/admin/billing/invoice-payment-actions'
import type { InvoicePayment, InvoicePaymentStatus } from '@/lib/billing/invoicePaymentStatus'
import { formatSek } from '@/lib/format/money'

const IDLE: InvoicePaymentState = { status: 'idle', message: '' }
const INPUT = 'block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal', LABEL = 'block font-semibold'

function Message({ state }: { state: InvoicePaymentState }) {
  return state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={state.status === 'error' ? 'text-amber-900' : 'text-emerald-900'}>{state.message}</p> : null
}

function RegisterForm({ invoiceId, left, today }: { invoiceId: string; left: number; today: string }) {
  const id = useId()
  // One key per payment: a retry after a lost answer never registers it twice.
  const key = useRef<string | null>(null)
  const [state, action, pending] = useActionState<InvoicePaymentState, FormData>(async (previous, formData) => {
    key.current ??= crypto.randomUUID()
    formData.set('request_key', key.current)
    const next = await invoicePaymentAction(previous, formData)
    if (next.status === 'success') key.current = null
    return next
  }, IDLE)
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-slate-950">Registrera betalning</summary>
      <form action={action} className="mt-2 max-w-sm space-y-2">
        <input type="hidden" name="invoice_id" value={invoiceId} />
        <label className={LABEL}>Betald den<input type="date" name="paid_on" required max={today} className={INPUT} /></label>
        <label className={LABEL}>Belopp (kr)<input name="amount" required inputMode="decimal" aria-describedby={`${id}-left`} className={INPUT} /></label>
        <p id={`${id}-left`} className="text-slate-600">{left > 0 ? `Kvar att betala: ${formatSek(left)}. Har kunden betalat en del anger du den delen.` : 'Det finns inget kvar att betala på fakturan.'}</p>
        <label className={LABEL}>Referens, till exempel från banken<input name="reference" maxLength={140} className={INPUT} /></label>
        {state.over || left <= 0 ? <label className="flex items-start gap-2"><input type="checkbox" name="allow_overpayment" className="mt-1" />Kunden har betalat för mycket. Lägg upp det som är för mycket för återbetalning.</label> : null}
        <Message state={state} />
        <button disabled={pending} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">{pending ? 'Registrerar …' : 'Registrera betalning'}</button>
      </form>
    </details>
  )
}

function ReverseForm({ invoiceId, payment }: { invoiceId: string; payment: InvoicePayment }) {
  const [state, action, pending] = useActionState(invoicePaymentAction, IDLE)
  return (
    <details>
      <summary className="cursor-pointer underline">Rätta</summary>
      <form action={action} className="mt-1 max-w-sm space-y-2">
        <input type="hidden" name="invoice_id" value={invoiceId} />
        <input type="hidden" name="payment_id" value={payment.id} />
        <p className="text-slate-600">Betalningen tas bort med en motpost och står kvar i listan. Registrera sedan den rätta betalningen.</p>
        <label className={LABEL}>Skäl<input name="reason" required maxLength={1000} className={INPUT} /></label>
        <Message state={state} />
        <button disabled={pending} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-60">{pending ? 'Tar bort …' : 'Ta bort betalningen'}</button>
      </form>
    </details>
  )
}

/** The registered payments of an invoice, and the form where staff register one. Nothing where the provider reports them. */
export function InvoicePayments({ invoiceId, status, canRegister, today }: { invoiceId: string; status: InvoicePaymentStatus | null | undefined; canRegister: boolean; today: string }) {
  if (!status || (!status.takesPayments && status.payments.length === 0)) return null
  return (
    <div className="space-y-2 text-sm">
      {status.payments.length > 0 ? (
        <ul aria-label="Registrerade betalningar" className="space-y-1 text-slate-700">{status.payments.map(payment => (
          <li key={payment.id}>
            {payment.reversesId ? <>Motpost {formatSek(payment.amount)}: {payment.reason}</> : <>{payment.paidOn}: {formatSek(payment.amount)}{payment.reference ? `, ${payment.reference}` : ''}</>}
            <span className="text-xs text-slate-600"> (registrerad av {payment.registeredByLabel})</span>
            {payment.reversed ? <span className="font-semibold"> Rättad</span> : null}
            {canRegister && !payment.reversesId && !payment.reversed ? <ReverseForm invoiceId={invoiceId} payment={payment} /> : null}
          </li>
        ))}</ul>
      ) : null}
      {canRegister && status.takesPayments ? <RegisterForm invoiceId={invoiceId} left={Math.max(Math.round((status.toPay - status.registered) * 100) / 100, 0)} today={today} /> : null}
    </div>
  )
}
