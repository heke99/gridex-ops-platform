'use client'

import { useActionState, useId } from 'react'
import type { InvoiceFileOutcome } from '@/lib/billing/invoiceFileOutcome'
import { invoiceFileOutcomeAction, type InvoiceFileOutcomeState } from './outcome-actions'

const idle: InvoiceFileOutcomeState = { status: 'idle', message: '' }
const invoices = (n: number) => `${n} ${n === 1 ? 'faktura' : 'fakturor'}`

/** What happened to the file, or the two answers staff can give about it. */
export default function InvoiceFileOutcomePanel({ fileId, provider, outcome, canDecide, createdOn, today }: {
  fileId: string; provider: string; outcome: InvoiceFileOutcome | null; canDecide: boolean; createdOn: string; today: string
}) {
  const id = useId()
  const [sent, confirm, confirming] = useActionState(invoiceFileOutcomeAction, idle)
  const [refused, reject, rejecting] = useActionState(invoiceFileOutcomeAction, idle)
  const receiver = provider === 'nordfin' ? 'Nordfin' : 'fakturaleverantören'
  const done = [sent, refused].find(state => state.status === 'success')
  if (outcome?.outcome === 'delivered') return <div className="mt-3"><p className="font-semibold">Skickad till {receiver} {outcome.occurredOn}. {invoices(outcome.issued)} utfärdades.</p>{done ? <p role="status">{done.message}</p> : null}</div>
  if (outcome?.outcome === 'rejected') return <div className="mt-3"><p className="font-semibold">Avvisad av {receiver} {outcome.occurredOn}. Inga fakturor utfärdades; {invoices(outcome.released)} kan läggas i en ny fil.</p><p>Skäl: {outcome.reason}</p></div>
  if (done) return <p role="status" className="mt-3 font-semibold">{done.message}</p>
  if (!canDecide) return <p className="mt-3">Fakturorna är inte utfärdade ännu. En behörig handläggare bekräftar när filen är skickad till {receiver}.</p>
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
      <form action={confirm} className="space-y-2">
        <p>Fakturorna är inte utfärdade ännu. Ladda ner filen, skicka den till {receiver} och bekräfta sedan här när den är mottagen. Då utfärdas alla fakturor i filen och kan visas för kunden, krediteras och följas upp. Det går inte att ångra.</p>
        <input type="hidden" name="file_id" value={fileId} />
        <input type="hidden" name="decision" value="delivered" />
        <label htmlFor={`${id}-day`} className="block font-semibold">Dag då filen skickades</label>
        <input id={`${id}-day`} type="date" name="delivered_on" required min={createdOn} max={today} defaultValue={today} className="block rounded-lg border border-slate-300 px-3 py-2" />
        {sent.status === 'error' ? <p role="alert" className="text-amber-900">{sent.message}</p> : null}
        <button disabled={confirming || rejecting} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">{confirming ? 'Sparar …' : `Filen är skickad till ${receiver}`}</button>
      </form>
      <details>
        <summary className="cursor-pointer font-semibold">{provider === 'nordfin' ? 'Nordfin' : 'Fakturaleverantören'} avvisade filen</summary>
        <form action={reject} className="mt-2 space-y-2">
          <p>Använd bara om {receiver} inte tog emot någon av fakturorna. De förblir outfärdade och kan läggas i en ny fil. Den här filen kan inte hämtas igen.</p>
          <input type="hidden" name="file_id" value={fileId} />
          <input type="hidden" name="decision" value="rejected" />
          <label htmlFor={`${id}-reason`} className="block font-semibold">Varför avvisades filen?</label>
          <textarea id={`${id}-reason`} name="reason" required minLength={5} maxLength={500} rows={2} className="block w-full rounded-lg border border-slate-300 px-3 py-2" />
          {refused.status === 'error' ? <p role="alert" className="text-amber-900">{refused.message}</p> : null}
          <button disabled={confirming || rejecting} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-60">{rejecting ? 'Sparar …' : 'Markera filen som avvisad'}</button>
        </form>
      </details>
    </div>
  )
}
