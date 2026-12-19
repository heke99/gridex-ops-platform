'use client'

import { useActionState } from 'react'
import {
  revokePoaSigningLinkAction,
  startPoaSigningLinkAction,
  type PoaSigningLinkActionState,
} from '@/app/admin/customers/[id]/poa-signing-link-actions'
import { POA_REPRESENTATIVE_ROLES } from '@/lib/customers/poaSigningLinkModel'
import PoaValidityFields from './PoaValidityFields'

const initialState: PoaSigningLinkActionState = { status: 'idle', message: '' }

function StateMessage({ state }: { state: PoaSigningLinkActionState }) {
  if (!state.message) return null
  return (
    <p role={state.status === 'error' ? 'alert' : 'status'}
      className={`rounded-2xl border px-4 py-3 text-sm ${state.status === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {state.message}
    </p>
  )
}

export function PoaSigningLinkStartForm({
  customerId,
  contracts,
  signerKind,
  customerEmail,
  today,
}: {
  customerId: string
  contracts: Array<{ id: string; label: string }>
  signerKind: 'customer' | 'authorized_representative'
  customerEmail: string | null
  /** Stockholm date the form is shown: the earliest start the staff member can pick. */
  today: string
}) {
  const [state, formAction, pending] = useActionState(startPoaSigningLinkAction, initialState)
  const representative = signerKind === 'authorized_representative'
  const input = 'rounded-2xl border border-slate-300 px-4 py-3 text-sm'
  return (
    <form action={formAction} className="grid gap-3">
      <input type="hidden" name="customer_id" value={customerId} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Avtal</span>
        <select name="contract_id" required className={input} defaultValue={contracts[0]?.id}>
          {contracts.map((contract) => <option key={contract.id} value={contract.id}>{contract.label}</option>)}
        </select>
      </label>
      {representative ? (
        <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium">Behörig företrädare (firmatecknare) som signerar för bolaget</legend>
          <input name="representative_name" required placeholder="Namn" aria-label="Företrädarens namn" className={input} />
          <select name="representative_role" required aria-label="Företrädarens roll" className={input} defaultValue="firmatecknare">
            {POA_REPRESENTATIVE_ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
          </select>
          <input name="representative_email" type="email" required placeholder="E-post" aria-label="Företrädarens e-post" className={input} />
          <input name="representative_personal_number" placeholder="Personnummer (valfritt)" aria-label="Företrädarens personnummer"
            autoComplete="off" inputMode="numeric" className={input} />
          <p className="text-xs text-slate-500 sm:col-span-2">Länken skickas direkt till företrädaren. Ingen BankID: godkännandet sker via e-postlänk och sparas med namn och roll.</p>
        </fieldset>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Mottagarens e-post</span>
          <input name="recipient_email" type="email" placeholder={customerEmail ?? 'kund@exempel.se'} aria-label="Mottagarens e-post" className={input} />
          <span className="text-xs text-slate-500">Lämna tomt för kundens registrerade e-post.</span>
        </label>
      )}
      <PoaValidityFields today={today} />
      <p className="text-xs text-slate-500">Länken till kunden gäller i 7 dagar.</p>
      <button disabled={pending}
        className="rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400">
        {pending ? 'Skickar…' : 'Skicka fullmaktslänk'}
      </button>
      <StateMessage state={state} />
    </form>
  )
}

export function PoaSigningLinkRevokeForm({ customerId, linkId }: { customerId: string; linkId: string }) {
  const [state, formAction, pending] = useActionState(revokePoaSigningLinkAction, initialState)
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="link_id" value={linkId} />
      <input name="reason" required minLength={3} placeholder="Skäl" aria-label="Skäl för återkallelse"
        className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs" />
      <button disabled={pending} className="rounded-xl border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-60">
        {pending ? 'Återkallar…' : 'Återkalla länk'}
      </button>
      <StateMessage state={state} />
    </form>
  )
}
