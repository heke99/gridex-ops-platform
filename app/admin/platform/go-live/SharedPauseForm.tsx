'use client'

import { useActionState } from 'react'
import { changePause } from './shared-pause-actions'

export default function SharedPauseForm({ stopped, revision }: { stopped: boolean; revision: number }) {
  const [message, action, pending] = useActionState(changePause.bind(null, !stopped, revision), '')
  return <form action={action} className="mt-4 space-y-3">
    <label className="block text-sm font-medium">Orsak till ändringen
      <input required name="reason" maxLength={500} className="mt-1 block w-full max-w-xl rounded border p-2" />
    </label>
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" required name="confirm" value="yes" className="mt-1" />
      Jag bekräftar att ändringen gäller alla bolag.
    </label>
    <button type="submit" disabled={pending} className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
      {pending ? 'Sparar…' : stopped ? 'Häv det gemensamma stoppet' : 'Stoppa utskick för alla bolag'}
    </button>
    {message && <p role="alert" className="text-sm text-red-800">{message}</p>}
  </form>
}
