'use client'

import { startTransition, useActionState, useEffect } from 'react'
import { saveBillingSettingsAction } from './actions'
import {
  DISTRIBUTION_METHOD_OPTIONS,
  IDLE_BILLING_SETTINGS_STATE,
  OCR_POLICY_OPTIONS,
  PAYMENT_REFERENCE_POLICY_OPTIONS,
  PAYMENT_TERMS_MAX_DAYS,
  PAYMENT_TERMS_MIN_DAYS,
  type BillingSettingsField,
  type CompanyBillingSettingsView,
} from '@/lib/billing/billingSettingsModel'

type Props = {
  companyId: string
  revision: number
  values: CompanyBillingSettingsView['values']
  canWrite: boolean
}

const FIELD_IDS: Record<BillingSettingsField, string> = {
  paymentTermsDueDays: 'billing-payment-terms',
  distributionMethod: 'billing-distribution-method',
  ocrPolicy: 'billing-ocr-policy',
  paymentReferencePolicy: 'billing-payment-reference-policy',
  expectedRevision: 'billing-settings-status',
}

const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 aria-[invalid=true]:border-rose-500 disabled:bg-slate-100'

function Choice<T extends string>({ field, name, label, hint, options, value, error }: {
  field: BillingSettingsField
  name: string
  label: string
  hint: string
  options: Record<T, string>
  value: T | null
  error?: string
}) {
  const id = FIELD_IDS[field]
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-slate-900">{label}</label>
      <p id={`${id}-hint`} className="text-sm text-slate-600">{hint}</p>
      <select
        id={id}
        name={name}
        required
        defaultValue={value ?? ''}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
        className={inputClass}
      >
        <option value="" disabled>Välj…</option>
        {(Object.entries(options) as Array<[T, string]>).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      {error ? <p id={`${id}-error`} className="mt-1 text-sm font-medium text-rose-800">{error}</p> : null}
    </div>
  )
}

export default function BillingSettingsForm({ companyId, revision, values, canWrite }: Props) {
  const [state, formAction, pending] = useActionState(saveBillingSettingsAction, IDLE_BILLING_SETTINGS_STATE)
  const errors = state.fieldErrors ?? {}
  const currentRevision = state.revision ?? revision

  // Move focus to the first invalid field after a refused save (keyboard and screen reader users).
  useEffect(() => {
    if (state.status !== 'error') return
    const first = (Object.keys(FIELD_IDS) as BillingSettingsField[]).find(field => state.fieldErrors?.[field] && field !== 'expectedRevision')
    const target = first ? document.getElementById(FIELD_IDS[first]) : document.getElementById(FIELD_IDS.expectedRevision)
    target?.focus()
  }, [state])

  return (
    <form
      action={canWrite ? formAction : undefined}
      aria-busy={pending}
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!canWrite || pending) return
        // Dispatch explicitly so a refused save keeps the entered values.
        const formData = new FormData(event.currentTarget)
        startTransition(() => formAction(formData))
      }}
    >
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="expected_revision" value={String(currentRevision)} />

      <div id={FIELD_IDS.expectedRevision} tabIndex={-1} aria-live="polite" className="outline-none">
        {state.status === 'error' ? (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
            {state.message}{errors.expectedRevision ? ` ${errors.expectedRevision}` : ''}
          </p>
        ) : state.status === 'saved' || state.status === 'unchanged' ? (
          <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{state.message}</p>
        ) : pending ? (
          <p role="status" className="text-sm text-slate-600">Sparar…</p>
        ) : null}
      </div>

      {!canWrite ? (
        <p className="text-sm text-slate-700">Du kan se inställningarna men inte ändra dem. Behörigheten ”Hantera faktureringsinställningar” krävs.</p>
      ) : null}

      <fieldset disabled={pending || !canWrite} className="space-y-5">
        <legend className="sr-only">Betalvillkor och fakturaprofil</legend>
        <div>
          <label htmlFor={FIELD_IDS.paymentTermsDueDays} className="text-sm font-semibold text-slate-900">Betalvillkor (dagar)</label>
          <p id={`${FIELD_IDS.paymentTermsDueDays}-hint`} className="text-sm text-slate-600">
            Antal dagar från fakturadatum till förfallodag, hela dagar {PAYMENT_TERMS_MIN_DAYS}–{PAYMENT_TERMS_MAX_DAYS}. Minst {PAYMENT_TERMS_MIN_DAYS} dagar gäller alla fakturor, oavsett fakturapartner (Nordfin, Capway eller fil).
          </p>
          <input
            id={FIELD_IDS.paymentTermsDueDays}
            name="payment_terms_due_days"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            spellCheck={false}
            required
            defaultValue={values?.paymentTermsDueDays ?? ''}
            aria-invalid={errors.paymentTermsDueDays ? true : undefined}
            aria-describedby={errors.paymentTermsDueDays ? `${FIELD_IDS.paymentTermsDueDays}-hint ${FIELD_IDS.paymentTermsDueDays}-error` : `${FIELD_IDS.paymentTermsDueDays}-hint`}
            className={`${inputClass} max-w-32 tabular-nums`}
          />
          {errors.paymentTermsDueDays ? <p id={`${FIELD_IDS.paymentTermsDueDays}-error`} className="mt-1 text-sm font-medium text-rose-800">{errors.paymentTermsDueDays}</p> : null}
        </div>
        <Choice field="distributionMethod" name="distribution_method" label="Hur fakturor skickas"
          hint="”Enligt kundens avtal” använder kundens valda leveranssätt. ”Endast e-post” eller ”Endast brev” stoppar kunder som saknar den uppgiften."
          options={DISTRIBUTION_METHOD_OPTIONS} value={values?.distributionMethod ?? null} error={errors.distributionMethod} />
        <Choice field="ocrPolicy" name="ocr_policy" label="OCR-referens"
          hint="Skapas den från fakturanumret skrivs numret med kontrollsiffra i fakturafilen. Skapar fakturapartnern den lämnas fältet tomt. Valet fryses med varje faktura."
          options={OCR_POLICY_OPTIONS} value={values?.ocrPolicy ?? null} error={errors.ocrPolicy} />
        <Choice field="paymentReferencePolicy" name="payment_reference_policy" label="Betalningsreferens"
          hint="Den referens kunden anger när fakturan betalas."
          options={PAYMENT_REFERENCE_POLICY_OPTIONS} value={values?.paymentReferencePolicy ?? null} error={errors.paymentReferencePolicy} />
      </fieldset>

      {canWrite ? (
        <button
          type="submit"
          className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-60"
          disabled={pending}
        >
          {pending ? 'Sparar…' : 'Spara faktureringsinställningar'}
        </button>
      ) : null}
    </form>
  )
}
