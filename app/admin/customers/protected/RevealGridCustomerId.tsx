'use client'

import { useActionState } from 'react'
import { revealProtectedIdentityAction } from './actions'

export default function RevealGridCustomerId({ rowId }: { rowId: string }) {
  const [state, reveal, pending] = useActionState(revealProtectedIdentityAction, { value: null, error: null })
  return (
    <form action={reveal} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="row_id" value={rowId} />
      {state.value ? <output className="font-mono">{state.value}</output>
        : <button disabled={pending} className="rounded border px-3 py-1">Visa kund-id (loggas)</button>}
      {state.error ? <span role="alert" className="text-red-700">{state.error}</span> : null}
    </form>
  )
}
