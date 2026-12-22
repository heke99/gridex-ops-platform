'use client'

import { useEffect, useRef, useState } from 'react'
import {
  OFFER_SENT_METHOD_LABELS, OFFER_SENT_METHODS, SALES_CHANNEL_HEADING, SALES_CHANNEL_LABELS, SALES_CHANNELS, isSalesChannel,
  type SalesChannelCustomerKind, type SalesChannelField,
} from '@/lib/customer-contracts/salesChannel'

// N37: how the contract was sold, and the evidence lag 2005:59 asks for in each case. The server
// and the database check every value (parseSalesChannelForm, 20261222930000).

export type SalesChannelMode = 'signing_link' | 'uploaded_agreement' | 'none'

const MODES: Record<string, SalesChannelMode> = {
  send_for_signing: 'signing_link', uploaded_signed: 'uploaded_agreement',
}
const inputClass = 'min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm'

type Values = Partial<Record<SalesChannelField, string>>

export default function SalesChannelFields({ mode: fixedMode, methodFieldName, customerKind: fixedKind, customerTypeFieldName, initial = {}, errorField, errorMessage }: {
  /** Known use; otherwise read from the form's signing method choice. */
  mode?: SalesChannelMode
  methodFieldName?: string
  /** Null: not known here. The fields say whom they apply to and the server decides. */
  customerKind: SalesChannelCustomerKind | null
  customerTypeFieldName?: string
  initial?: Values
  errorField?: string | null
  errorMessage?: string | null
}) {
  const ref = useRef<HTMLFieldSetElement>(null)
  const [formMode, setFormMode] = useState<SalesChannelMode>('none')
  const [formType, setFormType] = useState<string | null>(null)
  // Tracked and written back as defaults, so a form reset after a server refusal keeps the values.
  const [values, setValues] = useState<Values>(initial)
  const set = (field: SalesChannelField, value: string) => setValues((current) => ({ ...current, [field]: value }))

  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form || (!methodFieldName && !customerTypeFieldName)) return
    const read = () => {
      const data = new FormData(form)
      if (methodFieldName) setFormMode(MODES[String(data.get(methodFieldName) ?? '')] ?? 'none')
      if (customerTypeFieldName) setFormType(String(data.get(customerTypeFieldName) ?? '') || null)
    }
    read()
    form.addEventListener('change', read)
    return () => form.removeEventListener('change', read)
  }, [methodFieldName, customerTypeFieldName])

  const mode = fixedMode ?? formMode
  // A business may be a sole trader; the server reads the organisation number.
  const kind = formType === 'private' ? 'consumer' : formType === 'association' ? 'business' : formType === 'business' ? 'sole_trader' : fixedKind
  const consumerRules = kind === 'consumer' || kind === null
  const channel = isSalesChannel(values.sales_channel) ? values.sales_channel : null
  const phone = channel === 'telephone_company_initiative'
  const upload = mode === 'uploaded_agreement'
  const required = kind === 'consumer'
  const onlyConsumers = kind === null ? ' (krävs för privatkund)' : ''
  const invalid = (field: SalesChannelField) => (errorField === field ? true : undefined)
  const text = (field: SalesChannelField, type: 'datetime-local' | 'time', label: string, isRequired: boolean, help?: string) => (
    <label className="grid gap-1 text-sm">
      <span className="text-slate-700">{label}</span>
      <input type={type} name={field} defaultValue={values[field] ?? ''} onChange={(event) => set(field, event.target.value)}
        required={isRequired} aria-invalid={invalid(field)} className={inputClass} />
      {help ? <span className="text-xs text-slate-600">{help}</span> : null}
    </label>
  )
  const checkbox = (field: SalesChannelField, label: string, isRequired: boolean) => (
    <label className="flex items-start gap-2 text-sm md:col-span-2">
      <input type="checkbox" name={field} value="yes" defaultChecked={values[field] === 'yes'} required={isRequired} aria-invalid={invalid(field)}
        onChange={(event) => set(field, event.target.checked ? 'yes' : '')} className="mt-1 size-4 shrink-0" />
      <span className="text-slate-700">{label}</span>
    </label>
  )

  return (
    <fieldset ref={ref} hidden={mode === 'none'} className={mode === 'none' ? undefined : 'grid min-w-0 gap-3 rounded-2xl border border-slate-200 p-4 text-sm md:col-span-2 md:grid-cols-2'}>
      {mode === 'none' ? null : (
        <>
          <legend className="px-1 font-medium text-slate-900">{SALES_CHANNEL_HEADING}</legend>
          <div className="grid gap-2 md:col-span-2">
            {SALES_CHANNELS.map((value) => (
              <label key={value} className="flex items-start gap-2">
                <input type="radio" name="sales_channel" value={value} required defaultChecked={channel === value} aria-invalid={invalid('sales_channel')}
                  onChange={() => set('sales_channel', value)} className="mt-1" />
                <span>{SALES_CHANNEL_LABELS[value]}</span>
              </label>
            ))}
          </div>

          {phone && consumerRules ? (
            <>
              {!upload ? (
                <p className="text-xs leading-5 text-slate-600 md:col-span-2">
                  Signeringsmejlet är det skriftliga anbudet efter samtalet. Hela anbudet bifogas som PDF, och mejlet och signeringssidan upplyser kunden om att avtalet är ogiltigt utan skriftligt godkännande. Har kunden ingen e-post: skicka anbudet som brev och ladda upp det signerade avtalet.
                </p>
              ) : null}
              {text('sales_call_at', 'datetime-local', `När ringde bolaget kunden?${onlyConsumers}`, required)}
              {upload ? (
                <>
                  {text('sales_offer_sent_at', 'datetime-local', `När skickades anbudet skriftligt?${onlyConsumers}`, required)}
                  <div role="group" aria-label="Hur skickades anbudet?" className="grid content-start gap-1">
                    <span className="text-slate-700">Hur skickades anbudet?{onlyConsumers}</span>
                    {OFFER_SENT_METHODS.filter((value) => value !== 'sms' || !required).map((value) => (
                      <label key={value} className="flex items-start gap-2">
                        <input type="radio" name="sales_offer_sent_method" value={value} required={required} aria-invalid={invalid('sales_offer_sent_method')}
                          defaultChecked={values.sales_offer_sent_method === value} onChange={() => set('sales_offer_sent_method', value)} className="mt-1" />
                        <span>{OFFER_SENT_METHOD_LABELS[value]}</span>
                      </label>
                    ))}
                  </div>
                  {text('sales_signed_time', 'time', 'Klockslag då kunden skrev under', false, 'Behövs när kunden skrev under samma dag som anbudet skickades.')}
                  {checkbox('sales_invalidity_notice', `Det skriftliga anbudet upplyste kunden om att avtalet är ogiltigt, och att kunden inte behöver betala, om kunden inte godkänner det skriftligt efter samtalet.${onlyConsumers}`, required)}
                </>
              ) : null}
            </>
          ) : null}

          {channel === 'off_premises' && consumerRules ? (upload ? (
            <div role="group" aria-label="Information och avtalskopia" className="grid gap-1 md:col-span-2">
              <span className="text-slate-700">Hur fick kunden informationen och sin kopia av avtalet?{onlyConsumers}</span>
              {([['paper', 'På papper'], ['digital_consent', 'Digitalt, kunden har samtyckt till det']] as const).map(([value, label]) => (
                <label key={value} className="flex items-start gap-2">
                  <input type="radio" name="sales_information_form" value={value} required={required} aria-invalid={invalid('sales_information_form')}
                    defaultChecked={values.sales_information_form === value} onChange={() => set('sales_information_form', value)} className="mt-1" />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-xs leading-5 text-slate-600 md:col-span-2">
              Kunden kryssar på signeringssidan i att information och avtalskopia får lämnas digitalt. Vill kunden ha papper: lämna informationen på papper och ladda upp det signerade avtalet i stället.
            </p>
          )) : null}

          {upload && channel && channel !== 'company_premises' && kind !== 'business'
            ? checkbox('sales_withdrawal_information', `Kunden fick information om 14 dagars ångerrätt och ångerblanketten innan avtalet skrevs under${kind === 'consumer' ? '.' : ' (krävs för privatkund och enskild firma).'}`, kind === 'consumer')
            : null}
          {errorMessage ? <p role="alert" className="text-xs text-red-700 md:col-span-2">{errorMessage}</p> : null}
        </>
      )}
    </fieldset>
  )
}
