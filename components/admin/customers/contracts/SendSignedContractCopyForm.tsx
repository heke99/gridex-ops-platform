'use client'

import { useActionState } from 'react'
import {
  sendSignedContractCopyAction,
  type SendSignedContractCopyState,
} from '@/app/admin/customers/[id]/contracts/[contractId]/send-copy-actions'

// QB23 (avtalsmallar-plan avsnitt 7): "Skicka kopia till kunden" for an
// archived signed contract. The request key comes from the server render: a
// double click submits the same key (one mail); after the action the card is
// rendered again with a new key, so a later click is a deliberate resend.

const initialState: SendSignedContractCopyState = { status: 'idle' }

export default function SendSignedContractCopyForm({
  customerId,
  contractId,
  requestKey,
}: {
  customerId: string
  contractId: string
  requestKey: string
}) {
  const [state, formAction, pending] = useActionState(sendSignedContractCopyAction, initialState)
  return (
    <form action={formAction} className="grid gap-2">
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="customer_contract_id" value={contractId} />
      <input type="hidden" name="request_key" value={requestKey} />
      <button type="submit" disabled={pending} aria-disabled={pending}
        className="w-fit rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">
        {pending ? 'Skickar kopia …' : 'Skicka kopia till kunden'}
      </button>
      {state.status !== 'idle' ? (
        <p role={state.status === 'refused' ? 'alert' : 'status'} aria-live="polite"
          className={`rounded-xl border px-3 py-2 text-xs ${state.status === 'refused'
            ? 'border-red-200 bg-red-50 text-red-800'
            : state.status === 'held' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  )
}
