'use client'

import { useActionState } from 'react'
import { registerProductionReceiptAction } from './productionReceiptAction'

export default function ProductionReceiptButton({ taskId }: { taskId: string }) {
  const [state, action, pending] = useActionState(registerProductionReceiptAction, null)
  return (
    <form action={action}>
      <input type="hidden" name="task_id" value={taskId} />
      <button disabled={pending} className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
        {pending ? 'Registrerar' : 'Registrera mottagningen'}
      </button>
      <p role="status" className="mt-1 max-w-sm text-xs text-slate-700">
        {state ? state.registered ? state.reasons.length ? `Anläggningarna som svaret godtar är mottagna. ${state.reasons.join(' ')}` : 'Alla anläggningar i meddelandet är mottagna.' : `Mottagningen är inte klar. ${state.reasons.join(' ')}` : ''}
      </p>
    </form>
  )
}
