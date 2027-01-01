'use client'

import { useActionState } from 'react'
import type { MailReplyState } from './actions'

export default function MailReplyForm({ companyId, messageId, action }: {
  companyId: string; messageId: string; action: (state: MailReplyState, form: FormData) => Promise<MailReplyState>
}) {
  const [state, submit, pending] = useActionState(action, { text: '' })
  const draft = state.preview
  return <form action={submit} className="space-y-4">
    <input type="hidden" name="company" value={companyId} /><input type="hidden" name="message" value={messageId} />
    {state.done && <p role="status" className="font-semibold">Svaret ligger i kön och skickas strax. Du ser här när det har gått iväg.</p>}
    {state.error && <p role="alert" className="font-semibold text-red-800">{state.error}</p>}
    {draft ? <>
      <h3 className="font-bold">Så här ser svaret ut</h3>
      <dl className="space-y-1 text-sm">
        <div><dt className="inline font-semibold">Till: </dt><dd className="inline break-words">{draft.to}</dd></div>
        <div><dt className="inline font-semibold">Från: </dt><dd className="inline break-words">{draft.fromName}, {draft.from}</dd></div>
        <div><dt className="inline font-semibold">Ämne: </dt><dd className="inline break-words">{draft.subject}</dd></div>
      </dl>
      {draft.otherSender && <p className="text-sm text-amber-900">Mejlet kom från en annan adress. Svaret går till nätägarens godkända adress.</p>}
      {draft.mailboxChanged && <p className="text-sm text-amber-900">Brevlådan som mejlet kom till används inte längre. Svaret skickas från bolagets egen brevlåda.</p>}
      {draft.shared && <p className="text-sm">Svaret skickas från den gemensamma brevlådan, med bolagets namn som avsändare.</p>}
      <p className="whitespace-pre-wrap break-words rounded-lg border bg-slate-50 p-3">{draft.text}</p>
      <input type="hidden" name="text" value={state.text} /><input type="hidden" name="basis" value={draft.basis} />
      <div className="flex gap-3"><button name="step" value="send" disabled={pending} className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white disabled:opacity-50">Skicka svaret</button>
        <button name="step" value="edit" disabled={pending} className="rounded-lg border px-4 py-2">Ändra texten</button></div>
    </> : <>
      <label className="block font-semibold">Ditt svar<textarea key={state.done ? 'new' : 'edit'} name="text" defaultValue={state.text} required maxLength={5000} rows={7} className="mt-2 block w-full rounded-lg border p-3 font-normal" /></label>
      <p className="text-sm text-slate-600">Det går inte att bifoga filer här ännu. Bolagets namn läggs till sist i svaret.</p>
      <button name="step" value="preview" disabled={pending} className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white disabled:opacity-50">Visa svaret innan det skickas</button>
    </>}
  </form>
}
