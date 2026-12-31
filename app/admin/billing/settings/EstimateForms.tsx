'use client'

import { startTransition, useActionState } from 'react'
import { saveAnnualConsumptionAction, saveEstimateSettingsAction, type EstimateActionState } from './estimate-actions'
import type { EstimateSettings } from '@/lib/billing/estimatedConsumption'

const IDLE: EstimateActionState = { status: 'idle' }
const input = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100'
const button = 'rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60'

function Notice({ state }: { state: EstimateActionState }) {
  if (state.status === 'idle') return null
  const failed = state.status === 'error'
  return <p role={failed ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${failed ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{state.message}</p>
}

const FIELDS = [
  ['private_annual_kwh', 'privateAnnualKwh', 'Privatperson, kWh per år'],
  ['private_apartment_annual_kwh', 'privateApartmentAnnualKwh', 'Privatperson i lägenhet, kWh per år'],
  ['business_annual_kwh', 'businessAnnualKwh', 'Företag, kWh per år (förslag som bekräftas för varje kund)'],
  ['max_consecutive_months', 'maxConsecutiveMonths', 'Högst antal uppskattade månader i rad (1 eller 2)'],
  ['wait_days', 'waitDays', 'Dagar att vänta på mätvärden efter månadens slut'],
] as const

export function EstimateSettingsForm({ companyId, settings, canWrite }: { companyId: string; settings: EstimateSettings; canWrite: boolean }) {
  const [state, action, pending] = useActionState(saveEstimateSettingsAction, IDLE)
  return (
    <form aria-busy={pending} noValidate className="space-y-3" onSubmit={(event) => {
      event.preventDefault()
      if (!canWrite || pending) return
      const formData = new FormData(event.currentTarget)
      startTransition(() => action(formData))
    }}>
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="expected_revision" value={String(state.revision ?? settings.revision)} />
      <Notice state={state} />
      <fieldset disabled={pending || !canWrite} className="grid gap-3 md:grid-cols-2">
        <legend className="sr-only">Schabloner och frister för uppskattad förbrukning</legend>
        {FIELDS.map(([name, key, label]) => (
          <label key={name} className="text-sm font-semibold text-slate-900">{label}
            <input name={name} inputMode="numeric" required defaultValue={String(settings[key])} className={input} />
          </label>
        ))}
      </fieldset>
      {canWrite ? <button type="submit" disabled={pending} className={button}>{pending ? 'Sparar…' : (state.revision ?? settings.revision) === 0 ? 'Godkänn schablonvärdena' : 'Spara inställningar'}</button> : null}
    </form>
  )
}

export function AnnualConsumptionForm({ companyId, customerId, meteringPointId, templateKwh, unconfirmedKwh, canWrite }: {
  companyId: string; customerId: string; meteringPointId: string; templateKwh: number | null; unconfirmedKwh: number | null; canWrite: boolean
}) {
  const [state, action, pending] = useActionState(saveAnnualConsumptionAction, IDLE)
  return (
    <form aria-busy={pending} noValidate className="mt-3 space-y-3" onSubmit={(event) => {
      event.preventDefault()
      if (!canWrite || pending) return
      const formData = new FormData(event.currentTarget)
      startTransition(() => action(formData))
    }}>
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="metering_point_id" value={meteringPointId} />
      <Notice state={state} />
      <fieldset disabled={pending || !canWrite} className="grid gap-3 md:grid-cols-3">
        <legend className="sr-only">Årsförbrukning</legend>
        <label className="text-sm font-semibold text-slate-900">Årsförbrukning, kWh
          <input name="annual_kwh" inputMode="numeric" required defaultValue={unconfirmedKwh ?? templateKwh ?? ''} className={input} />
        </label>
        <label className="text-sm font-semibold text-slate-900">Uppgiften kommer från
          <select name="source" required defaultValue="" className={input}>
            <option value="" disabled>Välj</option>
            <option value="grid_owner">Nätägaren</option>
            <option value="contract">Avtalet</option>
            <option value="customer">Kunden</option>
            {templateKwh !== null ? <option value="template">Schablon som jag bekräftar</option> : null}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-900">Anteckning
          <input name="note" maxLength={500} className={input} />
        </label>
      </fieldset>
      {canWrite ? <button type="submit" disabled={pending} className={button}>{pending ? 'Sparar…' : 'Spara årsförbrukning'}</button> : null}
    </form>
  )
}
