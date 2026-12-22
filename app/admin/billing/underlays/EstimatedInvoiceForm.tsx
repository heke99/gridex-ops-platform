'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { ESTIMATE_METHOD_LABEL } from '@/lib/billing/estimatedConsumptionText'
import { estimatedInvoiceAction, type EstimateFormState } from './estimateActions'

type Props = { companyId: string; customerId: string; meteringPointId: string; month: string }

const day = (instant: string, lastDay = false) => new Date(Date.parse(instant) - (lastDay ? 1 : 0)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const kwh = (value: number) => `${value.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} kWh`

export default function EstimatedInvoiceForm({ companyId, customerId, meteringPointId, month }: Props) {
  const [state, submit, pending] = useActionState<EstimateFormState, FormData>(estimatedInvoiceAction, { kind: 'idle' })
  const reasonId = `estimate-reason-${customerId}-${meteringPointId}-${month}`
  if (state.kind === 'ready') {
    return <p role="status" className="text-sm text-emerald-900">Underlaget är klart. Gå till <Link className="underline" href={`/admin/billing?month=${month}`}>Fakturor</Link> och förbered månadens fakturor. En faktura på uppskattad förbrukning märks som preliminär.</p>
  }
  return (
    <form action={submit} className="space-y-3">
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="metering_point_id" value={meteringPointId} />
      <input type="hidden" name="month" value={month} />
      {state.kind === 'unavailable' ? <p role="alert" className="text-sm text-rose-900">{state.reason}</p> : null}
      {state.kind === 'proposal' ? (
        <>
          <ul className="space-y-1 text-sm">
            {state.estimates.map(estimate => (
              <li key={estimate.sha256}>
                <input type="hidden" name="shown" value={estimate.sha256} />
                {day(estimate.start)} – {day(estimate.end, true)}: <strong>{kwh(estimate.estimatedKwh)}</strong> uppskattas från {ESTIMATE_METHOD_LABEL[estimate.method]}
                {estimate.annualKwh ? ` (${kwh(estimate.annualKwh)} per år)` : ''}
                {estimate.referenceStart && estimate.referenceEnd ? ` (${day(estimate.referenceStart)} – ${day(estimate.referenceEnd, true)})` : ''}.
              </li>
            ))}
          </ul>
          <label htmlFor={reasonId} className="grid gap-1 text-sm font-medium">
            Varför saknas mätvärden?
            <textarea id={reasonId} name="reason" required minLength={5} maxLength={500} rows={2} className="rounded-xl border border-slate-300 px-3 py-2 font-normal" />
          </label>
          <button type="submit" name="step" value="approve" disabled={pending} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {pending ? 'Sparar…' : 'Godkänn uppskattningen'}
          </button>
        </>
      ) : (
        <button type="submit" name="step" value="propose" disabled={pending} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {pending ? 'Räknar…' : 'Räkna fram uppskattning'}
        </button>
      )}
    </form>
  )
}
