'use client'

import { startTransition, useActionState, type FormEvent, type ReactNode } from 'react'
import {
  manageLegalCaseAction, registerEstateCaseAction, registerSocialServicesNoticeAction, type LegalCaseActionState,
} from '@/app/admin/customers/[id]/legal-case-actions'
import { ESTATE_DECISIONS, ESTATE_KINDS, ESTATE_ROLES, SOCIAL_MEASURES, type StaffLegalCase } from '@/lib/customer-legal/staffLegalCaseForm'

const initialState: LegalCaseActionState = { status: 'idle', message: '' }
const INPUT = 'w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm'
const BUTTON = 'justify-self-start rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60'

export type LegalCaseTarget = { companyId: string; customerId: string }
type Action = (previous: LegalCaseActionState, form: FormData) => Promise<LegalCaseActionState>

/** Sends the form without React's reset afterwards: after an error what staff filled in stays. */
function CaseForm({ target, action, submit, children, testId }: { target: LegalCaseTarget; action: Action; submit: string; children: ReactNode; testId: string }) {
  const [state, dispatch, pending] = useActionState(action, initialState)
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    startTransition(() => dispatch(data))
  }
  return (
    <form action={dispatch} onSubmit={onSubmit} className="grid gap-3 text-sm" data-testid={testId}>
      <input type="hidden" name="company_id" value={target.companyId} />
      <input type="hidden" name="customer_id" value={target.customerId} />
      {children}
      <button type="submit" disabled={pending} className={BUTTON}>{pending ? 'Sparar…' : submit}</button>
      {state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 text-xs ${state.status === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>{state.message}</p> : null}
    </form>
  )
}

function Select({ name, label, options, empty, value, required }: { name: string; label: string; options: Record<string, string>; empty: string; value?: string; required?: boolean }) {
  return (
    <label className="grid gap-1"><span className="font-medium">{label}</span>
      <select name={name} defaultValue={value ?? ''} required={required} className={INPUT}>
        <option value="">{empty}</option>
        {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  )
}

const stringOf = (value: unknown) => typeof value === 'string' ? value : ''

function EstateFields({ details }: { details?: Record<string, unknown> }) {
  return (
    <>
      <Select name="estate_kind" label="Slag" options={ESTATE_KINDS} empty="Välj" value={stringOf(details?.estateKind)} required />
      <Select name="representative_role" label="Företrädare för boet" options={ESTATE_ROLES} empty="Inte känd ännu" value={stringOf(details?.representativeRole)} />
      <label className="flex items-start gap-2">
        <input type="checkbox" name="representative_verified" value="yes" defaultChecked={details?.representativeVerified === true} className="mt-1" />
        <span>Företrädarens behörighet är kontrollerad mot underlag, till exempel bouppteckning eller förordnande.</span>
      </label>
      <label className="grid gap-1"><span className="font-medium">Underlagets dokument- eller ärendenummer</span>
        <input name="document_reference" maxLength={100} defaultValue={stringOf(details?.documentReference)} className={INPUT} />
        <span className="text-xs text-slate-600">Skriv inte namn eller personnummer här.</span>
      </label>
      <Select name="contract_decision" label="Boets besked om avtalet" options={ESTATE_DECISIONS} empty="Inget besked ännu" value={stringOf(details?.contractDecision)} />
    </>
  )
}

function MeasureFields({ details }: { details?: Record<string, unknown> }) {
  return (
    <>
      <Select name="protected_customer" label="Är kunden skyddad?" options={{ no: 'Nej', yes: 'Ja' }} empty="Välj" required
        value={details?.protectedCustomer === true ? 'yes' : details?.protectedCustomer === false ? 'no' : ''} />
      <Select name="chosen_measure" label="Vald åtgärd" options={SOCIAL_MEASURES} empty="Välj" value={stringOf(details?.chosenMeasure)} required />
    </>
  )
}

export function RegisterEstateCaseForm({ target, today }: { target: LegalCaseTarget; today: string }) {
  return (
    <CaseForm target={target} action={registerEstateCaseAction} submit="Registrera" testId="register-estate-case">
      <label className="grid gap-1"><span className="font-medium">Dag då bolaget fick veta det</span>
        <input type="date" name="notified_on" required max={today} className={INPUT} /></label>
      <EstateFields />
    </CaseForm>
  )
}

export function RegisterSocialServicesNoticeForm({ target, today, contracts }: { target: LegalCaseTarget; today: string; contracts: ReadonlyArray<{ id: string; label: string }> }) {
  return (
    <CaseForm target={target} action={registerSocialServicesNoticeAction} submit="Registrera underrättelsen" testId="register-social-services-notice">
      <Select name="contract_id" label="Avtal som skulden gäller" options={Object.fromEntries(contracts.map((contract) => [contract.id, contract.label]))} empty="Välj avtal" required />
      <label className="grid gap-1"><span className="font-medium">Kommunkod där kunden får elen (fyra siffror)</span>
        <input name="municipality_code" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required className={INPUT} /></label>
      <label className="grid gap-1"><span className="font-medium">Betalningsuppmaningens nummer</span>
        <input name="payment_demand_reference" maxLength={100} required className={INPUT} /></label>
      <label className="grid gap-1"><span className="font-medium">Betalningsuppmaningen skickades</span>
        <input type="date" name="payment_demand_sent_on" required max={today} className={INPUT} /></label>
      <label className="grid gap-1"><span className="font-medium">Socialnämnden underrättades</span>
        <input type="date" name="notified_on" required max={today} className={INPUT} /></label>
      <MeasureFields />
    </CaseForm>
  )
}

export function UpdateLegalCaseForm({ target, record }: { target: LegalCaseTarget; record: Pick<StaffLegalCase, 'id' | 'kind' | 'details'> }) {
  return (
    <CaseForm target={target} action={manageLegalCaseAction} submit="Spara ändringen" testId="update-legal-case">
      <input type="hidden" name="case_action" value="update" /><input type="hidden" name="case_kind" value={record.kind} />
      <input type="hidden" name="record_id" value={record.id} />
      {record.kind === 'estate_case' ? <EstateFields details={record.details} /> : <MeasureFields details={record.details} />}
    </CaseForm>
  )
}

export function CloseLegalCaseForm({ target, recordId, action }: { target: LegalCaseTarget; recordId: string; action: 'close' | 'reopen' }) {
  return (
    <CaseForm target={target} action={manageLegalCaseAction} submit={action === 'close' ? 'Avsluta ärendet' : 'Öppna igen'} testId={`${action}-legal-case`}>
      <input type="hidden" name="case_action" value={action} /><input type="hidden" name="record_id" value={recordId} />
    </CaseForm>
  )
}
