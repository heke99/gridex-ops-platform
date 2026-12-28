'use client'

import { useActionState, type ReactNode } from 'react'
import { publishRecipientAction, type PublicationState } from './actions'

export default function PublicationForm({ children }: { children: ReactNode }) {
  const [state, submit, pending] = useActionState(publishRecipientAction, {} as PublicationState)
  return <form action={submit} className="space-y-3">
    <fieldset disabled={pending} className="grid min-w-0 gap-4">{children}</fieldset>
    {pending && <p role="status">Kontrollerar underlaget …</p>}
    {state.error && <p className="text-sm text-red-800" role="alert">{state.error}</p>}
    {state.notice && <p role="status">{state.notice}</p>}
  </form>
}
