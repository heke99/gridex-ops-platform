'use client'

import { useActionState } from 'react'

type Result = { ok: boolean; message: string } | null

/** Says which customer an assigned mail attachment concerns. Until then only a few people may open it. */
export default function MailAttachmentCustomerForm({ decisionId, action }: { decisionId: string; action: (previous: Result, form: FormData) => Promise<Result> }) {
  const [result, submit, pending] = useActionState(action, null)
  return <form action={submit} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
    <input type="hidden" name="decision_id" value={decisionId} />
    <label>Kundnummer som bilagan gäller<input name="customer_number" required maxLength={100} autoComplete="off" className="mt-1 block rounded border border-slate-300 px-2 py-1" /></label>
    <button type="submit" disabled={pending} className="rounded border border-slate-300 px-3 py-1 font-semibold">Koppla kund</button>
    {result && <p role="status" className={result.ok ? 'text-emerald-800' : 'text-amber-900'}>{result.message}</p>}
  </form>
}
