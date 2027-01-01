'use client'

import { startTransition, useActionState, type FormEvent, type ReactNode } from 'react'
import { IDLE_CUSTOMER_ACTION_STATE as idle, type CustomerActionState } from '@/app/admin/customers/[id]/customer-action-state'
import { approveMeteringProposalAction, decideMeteringCaseAction, requestMeteringByMailAction, setMeteringMailSendingAction } from '@/app/admin/customers/[id]/metering-mail-actions'

type Scope = { companyId: string; customerId: string }
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2'

function Form({ action, scope, hidden, button, plain, children }: { action: (previous: CustomerActionState, form: FormData) => Promise<CustomerActionState>; scope: Scope; hidden: Record<string, string>; button: string; plain?: boolean; children?: ReactNode }) {
  const [state, dispatch, pending] = useActionState(action, idle)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => dispatch(form))
  }
  return (
    <form action={dispatch} onSubmit={submit} className="grid content-start gap-2 text-sm">
      <input type="hidden" name="expected_company_id" value={scope.companyId} /><input type="hidden" name="customer_id" value={scope.customerId} />
      {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
      {state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={state.status === 'error' ? 'text-red-700' : 'text-emerald-800'}>{state.message}</p> : null}
      <div><button disabled={pending} className={plain ? 'rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-900 disabled:opacity-50' : 'rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50'}>{pending ? 'Sparar…' : button}</button></div>
    </form>
  )
}

export const MailCaseForm = ({ caseId, ...scope }: Scope & { caseId: string }) =>
  <Form action={requestMeteringByMailAction} scope={scope} hidden={{ case_id: caseId }} button="Begär via mejl" />

export const SupplementForm = ({ caseId, ...scope }: Scope & { caseId: string }) =>
  <Form action={requestMeteringByMailAction} scope={scope} hidden={{ case_id: caseId, supplement: 'yes' }} button="Be om det som saknas" />

export const MailRequestForm = ({ requests, prefill, ...scope }: Scope & { prefill: string; requests: Array<{ id: string; label: string }> }) =>
  <Form action={requestMeteringByMailAction} scope={scope} hidden={{}} button="Begär via mejl" plain>
    <label>Begär mätvärden via mejl i stället för<select name="data_request_id" required defaultValue={prefill} className={field}><option value="" disabled>Välj begäran</option>{requests.map(request => <option key={request.id} value={request.id}>{request.label}</option>)}</select></label>
  </Form>

export const ApproveForm = ({ caseId, proposalId, rowsHash, ...scope }: Scope & { caseId: string; proposalId: string; rowsHash: string }) =>
  <Form action={approveMeteringProposalAction} scope={scope} hidden={{ case_id: caseId, proposal_id: proposalId, rows_hash: rowsHash }} button="Godkänn värdena">
    <label className="flex items-start gap-2"><input type="checkbox" name="checked" value="yes" required className="mt-1" />Jag har jämfört med originalfilen och värdena stämmer</label>
  </Form>

export const DecideForm = ({ caseId, proposalId, decision, ...scope }: Scope & { caseId: string; proposalId?: string; decision: 'los' | 'oppna' | 'avvisa' }) =>
  <Form action={decideMeteringCaseAction} scope={scope} hidden={{ case_id: caseId, decision, ...(proposalId ? { proposal_id: proposalId } : {}) }} button={decision === 'los' ? 'Markera som löst' : decision === 'oppna' ? 'Öppna igen' : 'Avvisa värdena'} plain>
    <label>{decision === 'oppna' ? 'Varför? (frivilligt)' : decision === 'los' ? 'Hur löstes det?' : 'Varför avvisas värdena?'}<input name="note" required={decision !== 'oppna'} minLength={decision === 'oppna' ? undefined : 3} maxLength={1000} className={field} /></label>
  </Form>

export const SendingForm = ({ enabled, ...scope }: Scope & { enabled: boolean }) =>
  <Form action={setMeteringMailSendingAction} scope={scope} hidden={{ enabled: enabled ? 'off' : 'on' }} button={enabled ? 'Stäng av mejl till nätägaren' : 'Slå på mejl till nätägaren'} plain />
