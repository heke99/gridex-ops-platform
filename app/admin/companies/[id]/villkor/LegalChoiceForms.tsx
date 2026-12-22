'use client'

import { useActionState, useState } from 'react'
import { compareLegalTexts, unknownLegalFields } from '@/lib/legal/textComparison'
import { isWithdrawalTextModule, WITHDRAWAL_STANDARD_REQUIRED } from '@/lib/legal/withdrawalText'
import type { LegalChoiceState } from './actions'

type Action = (state: LegalChoiceState, data: FormData) => Promise<LegalChoiceState>
type Option = { value: string; label: string }
export type LegalChoiceFormProps = {
  action: Action
  companyName: string
  modules: Option[]
  choices: Option[]
  products: Array<{ id: string; name: string }>
  templates: Array<{ id: string; type: string; version: string; title: string; body: string }>
  originals: Array<{ id: string; module_key: string; file_name: string; received_on: string }>
  offers: Array<{ offer_id: string; name: string; contract_product_id: string | null; customer_type: string; required_modules: string[] }>
  knownFields: readonly string[]
}

const FIELD = 'min-w-0 rounded-2xl border border-slate-300 px-4 py-3 text-sm'
const START: LegalChoiceState = { ok: false, message: '' }

function Result({ state }: { state: LegalChoiceState }) {
  if (!state.message) return null
  return (
    <p role={state.ok ? 'status' : 'alert'} className={`rounded-2xl border p-4 text-sm font-semibold ${state.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
      {state.message}
    </p>
  )
}

export function LegalOriginalForm({ action, modules }: { action: Action; modules: Option[] }) {
  const [state, submit, pending] = useActionState(action, START)
  return (
    <form action={submit} className="mt-4 grid gap-4 md:grid-cols-2" aria-busy={pending}>
      <label className="grid gap-2 text-sm font-medium text-slate-700">Avtalsdel
        <select name="module_key" required defaultValue="" className={FIELD}>
          <option value="" disabled>Välj avtalsdel</option>
          {modules.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-sm font-medium text-slate-700">Fil (högst 10 MB)
        <input name="file" type="file" required className={FIELD} />
      </label>
      <label className="grid gap-2 text-sm font-medium text-slate-700">Skickat av
        <input name="sender" required maxLength={200} className={FIELD} />
      </label>
      <label className="grid gap-2 text-sm font-medium text-slate-700">Mottaget den
        <input name="received_on" type="date" required className={FIELD} />
      </label>
      <label className="grid gap-2 text-sm font-medium text-slate-700 md:col-span-2">Godkänt av hos bolaget, och med vilken rätt
        <input name="mandate" required maxLength={500} className={FIELD} />
      </label>
      <div className="md:col-span-2 space-y-3">
        <button disabled={pending} className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-black text-white disabled:opacity-50">Spara original</button>
        <Result state={state} />
      </div>
    </form>
  )
}

export function LegalChoiceForm(props: LegalChoiceFormProps) {
  const [state, submit, pending] = useActionState(props.action, START)
  const [moduleKey, setModuleKey] = useState('')
  const [choice, setChoice] = useState('')
  const [scope, setScope] = useState('')
  const [productIds, setProductIds] = useState<string[]>([])
  const [customerType, setCustomerType] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')

  const template = props.templates.find((item) => item.type === moduleKey) ?? null
  const standardRequired = isWithdrawalTextModule(moduleKey)
  const withText = choice === 'standard_with_addendum' || choice === 'own_replacement'
  const finished = choice === 'own_replacement'
    ? body
    : choice === 'standard_with_addendum' && body.trim()
      ? `${template?.body ?? ''}\n\nTillägg från ${props.companyName}\n${body}`
      : template?.body ?? ''
  const comparison = moduleKey && choice ? compareLegalTexts(template?.body ?? '', finished) : []
  const unknown = withText ? unknownLegalFields(`${title}\n${body}`, props.knownFields) : []
  const missingStandard = Boolean(moduleKey) && choice !== '' && choice !== 'own_replacement' && !template
  const affected = props.offers.filter((offer) => moduleKey && offer.required_modules.includes(moduleKey)
    && (scope === 'all' || (offer.contract_product_id !== null && productIds.includes(offer.contract_product_id)))
    && (!customerType || offer.customer_type === customerType))

  return (
    <form action={submit} className="mt-4 space-y-5" aria-busy={pending}>
      <label className="grid gap-2 text-sm font-medium text-slate-700">Avtalsdel
        <select name="module_key" required value={moduleKey} onChange={(event) => {
          setModuleKey(event.target.value)
          if (choice === 'own_replacement' && isWithdrawalTextModule(event.target.value)) setChoice('')
        }} className={FIELD}>
          <option value="" disabled>Välj avtalsdel</option>
          {props.modules.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Vilken text ska gälla?</legend>
        {props.choices.map((item) => (
          <label key={item.value} className="flex items-center gap-2 text-sm text-slate-800">
            <input type="radio" name="choice" value={item.value} required checked={choice === item.value}
              disabled={standardRequired && item.value === 'own_replacement'} onChange={() => setChoice(item.value)} />
            {item.label}
          </label>
        ))}
        {standardRequired ? <p className="text-sm text-slate-700">{WITHDRAWAL_STANDARD_REQUIRED}</p> : null}
        {missingStandard ? <p role="alert" className="text-sm font-semibold text-red-800">Avtalsdelen saknar publicerad standardtext. Publicera den först{standardRequired ? '.' : ' eller välj en egen hel text.'}</p> : null}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Var ska den gälla?</legend>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="scope" value="all" required checked={scope === 'all'} onChange={() => setScope('all')} /> Alla bolagets produkter</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="scope" value="selected" checked={scope === 'selected'} onChange={() => setScope('selected')} /> Bara valda produkter</label>
        {scope === 'selected' ? (
          <div className="grid gap-1 pl-6">
            {props.products.length === 0 ? <p className="text-sm text-slate-600">Bolaget har inga produkter.</p> : null}
            {props.products.map((product) => (
              <label key={product.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="product_ids" value={product.id} checked={productIds.includes(product.id)}
                  onChange={(event) => setProductIds((ids) => event.target.checked ? [...ids, product.id] : ids.filter((id) => id !== product.id))} />
                {product.name}
              </label>
            ))}
          </div>
        ) : null}
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-slate-700">Kundslag
          <select name="customer_type" value={customerType} onChange={(event) => setCustomerType(event.target.value)} className={FIELD}>
            <option value="">Alla kunder</option>
            <option value="private">Bara erbjudanden för privatpersoner</option>
            <option value="business">Bara erbjudanden för företag</option>
          </select>
        </label>
        <label className="grid gap-2 text-sm font-medium text-slate-700">Gäller från (tomt = nu)
          <input name="valid_from" type="date" className={FIELD} />
        </label>
      </div>

      {withText ? (
        <div className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium text-slate-700">Versionsnamn
              <input name="version" required maxLength={80} className={FIELD} />
            </label>
            <label className="grid gap-2 text-sm font-medium text-slate-700">Bolagets original
              <select name="original_id" defaultValue="" className={FIELD}>
                <option value="">Inget original finns</option>
                {props.originals.filter((item) => item.module_key === moduleKey).map((item) => (
                  <option key={item.id} value={item.id}>{item.file_name} · mottaget {item.received_on}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="grid gap-2 text-sm font-medium text-slate-700">Rubrik
            <input name="title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} className={FIELD} />
          </label>
          <label className="grid gap-2 text-sm font-medium text-slate-700">{choice === 'own_replacement' ? 'Hela texten' : 'Tillägget'}
            <textarea name="body" required rows={12} value={body} onChange={(event) => setBody(event.target.value)} className={FIELD} />
          </label>
          {unknown.length > 0 ? <p role="alert" className="text-sm font-semibold text-red-800">Fälten {unknown.join(', ')} kan inte fyllas i. Ta bort dem.</p> : null}
        </div>
      ) : null}
      <input type="hidden" name="base_template_version_id" value={template?.id ?? ''} />

      {comparison.length > 0 ? (
        <section aria-label="Jämförelse med standardtexten" className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-sm font-black text-slate-950">Färdig text jämförd med standardtexten{template ? `, version ${template.version}` : ''}</h3>
          <div className="mt-3 max-h-96 space-y-1 overflow-y-auto text-sm leading-6">
            {comparison.map((line, index) => line.kind === 'same'
              ? <p key={index}>{line.text}</p>
              : line.kind === 'removed'
                ? <p key={index} className="bg-red-50 text-red-900"><span className="font-black">Tas bort: </span><del>{line.text}</del></p>
                : <p key={index} className="bg-emerald-50 text-emerald-900"><span className="font-black">Läggs till: </span><ins className="no-underline">{line.text}</ins></p>)}
          </div>
        </section>
      ) : null}

      {moduleKey && scope ? (
        <section aria-label="Berörda erbjudanden" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <h3 className="font-black">Publicerade erbjudanden som berörs</h3>
          {affected.length === 0 ? <p className="mt-1">Inga publicerade erbjudanden berörs.</p> : (
            <>
              <p className="mt-1">De behåller sin nuvarande text tills de publiceras på nytt.</p>
              <ul className="mt-2 list-disc pl-5">{affected.map((offer) => <li key={offer.offer_id}>{offer.name}</li>)}</ul>
            </>
          )}
        </section>
      ) : null}

      <label className="flex items-start gap-2 text-sm text-slate-800">
        <input type="checkbox" name="confirmed" required className="mt-1" />
        Jag har läst den färdiga texten och listan över erbjudanden.
      </label>
      <button disabled={pending || missingStandard || unknown.length > 0} className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-black text-white disabled:opacity-50">
        {withText ? 'Publicera texten och använd den' : 'Använd texten'}
      </button>
      <Result state={state} />
    </form>
  )
}
