'use client'

import { useActionState } from 'react'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import { reopenPortalAccessAction } from '@/app/admin/customers/[id]/portal-access-actions'

export default function ReopenPortalAccessForm({ companyId, customerId, closureId }: { companyId: string; customerId: string; closureId: string }) {
  const [state, action, pending] = useActionState(reopenPortalAccessAction, IDLE_CUSTOMER_ACTION_STATE)
  return (
    <form action={action} className="mt-1 flex flex-wrap items-end gap-2">
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="closure_id" value={closureId} />
      <label className="grid gap-1 text-xs font-semibold">
        Varför öppnas den igen?
        <input name="reason" required minLength={3} maxLength={500} className="rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm font-normal" />
      </label>
      <button disabled={pending} className="rounded-xl bg-amber-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
        {pending ? 'Öppnar…' : 'Öppna portalen igen'}
      </button>
      {state.status !== 'idle' ? <p role={state.status === 'error' ? 'alert' : 'status'} className="basis-full">{state.message}</p> : null}
    </form>
  )
}
