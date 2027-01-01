'use client'

import { useActionState } from 'react'
import { changeMailFreeze } from './mail-freeze-actions'

export default function MailFreezeForm({ frozen, updatedAt }: { frozen: boolean; updatedAt: string }) {
  const [message, action, pending] = useActionState(changeMailFreeze.bind(null, !frozen, updatedAt), '')
  return (
    <form action={action} className="mt-4 space-y-3">
      <label className="block text-sm font-medium">Orsak
        <input required name="reason" maxLength={500} className="mt-1 block w-full max-w-xl rounded border border-slate-400 bg-white p-2" />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" required name="confirmation" value="yes" className="mt-1" />
        Jag bekräftar att ändringen gäller alla bolag.
      </label>
      <button type="submit" disabled={pending} className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
        {pending ? 'Sparar…' : frozen ? 'Öppna för mejl' : 'Stoppa mejl'}
      </button>
      {message && <p role="alert" className="text-sm text-red-800">{message}</p>}
    </form>
  )
}
