'use client'

import { startTransition, useActionState, useId, type FormEvent } from 'react'
import {
  acknowledgePaymentMethodAction,
  changeCustomerPaymentMethodAction,
  recordPaymentMethodConsentAction,
  type PaymentMethodActionState,
} from '@/app/admin/customers/[id]/payment-method-actions'
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@/lib/billing/paymentMethods/catalog'

// Staff choose a payment method, record the autogiro consent and acknowledge the change at the invoice
// provider. The server actions and the database check the right.

const initialState: PaymentMethodActionState = { status: 'idle', message: '' }
const INPUT = 'rounded-lg border border-slate-300 px-2 py-1 text-sm'
const BUTTON = 'justify-self-start rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60'

/** Sends the form without React's reset afterwards: after an error the date, note and checkbox stay filled in. */
function submitKeepingFields(action: (data: FormData) => void, pending: boolean) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    // The pressed button carries the outcome.
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter)
    startTransition(() => action(data))
  }
}

export type PaymentMethodTarget = { companyId: string; customerId: string; version: number }

function Target({ target, changeId }: { target: PaymentMethodTarget; changeId?: string }) {
  return (
    <>
      <input type="hidden" name="company_id" value={target.companyId} />
      <input type="hidden" name="customer_id" value={target.customerId} />
      <input type="hidden" name="expected_version" value={target.version} />
      {changeId ? <input type="hidden" name="change_id" value={changeId} /> : null}
    </>
  )
}

function StateMessage({ state }: { state: PaymentMethodActionState }) {
  if (!state.message) return null
  return (
    <p role={state.status === 'error' ? 'alert' : 'status'}
      className={`rounded-xl border px-3 py-2 text-xs ${state.status === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {state.message}
    </p>
  )
}

/** requestId is made on the server for each rendering: sending the form twice makes one change. */
export function PaymentMethodChangeForm({ target, methods, requestId }: {
  target: PaymentMethodTarget; methods: readonly PaymentMethod[]; requestId: string
}) {
  const [state, action, pending] = useActionState(changeCustomerPaymentMethodAction, initialState)
  const id = useId()
  return (
    <form action={action} onSubmit={submitKeepingFields(action, pending)} className="grid gap-2" data-testid="payment-method-change">
      <Target target={target} />
      <input type="hidden" name="request_id" value={requestId} />
      <label htmlFor={id} className="text-xs font-medium text-slate-900">Byt betalsätt enligt kundens önskemål</label>
      <select id={id} name="method" required defaultValue="" className={INPUT}>
        <option value="" disabled>Välj betalsätt</option>
        {methods.map((method) => <option key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</option>)}
      </select>
      <button type="submit" disabled={pending} className={BUTTON}>{pending ? 'Sparar…' : 'Byt betalsätt'}</button>
      <StateMessage state={state} />
    </form>
  )
}

export function PaymentMethodConsentForm({ target, changeId }: { target: PaymentMethodTarget; changeId: string }) {
  const [state, action, pending] = useActionState(recordPaymentMethodConsentAction, initialState)
  const id = useId()
  return (
    <form action={action} onSubmit={submitKeepingFields(action, pending)} className="grid gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="payment-method-consent">
      <Target target={target} changeId={changeId} />
      <p className="text-xs text-slate-800">
        Autogiro kräver kundens skriftliga eller elektroniska medgivande. Medgivandet och kontonumret finns hos den som hanterar
        autogirot. Skriv aldrig in ett kontonummer här.
      </p>
      <label htmlFor={`${id}-form`} className="text-xs font-medium text-slate-900">Medgivandet är</label>
      <select id={`${id}-form`} name="consent_form" className={INPUT}>
        <option value="electronic">Elektroniskt</option>
        <option value="written">Skriftligt</option>
      </select>
      <label htmlFor={`${id}-date`} className="text-xs font-medium text-slate-900">Lämnat den</label>
      <input id={`${id}-date`} type="date" name="consent_given_on" className={INPUT} />
      <label htmlFor={`${id}-reference`} className="text-xs font-medium text-slate-900">Sista 2–4 tecknen i medgivandets referens (valfritt)</label>
      <input id={`${id}-reference`} type="text" name="reference_last" maxLength={4} autoComplete="off" className={INPUT} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="outcome" value="confirmed" disabled={pending} className={BUTTON}>Medgivandet finns</button>
        <button type="submit" name="outcome" value="refused" disabled={pending}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:opacity-60">
          Kunden lämnade inget medgivande
        </button>
      </div>
      <StateMessage state={state} />
    </form>
  )
}

export function PaymentMethodAcknowledgeForm({ target, changeId, providerLabel }: {
  target: PaymentMethodTarget; changeId: string; providerLabel: string
}) {
  const [state, action, pending] = useActionState(acknowledgePaymentMethodAction, initialState)
  const id = useId()
  return (
    <form action={action} onSubmit={submitKeepingFields(action, pending)} className="grid gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="payment-method-acknowledge">
      <Target target={target} changeId={changeId} />
      <p className="text-xs text-slate-800">
        Ändringen skickas inte automatiskt. Ändra hos fakturaleverantören ({providerLabel}) och kvittera sedan här.
      </p>
      <label htmlFor={`${id}-note`} className="text-xs font-medium text-slate-900">Anteckning (krävs om det inte gick)</label>
      <textarea id={`${id}-note`} name="note" maxLength={500} rows={2} className={INPUT} />
      <label htmlFor={`${id}-confirm`} className="flex items-start gap-2 text-xs text-slate-900">
        <input id={`${id}-confirm`} type="checkbox" name="confirm" value="yes" className="mt-0.5" />
        <span>Betalsättet är ändrat hos fakturaleverantören.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="outcome" value="done" disabled={pending} className={BUTTON}>Kvittera</button>
        <button type="submit" name="outcome" value="failed" disabled={pending}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:opacity-60">
          Det gick inte att ändra
        </button>
      </div>
      <StateMessage state={state} />
    </form>
  )
}
