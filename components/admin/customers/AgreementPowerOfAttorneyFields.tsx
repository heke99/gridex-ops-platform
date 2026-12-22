'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AGREEMENT_POA_HEADING, AGREEMENT_POA_HELP, AGREEMENT_POA_INFORMATION_LABEL, AGREEMENT_POA_SWITCH_LABEL, AGREEMENT_POA_WHOLE_AGREEMENT_HELP,
  AGREEMENT_POA_WHOLE_AGREEMENT_LABEL, type AgreementPoaField, type AgreementPoaValues,
} from '@/lib/customer-contracts/agreementPowerOfAttorneyForm'

// The fullmakt inside an uploaded signed agreement. Never preticked; the server checks every value.

const inputClass = 'min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm'

export default function AgreementPowerOfAttorneyFields({ errorField, errorMessage, initial = {}, methodFieldName }: {
  errorField?: string | null
  errorMessage?: string | null
  initial?: AgreementPoaValues
  /** The form's signing method choice: the fields are shown only for an uploaded signed agreement. */
  methodFieldName?: string
}) {
  const ref = useRef<HTMLFieldSetElement>(null)
  const [uploaded, setUploaded] = useState(!methodFieldName)
  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form || !methodFieldName) return
    const read = () => setUploaded(new FormData(form).get(methodFieldName) === 'uploaded_signed')
    read()
    form.addEventListener('change', read)
    return () => form.removeEventListener('change', read)
  }, [methodFieldName])
  // Tracked and written back as defaults, so a form reset after a server refusal keeps the values.
  const [values, setValues] = useState<AgreementPoaValues>(initial)
  const set = (field: AgreementPoaField, value: string) => setValues((current) => ({ ...current, [field]: value }))
  const invalid = (field: AgreementPoaField) => (errorField === field ? true : undefined)
  const checkbox = (field: AgreementPoaField, label: string) => (
    <label className="flex items-start gap-2 md:col-span-2">
      <input type="checkbox" name={field} value="yes" defaultChecked={values[field] === 'yes'} aria-invalid={invalid(field)}
        onChange={(event) => set(field, event.target.checked ? 'yes' : '')} className="mt-1 size-4 shrink-0" />
      <span className="text-slate-700">{label}</span>
    </label>
  )
  const any = values.poa_in_agreement_information === 'yes' || values.poa_in_agreement_switch === 'yes'
  if (!uploaded) return <fieldset ref={ref} hidden />
  return (
    <fieldset ref={ref} className="grid min-w-0 gap-3 rounded-2xl border border-slate-200 p-4 text-sm md:col-span-2 md:grid-cols-2">
      <legend className="px-1 font-medium text-slate-900">{AGREEMENT_POA_HEADING}</legend>
      <p className="text-xs leading-5 text-slate-600 md:col-span-2">{AGREEMENT_POA_HELP}</p>
      {checkbox('poa_in_agreement_information', AGREEMENT_POA_INFORMATION_LABEL)}
      {checkbox('poa_in_agreement_switch', AGREEMENT_POA_SWITCH_LABEL)}
      {any ? (
        <>
          <label className="grid content-start gap-1">
            <span className="text-slate-700">Vem skrev under fullmakten?</span>
            <input type="text" name="poa_in_agreement_signer" required maxLength={200} autoComplete="off" defaultValue={values.poa_in_agreement_signer ?? ''}
              onChange={(event) => set('poa_in_agreement_signer', event.target.value)} aria-invalid={invalid('poa_in_agreement_signer')} className={inputClass} />
          </label>
          <label className="grid content-start gap-1">
            <span className="text-slate-700">Fullmaktens sista dag, om avtalet anger en annan tid än 12 månader</span>
            <input type="date" name="poa_in_agreement_last_day" defaultValue={values.poa_in_agreement_last_day ?? ''}
              onChange={(event) => set('poa_in_agreement_last_day', event.target.value)} aria-invalid={invalid('poa_in_agreement_last_day')} className={inputClass} />
            <span className="text-xs text-slate-600">Lämna tomt om fullmakten gäller i 12 månader från underskriften.</span>
          </label>
          {checkbox('poa_in_agreement_send_whole', AGREEMENT_POA_WHOLE_AGREEMENT_LABEL)}
          <p className="text-xs leading-5 text-slate-600 md:col-span-2">{AGREEMENT_POA_WHOLE_AGREEMENT_HELP}</p>
        </>
      ) : null}
      {errorField && errorMessage ? <p role="alert" className="text-xs font-medium text-red-700 md:col-span-2">{errorMessage}</p> : null}
    </fieldset>
  )
}
