'use client'

import { useActionState } from 'react'
import {
  approveCreditDeductionAction,
  withdrawCreditDeductionAction,
  type CreditDeductionActionState,
} from '@/app/admin/customers/[id]/credit-deduction-actions'
import { CREDIT_DEDUCTION_APPROVE_LABEL, CREDIT_DEDUCTION_WITHDRAW_LABEL } from '@/lib/billing/creditDisplay'

// QB22: staff approve, after review, the deduction of a credit note whose original the invoice provider credited,
// and can withdraw that approval while nothing is allocated. The server action and the database check the right.

const initialState: CreditDeductionActionState = { status: 'idle', message: '' }

type Target = { companyId: string; customerId: string; creditNoteId: string; creditNumber: string }

function StateMessage({ state }: { state: CreditDeductionActionState }) {
  if (!state.message) return null
  return (
    <p role={state.status === 'error' ? 'alert' : 'status'}
      className={`mt-2 rounded-xl border px-3 py-2 text-xs ${state.status === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {state.message}
    </p>
  )
}

function Hidden({ target }: { target: Target }) {
  return (
    <>
      <input type="hidden" name="company_id" value={target.companyId} />
      <input type="hidden" name="customer_id" value={target.customerId} />
      <input type="hidden" name="credit_note_id" value={target.creditNoteId} />
    </>
  )
}

export function CreditDeductionApproveForm({ target }: { target: Target }) {
  const [state, formAction, pending] = useActionState(approveCreditDeductionAction, initialState)
  const reasonId = `credit-deduction-reason-${target.creditNoteId}`
  const confirmId = `credit-deduction-confirm-${target.creditNoteId}`
  return (
    <details className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="credit-deduction-approve">
      <summary className="cursor-pointer text-xs font-semibold text-amber-900">{CREDIT_DEDUCTION_APPROVE_LABEL}</summary>
      <form action={formAction} className="mt-2 grid gap-2">
        <Hidden target={target} />
        <p className="text-xs text-slate-700">
          Fakturaleverantören har krediterat originalfakturan. Godkänn bara när bolaget har granskat fallet och kunden
          ska få {target.creditNumber} avdragen på nästa faktura.
        </p>
        <label htmlFor={reasonId} className="text-xs font-medium text-slate-900">Skäl (krävs)</label>
        <textarea id={reasonId} name="reason" required maxLength={1000} rows={2}
          className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
        <label htmlFor={confirmId} className="flex items-start gap-2 text-xs text-slate-900">
          <input id={confirmId} type="checkbox" name="confirm" value="yes" required className="mt-0.5" />
          <span>Jag har granskat fallet och godkänner att {target.creditNumber} dras av på kundens nästa faktura.</span>
        </label>
        <button type="submit" disabled={pending}
          className="justify-self-start rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">
          {pending ? 'Sparar…' : 'Godkänn avdrag'}
        </button>
        <StateMessage state={state} />
      </form>
    </details>
  )
}

export function CreditDeductionWithdrawForm({ target }: { target: Target }) {
  const [state, formAction, pending] = useActionState(withdrawCreditDeductionAction, initialState)
  return (
    <form action={formAction} className="mt-1" data-testid="credit-deduction-withdraw">
      <Hidden target={target} />
      <button type="submit" disabled={pending}
        className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-900 disabled:opacity-60">
        {pending ? 'Ångrar…' : CREDIT_DEDUCTION_WITHDRAW_LABEL}
      </button>
      <StateMessage state={state} />
    </form>
  )
}
