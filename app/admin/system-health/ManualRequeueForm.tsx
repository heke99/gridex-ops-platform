'use client'

import { useActionState } from 'react'
import { requeueManualEmailFormAction, type ManualRequeueFormState } from './actions'

// AVT-084: the values must match MANUAL_REQUEUE_CHECK_RESULTS in
// lib/email/manualEmailOutbox.ts (asserted in the system health form test).
export const MANUAL_REQUEUE_CHECK_LABELS = {
  provider_has_no_record: 'Leverantören har ingen uppgift om utskicket',
  provider_reports_not_delivered: 'Leverantören uppger att utskicket inte levererades',
} as const

const initialState: ManualRequeueFormState = { status: 'idle', message: '' }

export default function ManualRequeueForm({ outboxId, companyId }: { outboxId: string; companyId: string }) {
  const [state, action, pending] = useActionState(requeueManualEmailFormAction, initialState)
  const checkId = `check-${outboxId}`
  const reasonId = `reason-${outboxId}`
  return (
    <form action={action} className="grid w-full max-w-md gap-2 text-xs">
      <input type="hidden" name="outbox_id" value={outboxId} />
      <input type="hidden" name="outbox_kind" value="manual" />
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="decision" value="requeue" />
      <label htmlFor={checkId} className="font-medium text-slate-800">Vad visar leverantörens kontroll?</label>
      <select id={checkId} name="check_result" required defaultValue="" className="rounded-lg border border-slate-300 bg-white p-2">
        <option value="" disabled>Välj resultat</option>
        {Object.entries(MANUAL_REQUEUE_CHECK_LABELS).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
      <label htmlFor={reasonId} className="font-medium text-slate-800">Motivering (minst 10 tecken)</label>
      <textarea id={reasonId} name="reason" minLength={10} maxLength={1000} required rows={2} className="rounded-lg border border-slate-300 bg-white p-2" />
      <button type="submit" disabled={pending} className="justify-self-start rounded-xl bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">
        Köa om efter granskning
      </button>
      {state.status === 'refused' ? <p role="alert" className="text-red-800">{state.message}</p> : null}
      {state.status === 'requeued' ? <p role="status" className="text-emerald-800">{state.message}</p> : null}
    </form>
  )
}
