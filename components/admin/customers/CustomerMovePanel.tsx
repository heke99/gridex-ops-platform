'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { registerCustomerMove } from '@/app/admin/customers/[id]/customerMoveAction'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'

type Props = {
  customerId: string
  companyId: string
  actor: string
  active: boolean
  canMoveIn: boolean
  canMoveOut: boolean
  canCreateCase: boolean
}

const input = 'block min-h-11 w-full min-w-0 rounded-xl border border-slate-400 bg-white px-3 text-slate-950'

function MoveForm({ mode, customerId, companyId, actor, cancel, active }: Pick<Props, 'customerId' | 'companyId' | 'actor' | 'active'> & {
  mode: 'in' | 'out'
  cancel: () => void
}) {
  const [state, action, pending] = useActionState(registerCustomerMove, IDLE_CUSTOMER_ACTION_STATE)
  if (state.status === 'success') return <p role="status">{state.message}</p>
  if (!active) return <p>Kunden är inte aktiv eller har redan avslutats. Kontrollera tidigare flyttar i kundens historik.</p>
  if (state.code === 'verify') return <p role="alert">{state.message}</p>
  return <form action={action} className="grid min-w-0 gap-3">
    <input type="hidden" name="mode" value={mode} />
    <input type="hidden" name="customer_id" value={customerId} />
    <input type="hidden" name="company_id" value={companyId} />
    <input type="hidden" name="actor" value={actor} />
    <label>{mode === 'in' ? 'Inflyttningsdatum' : 'Utflyttningsdatum'}
      <input className={input} name="date" type="date" required />
    </label>
    {mode === 'in' ? <>
      <p>Ange den nya anläggningens adress. Kontrollera först att den inte redan finns på kunden. Den tidigare leveransen ändras inte.</p>
      <label>Gatuadress<input className={input} name="street" required /></label>
      <label>Postnummer<input className={input} name="postal_code" inputMode="numeric" required /></label>
      <label>Ort<input className={input} name="city" required /></label>
    </> : <>
      <p>Det här avslutar hela kundrelationen direkt och sparar historiken. Om bara en anläggning berörs eller flytten ligger framåt i tiden ska du i stället registrera ett ärende.</p>
      <label>Skriv AVSLUTA för alla leveranser<input className={input} name="confirm_close" required autoComplete="off" /></label>
    </>}
    {state.status === 'error' ? <p role="alert" className="text-red-800">
      {state.message} {state.link ? <Link className="underline" href={state.link.href}>{state.link.label}</Link> : null}
    </p> : null}
    <div className="flex flex-wrap gap-3">
      <button disabled={pending} className="min-h-11 rounded-xl bg-slate-950 px-4 text-white">
        {pending ? 'Sparar…' : mode === 'in' ? 'Registrera inflytt' : 'Registrera utflytt'}
      </button>
      <button type="button" disabled={pending} onClick={cancel} className="min-h-11 underline">Avbryt flytten</button>
    </div>
  </form>
}

export default function CustomerMovePanel(props: Props) {
  const [mode, setMode] = useState<'in' | 'out' | 'cancelled' | null>(null)
  const { customerId, active, canMoveIn, canMoveOut, canCreateCase } = props
  const allowed = mode === 'in' ? canMoveIn : canMoveOut
  return <section aria-label="Kundflytt" className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
    <h2 className="text-lg font-semibold">Kundflytt</h2>
    {(mode === 'in' || mode === 'out') && allowed
      ? <MoveForm key={mode} {...props} mode={mode} cancel={() => setMode('cancelled')} />
      : !active ? <p>Kunden är inte aktiv eller har redan avslutats. Kontrollera tidigare flyttar i kundens historik.</p>
        : <>
          {mode === 'cancelled' ? <p role="status">Utkastet är stängt. Inga nya uppgifter har skickats när du avbröt.</p> : null}
          <div className="flex flex-wrap gap-3">
            {canMoveIn ? <button className="min-h-11 underline" onClick={() => setMode('in')}>Ny inflytt</button> : null}
            {canMoveOut ? <button className="min-h-11 underline" onClick={() => setMode('out')}>Ny utflytt</button>
              : <p>En handläggare med behörighet att registrera utflytt behöver göra avslutet.</p>}
          </div>
        </>}
    <p><strong>Dödsbo.</strong> Kontrollera vem som företräder dödsboet och vem som ska stå för leveransen. Skapa ett ärende innan du ändrar avtalet. Registrera ingen vanlig utflytt enbart på grund av dödsfallet.</p>
    <p><strong>Ångrad flytt.</strong> Avbryt ett osparat utkast här. Om flytten redan registrerats behöver en handläggare kontrollera avtal och nätägarens besked i ett ärende. Ett ärende återställer inte leveransen automatiskt.</p>
    {canCreateCase ? <Link className="inline-block py-3 underline" href={`/admin/customer-cases?customer=${encodeURIComponent(customerId)}#new-case`}>Registrera flyttärende</Link>
      : <p>Be kundtjänst med ärendebehörighet att registrera ärendet.</p>}
  </section>
}
