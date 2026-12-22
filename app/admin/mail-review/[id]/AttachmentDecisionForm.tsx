'use client'

import { useActionState } from 'react'
import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'
import { decideMailAttachmentAction } from './actions'

const field = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm font-normal'

export default function AttachmentDecisionForm({ messageId, mimePart, sha256, filename, currentDecisionId, currentCompany, companies }: {
  messageId: string; mimePart: number; sha256: string; filename: string; currentDecisionId: string | null
  /** The company id, 'central' when kept in platform custody, or '' before the first decision. */
  currentCompany: string
  companies: { id: string; name: string }[]
}) {
  const [result, submit] = useActionState(decideMailAttachmentAction, null)
  return <form action={submit} aria-label={`Beslut för ${filename}`} className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-4 md:grid-cols-[1fr_2fr_auto] md:items-end">
    <input type="hidden" name="message_id" value={messageId} /><input type="hidden" name="mime_part" value={mimePart} />
    <input type="hidden" name="sha256" value={sha256} /><input type="hidden" name="expected_decision_id" value={currentDecisionId ?? ''} />
    <label className="text-sm font-semibold text-slate-700">Bolag för den här bilagan
      <select name="company" required defaultValue={currentCompany} className={field}>
        <option value="" disabled>Välj</option>
        <option value="central">Håll centralt, inget bolag</option>
        {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select>
    </label>
    <label className="text-sm font-semibold text-slate-700">Vad beslutet bygger på
      <input name="reason" required minLength={3} maxLength={500} placeholder="Till exempel: organisationsnumret i fullmakten" className={field} />
    </label>
    <SubmitButton idleLabel={currentDecisionId ? 'Ändra beslut' : 'Spara beslut'} pendingLabel="Sparar…" tone="secondary" />
    {result && <p role="status" className={`text-sm md:col-span-3 ${result.ok ? 'text-emerald-800' : 'text-amber-900'}`}>{result.message}</p>}
  </form>
}
