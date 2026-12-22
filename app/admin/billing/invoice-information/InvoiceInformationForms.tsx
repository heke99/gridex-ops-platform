'use client'

import { startTransition, useActionState, type FormEvent, type ReactNode } from 'react'
import { saveEnergyMixAction, saveInvoiceInformationAction, type InvoiceInformationActionState } from './actions'
import type { StoredEnergyMix } from '@/lib/billing/invoiceInformationStore'
import type { InvoiceInformationCompany } from '@/lib/billing/invoiceLegalInformation'

const IDLE: InvoiceInformationActionState = { status: 'idle', message: '' }
const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:bg-slate-100'

function InformationForm({ action, companyId, revision, canWrite, submitLabel, children }: {
  action: (state: InvoiceInformationActionState, data: FormData) => Promise<InvoiceInformationActionState>
  companyId: string; revision: number; canWrite: boolean; submitLabel: string; children: ReactNode
}) {
  const [state, formAction, pending] = useActionState(action, IDLE)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canWrite || pending) return
    // Dispatched explicitly so a refused save keeps the entered values.
    const data = new FormData(event.currentTarget)
    startTransition(() => formAction(data))
  }
  return (
    <form action={canWrite ? formAction : undefined} onSubmit={submit} aria-busy={pending} className="space-y-4">
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="expected_revision" value={String(revision)} />
      <div aria-live="polite">
        {state.status !== 'idle' ? (
          <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${state.status === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{state.message}</p>
        ) : null}
      </div>
      <fieldset disabled={pending || !canWrite} className="space-y-4">{children}</fieldset>
      {canWrite ? (
        <button type="submit" disabled={pending} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
          {pending ? 'Sparar…' : submitLabel}
        </button>
      ) : <p className="text-sm text-slate-700">Behörigheten ”Hantera faktureringsinställningar” krävs för att ändra.</p>}
    </form>
  )
}

function Field({ label, hint, name, value, area = false }: { label: string; hint?: string; name: string; value: string | number | null; area?: boolean }) {
  const shared = { name, defaultValue: value === null ? '' : String(value).replace('.', area ? '.' : ','), className: inputClass }
  return (
    <label className="block text-sm font-semibold text-slate-900">
      {label}
      {hint ? <span className="block font-normal text-slate-600">{hint}</span> : null}
      {area ? <textarea {...shared} rows={4} maxLength={4000} /> : <input {...shared} type="text" />}
    </label>
  )
}

export function EnergyMixForm({ companyId, year, mix, canWrite }: { companyId: string; year: number; mix: StoredEnergyMix | null; canWrite: boolean }) {
  return (
    <InformationForm action={saveEnergyMixAction} companyId={companyId} revision={mix?.revision ?? 0} canWrite={canWrite} submitLabel={`Spara energikällor för ${year}`}>
      <input type="hidden" name="energy_year" value={year} />
      <label className="flex items-center gap-2 text-sm text-slate-900">
        <input type="checkbox" name="no_sales" defaultChecked={mix?.noSales ?? false} /> Bolaget sålde ingen el under {year} (lämna värdena tomma)
      </label>
      <fieldset className="space-y-2 text-sm text-slate-900">
        <legend className="font-semibold">Hur redovisar bolaget elen för {year}?</legend>
        <label className="flex items-start gap-2">
          <input type="radio" name="disclosure_basis" value="guarantees_of_origin" defaultChecked={mix?.basis === 'guarantees_of_origin'} className="mt-1" />
          <span>Med egna ursprungsgarantier. Bolaget har köpt och annullerat ursprungsgarantier för elen, helt eller delvis. Täcker de inte all el räknas resten med residualmixen.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" name="disclosure_basis" value="residual_mix" defaultChecked={mix?.basis === 'residual_mix'} className="mt-1" />
          <span>Med Energimarknadsinspektionens residualmix. Bolaget har inga ursprungsgarantier. Hämta årets siffror på ei.se och fyll i dem här.</span>
        </label>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Förnybart (%)" hint="Vatten, vind, sol och biobränsle." name="renewable_percent" value={mix?.renewablePercent ?? null} />
        <Field label="Kärnkraft (%)" hint="El från kärnkraftverk." name="nuclear_percent" value={mix?.nuclearPercent ?? null} />
        <Field label="Fossilt (%)" hint="Kol, olja, naturgas och torv." name="fossil_percent" value={mix?.fossilPercent ?? null} />
        <Field label="Koldioxid (gram per kWh)" hint="Utsläpp när elen producerades." name="co2_g_per_kwh" value={mix?.co2GramsPerKwh ?? null} />
        <Field label="Kärnbränsleavfall (gram per kWh)" hint="Använt kärnbränsle, med tre decimaler." name="nuclear_waste_g_per_kwh" value={mix?.nuclearWasteGramsPerKwh ?? null} />
        <Field label="Andel med ursprungsgarantier (%)" hint="Hur stor del av den sålda elen som bolaget har annullerat ursprungsgarantier för. Lämnas tom om ni valt residualmixen." name="guarantees_of_origin_percent" value={mix?.guaranteesOfOriginPercent ?? null} />
      </div>
      <Field label="Var siffrorna kommer ifrån" hint="Till exempel: annullerade ursprungsgarantier, Energimarknadsinspektionens residualmix, eller båda. Visas för kunderna." name="source" value={mix?.source ?? null} />
    </InformationForm>
  )
}

export function InvoiceTextsForm({ companyId, revision, company, canWrite }: { companyId: string; revision: number; company: InvoiceInformationCompany; canWrite: boolean }) {
  return (
    <InformationForm action={saveInvoiceInformationAction} companyId={companyId} revision={revision} canWrite={canWrite} submitLabel="Spara fakturainformation">
      <Field area label="Övriga tjänster" hint="Tjänster utöver elleverans som bolaget erbjuder. Skriv att inga erbjuds om så är fallet." name="other_services" value={company.otherServices} />
      <Field area label="Ersättning och återbetalning" hint="Vad som gäller när en tjänst har fakturerats fel eller inte håller utlovad kvalitet. Samma villkor som i avtalet." name="compensation_terms" value={company.compensationTerms} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Genomsnittlig privatkund (kWh per år)" name="average_consumer_kwh" value={company.averageConsumerKwhPerYear} />
        <Field label="Genomsnittlig företagskund (kWh per år)" name="average_business_kwh" value={company.averageBusinessKwhPerYear} />
      </div>
      <Field label="Hur genomsnittet är beräknat" hint="Kundgrupp, år och källa. Visas på fakturan." name="average_user_basis" value={company.averageUserBasis} />
    </InformationForm>
  )
}
