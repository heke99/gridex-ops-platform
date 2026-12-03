'use client'

import { useActionState } from 'react'
import { documentDueDayDeviationAction, revokeDueDayDeviationAction, type DueDayDeviationActionState } from './actions'
import type { DueDayDeviationView } from '@/lib/billing/invoiceDueDayDeviations'

const IDLE: DueDayDeviationActionState = { status: 'idle', message: '' }
const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:bg-slate-100'
const buttonClass = 'rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'

function Status({ state }: { state: DueDayDeviationActionState }) {
  if (state.status === 'idle') return null
  return (
    <p role={state.status === 'error' ? 'alert' : 'status'}
      className={`text-sm font-medium ${state.status === 'error' ? 'text-rose-800' : 'text-emerald-800'}`}>{state.message}</p>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-slate-900">{label}</label>
      {children}
    </div>
  )
}

function RevokeForm({ companyId, deviation, canWrite }: { companyId: string; deviation: DueDayDeviationView; canWrite: boolean }) {
  const [state, action, pending] = useActionState(revokeDueDayDeviationAction, IDLE)
  const id = `due-day-revoke-${deviation.id}`
  return (
    <form action={action} className="mt-2 flex flex-wrap items-end gap-2">
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="deviation_id" value={deviation.id} />
      <div className="min-w-[16rem] flex-1">
        <label htmlFor={id} className="text-sm font-semibold text-slate-900">Anledning till återkallelse</label>
        <input id={id} name="reason" required minLength={3} disabled={!canWrite || pending} className={inputClass} />
      </div>
      <button type="submit" disabled={!canWrite || pending} className={buttonClass}>Återkalla</button>
      <Status state={state} />
    </form>
  )
}

export default function DueDayDeviationForms({ companyId, deviations, canWrite }: {
  companyId: string
  deviations: DueDayDeviationView[]
  canWrite: boolean
}) {
  const [state, action, pending] = useActionState(documentDueDayDeviationAction, IDLE)
  const disabled = !canWrite || pending
  return (
    <div className="space-y-4">
      {deviations.length === 0 ? (
        <p className="text-sm text-slate-600">Inga dokumenterade avvikelser. Konsumentfakturor flyttas till den 28:e.</p>
      ) : (
        <ul className="space-y-3">
          {deviations.map(deviation => (
            <li key={deviation.id} className="rounded-xl border border-slate-200 p-3 text-sm">
              <p className="font-semibold text-slate-900">
                {deviation.customerName ?? deviation.customerId} · {deviation.validFrom} – {deviation.validTo}
                {deviation.revokedAt ? <span className="ml-2 text-amber-800">Återkallad</span> : null}
              </p>
              <p className="text-slate-700">Grund: {deviation.basis}</p>
              <p className="text-slate-700">Underlag: {deviation.documentReference}</p>
              <p className="text-slate-600">Dokumenterad {deviation.documentedAt.slice(0, 10)}</p>
              {deviation.revokedAt
                ? <p className="text-slate-600">Återkallad {deviation.revokedAt.slice(0, 10)}: {deviation.revokeReason}</p>
                : <RevokeForm companyId={companyId} deviation={deviation} canWrite={canWrite} />}
            </li>
          ))}
        </ul>
      )}
      <form action={action} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="expected_company_id" value={companyId} />
        <Field id="due-day-customer" label="Kund-ID">
          <input id="due-day-customer" name="customer_id" required disabled={disabled} className={inputClass} />
        </Field>
        <Field id="due-day-reference" label="Referens till avtal eller underlag">
          <input id="due-day-reference" name="document_reference" required minLength={3} disabled={disabled} className={inputClass} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="due-day-basis" label="Grund för avvikelsen">
            <textarea id="due-day-basis" name="basis" required minLength={10} rows={3} disabled={disabled} className={inputClass} />
          </Field>
        </div>
        <Field id="due-day-documented" label="Dokumenterad datum">
          <input id="due-day-documented" type="date" name="documented_at" required disabled={disabled} className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="due-day-from" label="Gäller från">
            <input id="due-day-from" type="date" name="valid_from" required disabled={disabled} className={inputClass} />
          </Field>
          <Field id="due-day-to" label="Gäller till">
            <input id="due-day-to" type="date" name="valid_to" required disabled={disabled} className={inputClass} />
          </Field>
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <button type="submit" disabled={disabled} className={buttonClass}>Dokumentera avvikelse</button>
          <Status state={state} />
        </div>
      </form>
    </div>
  )
}
