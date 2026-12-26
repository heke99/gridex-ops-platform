'use client'

import { useActionState } from 'react'
import { requeueOutboxRowAction } from './requeueAction'

/** Köar om en rad som inte har sänts. Raden är vald, så ingen skriver ett id för hand. */
export default function RequeueForm({ outboxId }: { outboxId: string }) {
  const [state, action, pending] = useActionState(requeueOutboxRowAction, null)
  return (
    <form action={action} className="mt-1 max-w-sm space-y-2 text-xs">
      <input type="hidden" name="outboxId" value={outboxId} />
      <label className="block font-semibold text-slate-800">
        Varför meddelandet köas om
        <input name="reason" required minLength={3} maxLength={500} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <button disabled={pending} className="rounded-2xl border border-slate-300 bg-white px-3 py-2 font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60">
        {pending ? 'Köar om' : 'Köa om'}
      </button>
      <p role={state && !state.ok ? 'alert' : 'status'} className="text-slate-800">{state?.message ?? ''}</p>
    </form>
  )
}
