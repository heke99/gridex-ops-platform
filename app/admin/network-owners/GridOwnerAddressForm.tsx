'use client'

import { useActionState } from 'react'
import type { GridOwnerAddressValues, GridOwnerAddressView } from '@/lib/actor-registry/gridOwnerAddresses'
import { gridOwnerAddressAction } from './address-actions'

type Change = GridOwnerAddressView['changes'][number]
const purposes: Record<string, string> = {
  facility_information_request: 'Frågor om anläggningar', power_of_attorney: 'Fullmakter', supplier_switch_manual: 'Frågor om leverantörsbyten',
  ai_list: 'Listor över anläggningar', escalation: 'Brådskande ärenden',
}
const names: Record<keyof GridOwnerAddressValues, string> = {
  email: 'Kontaktmejl', contactName: 'Kontaktperson', phone: 'Telefon', addressLine1: 'Postadress', addressLine2: 'Postadress, rad 2',
  postalCode: 'Postnummer', city: 'Ort', receivingAddress: 'Mottagningsadress för elhandelns meddelanden',
}
const plain = ['contactName', 'phone', 'addressLine1', 'addressLine2', 'postalCode', 'city'] as const
const states: Record<Change['state'], string> = {
  planned: 'Planerad', applied: 'Gäller', undone: 'Ångrad', replaced: 'Ersatt av en nyare uppgift', failed: 'Kunde inte sparas. Ångra och fyll i på nytt.',
}
const input = 'mt-1 block w-full rounded-md border px-3 py-2'
const when = (at: string) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short' })

function status(row: Change) {
  if (row.kind !== 'receiving' || row.state !== 'planned') return states[row.state]
  if (row.certificate === 'missing') return 'Planerad. Certifikat saknas för den nya adressen. Kontakta nätägaren.'
  if (row.certificate === 'unusable') return 'Planerad. Certifikatet för den nya adressen går inte att använda. Kontakta nätägaren.'
  return row.certificate ? 'Planerad. Certifikat finns. Väntar på att elregistret får samma adress.' : 'Planerad. Certifikatet kontrolleras.'
}

function Row({ row, undo, pending }: { row: Change; undo?: (data: FormData) => void; pending: boolean }) {
  return <li className="space-y-1 py-3">
    <p><strong>{row.name}</strong> · från {row.validFrom} · {status(row)}</p>
    <ul>{(Object.keys(row.newValues) as (keyof GridOwnerAddressValues)[]).map(key => <li key={key}>
      {names[key]}{key === 'email' && row.purpose ? ` (${purposes[row.purpose]})` : ''}: {row.oldValues[key] ?? 'saknades'} → {row.newValues[key]}</li>)}</ul>
    <p>Skrevs av {row.by} {when(row.at)}{row.endedAt && row.state !== 'planned' ? `. ${states[row.state]} ${when(row.endedAt)}` : ''}</p>
    {undo && row.undoable && <form action={undo}>
      <input type="hidden" name="action" value="undo"/><input type="hidden" name="owner" value={row.gridOwnerId}/><input type="hidden" name="change" value={row.id}/>
      <button type="submit" disabled={pending} className="rounded-md border px-3 py-1.5">Ångra ändringen</button>
    </form>}
  </li>
}

export default function GridOwnerAddressForm({ initial, today }: { initial: GridOwnerAddressView; today: string }) {
  const [state, run, pending] = useActionState(gridOwnerAddressAction, { ownerId: null, view: initial, ok: true, message: null })
  const view = state.view ?? initial, current = state.ownerId ? view.current : null
  const open = view.changes.filter(row => row.state === 'planned' || row.state === 'failed')
  const past = state.ownerId ? view.changes.filter(row => row.gridOwnerId === state.ownerId && !open.includes(row)) : []
  return <div className="space-y-5" aria-busy={pending}>
    <form action={run} className="flex flex-wrap items-end gap-3">
      <label className="grow">Nätägare
        <select name="owner" required defaultValue={state.ownerId ?? ''} key={state.ownerId} className={input}>
          <option value="" disabled>Välj nätägare</option>
          {view.owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}{owner.edielId ? ` (${owner.edielId})` : ''}</option>)}
        </select>
      </label>
      <button name="action" value="show" type="submit" disabled={pending} className="rounded-md border px-4 py-2">Visa uppgifter</button>
    </form>
    {state.message && <p role={state.ok ? 'status' : 'alert'}>{state.message}</p>}
    {current && <form action={run} key={`${state.ownerId}:${view.changes.length}`} className="space-y-4">
      <input type="hidden" name="owner" value={state.ownerId!}/>
      <p>Fyll bara i det som ska ändras.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p>Kontaktmejl nu:{!current.emails.length && ' saknas'}</p>
          <ul>{current.emails.map(row => <li key={row.email}>{row.email} · {row.purposes.map(key => purposes[key] ?? key).join(', ')}</li>)}</ul>
          <label>Nytt kontaktmejl<input name="email" type="email" maxLength={200} className={input}/></label>
          <label>Används för<select name="purpose" defaultValue="" className={input}>
            <option value="">Alla ärenden</option>{Object.entries(purposes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          {view.ownAddressCompanies > 0 && <p>{view.ownAddressCompanies === 1 ? 'Ett bolag har' : `${view.ownAddressCompanies} bolag har`} en egen avtalad kontaktadress. Den ändras inte här.</p>}
        </div>
        <div>
          <p>{names.receivingAddress} nu: {current.receivingAddress ?? 'saknas'}</p>
          <label>Ny mottagningsadress<input name="receivingAddress" type="email" maxLength={200} className={input}/></label>
          <p>Den nya adressen används när den också finns i elregistret och certifikatet är godkänt. Till dess används den nuvarande. Du får ett larm i god tid om något saknas.</p>
        </div>
        {plain.map(key => <label key={key}>{names[key]} nu: {current[key] ?? 'saknas'}
          <input name={key} type={key === 'phone' ? 'tel' : 'text'} maxLength={200} aria-label={`Ny uppgift: ${names[key]}`} className={input}/></label>)}
      </div>
      <label className="block max-w-xs">Gäller från<input name="validFrom" type="date" required min={today} defaultValue={today} className={input}/></label>
      <button name="action" value="save" type="submit" disabled={pending} className="rounded-md border px-4 py-2 font-semibold">{pending ? 'Sparar …' : 'Spara ändringen'}</button>
    </form>}
    <div><h3 className="font-semibold">Planerade ändringar</h3>
      {open.length ? <ul className="divide-y">{open.map(row => <Row key={row.id} row={row} undo={run} pending={pending}/>)}</ul> : <p>Inga planerade ändringar.</p>}</div>
    {state.ownerId && <div><h3 className="font-semibold">Historik</h3>
      {past.length ? <ul className="divide-y">{past.map(row => <Row key={row.id} row={row} pending={pending}/>)}</ul> : <p>Ingen tidigare ändring.</p>}</div>}
  </div>
}
