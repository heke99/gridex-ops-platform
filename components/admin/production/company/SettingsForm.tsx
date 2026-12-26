'use client'

import { startTransition, useActionState, type FormEvent, type ReactNode } from 'react'

export type SettingsFormState = { status: 'idle' | 'saved' | 'error'; message: string }
const IDLE: SettingsFormState = { status: 'idle', message: '' }
type Action = (previous: SettingsFormState, form: FormData) => Promise<SettingsFormState>

/** Ett formulär som behåller det man skrev när något inte gick att spara. */
export default function SettingsForm({ action, companyId, button, className = 'grid gap-4', canWrite = true, children }: { action: Action; companyId: string; button: string; className?: string; canWrite?: boolean; children: ReactNode }) {
  const [state, dispatch, pending] = useActionState(action, IDLE)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => dispatch(form))
  }
  return (
    <form action={dispatch} onSubmit={submit} className={className}>
      <input type="hidden" name="expected_company_id" value={companyId} />
      {children}
      <div className="grid gap-3">
        {state.message ? <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-2xl p-4 text-sm ${state.status === 'error' ? 'bg-red-50 text-red-900' : 'bg-emerald-50 text-emerald-900'}`}>{state.message}</p> : null}
        {canWrite ? <div><button disabled={pending} className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800 disabled:opacity-50">{pending ? 'Sparar…' : button}</button></div> : null}
      </div>
    </form>
  )
}
