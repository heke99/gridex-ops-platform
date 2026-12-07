'use client'

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'
import { applySmimePayloadReattributionAction } from '@/app/admin/inbound-mail/smimeReattributionActions'
import {
  SMIME_REATTRIBUTION_BATCH,
  smimeRowCount,
  type SmimeReattributionActionState,
} from '@/lib/inbound-mail/smimePayloadReattribution'

const initialState: SmimeReattributionActionState = { status: 'idle' }

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={disabled || pending}
      className="rounded-2xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50">
      {pending ? 'Verkställer…' : `Verkställ nästa omgång (högst ${smimeRowCount(SMIME_REATTRIBUTION_BATCH)})`}
    </button>
  )
}

export default function SmimeReattributionApplyForm({ nothingToChange }: { nothingToChange: boolean }) {
  const [state, action] = useActionState(applySmimePayloadReattributionAction, initialState)
  return (
    <form action={action} className="space-y-2">
      <SubmitButton disabled={nothingToChange} />
      {state.status === 'applied' && (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
          {smimeRowCount(state.changed)} ändrades. {smimeRowCount(state.remaining)} återstår.
        </p>
      )}
      {state.status === 'error' && (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900" role="alert">{state.message}</p>
      )}
    </form>
  )
}
