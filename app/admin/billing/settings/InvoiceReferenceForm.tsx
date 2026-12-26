'use client'

import { startTransition, useActionState } from 'react'
import { saveInvoiceReferenceAction } from './actions'
import {
  IDLE_INVOICE_REFERENCE_STATE, INVOICE_REFERENCE_LABELS, INVOICE_REFERENCE_MAX_LENGTH, type InvoiceReferenceField, type InvoiceReferenceView,
} from '@/lib/billing/invoiceReferenceModel'

const FIELDS: Array<{ field: InvoiceReferenceField; name: string; type: 'url' | 'text'; hint: string }> = [
  { field: 'informationUrl', name: 'information_url', type: 'url', hint: 'En sida om uppsägning, byte av elleverantör, jämförelse av avtal, elens ursprung, övriga tjänster, ersättning, klagomål, kundens rättigheter och tvistlösning.' },
  { field: 'termsUrl', name: 'terms_url', type: 'url', hint: 'Sidan där kunden hittar vad avtalet innehåller, till exempel Mina sidor.' },
  { field: 'adviceContact', name: 'advice_contact', type: 'text', hint: 'Namn och kontaktväg till oberoende rådgivning, till exempel kommunens energi- och klimatrådgivning.' },
]

export default function InvoiceReferenceForm({ companyId, reference, canWrite }: { companyId: string; reference: InvoiceReferenceView; canWrite: boolean }) {
  const [state, action, pending] = useActionState(saveInvoiceReferenceAction, IDLE_INVOICE_REFERENCE_STATE)
  return (
    <form aria-busy={pending} noValidate className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (!canWrite || pending) return
      const formData = new FormData(event.currentTarget)
      startTransition(() => action(formData))
    }}>
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="expected_revision" value={String(state.revision ?? reference.revision)} />
      {state.status !== 'idle' ? (
        <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${state.status === 'error' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          {state.message}{state.fieldErrors?.expectedRevision ? ` ${state.fieldErrors.expectedRevision}` : ''}
        </p>
      ) : null}
      <fieldset disabled={pending || !canWrite} className="space-y-4">
        <legend className="sr-only">Hänvisningar till fakturan</legend>
        {FIELDS.map(({ field, name, type, hint }) => {
          const id = `invoice-reference-${name}`, error = state.fieldErrors?.[field]
          return (
            <div key={field}>
              <label htmlFor={id} className="text-sm font-semibold text-slate-900">{INVOICE_REFERENCE_LABELS[field]}</label>
              <p id={`${id}-hint`} className="text-sm text-slate-600">{hint}</p>
              <input id={id} name={name} type={type} required maxLength={INVOICE_REFERENCE_MAX_LENGTH[field]} defaultValue={reference.values[field] ?? ''} placeholder={type === 'url' ? 'https://' : undefined}
                aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 aria-[invalid=true]:border-rose-500 disabled:bg-slate-100" />
              {error ? <p id={`${id}-error`} className="mt-1 text-sm font-medium text-rose-800">{error}</p> : null}
            </div>
          )
        })}
      </fieldset>
      {canWrite ? <button type="submit" disabled={pending} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">{pending ? 'Sparar…' : 'Spara hänvisningar'}</button> : null}
    </form>
  )
}
