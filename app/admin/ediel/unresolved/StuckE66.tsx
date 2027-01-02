import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import type { listStuckE66 } from '@/lib/ediel/operations/stuckE66'
import { formatAdminDateTime } from '@/lib/ui/format'
import { decideStuckE66Action } from './actions'

export default function StuckE66({ items, companyId, notice, oldReplies = 0 }: {
  items: Awaited<ReturnType<typeof listStuckE66>> | null; companyId: string; notice: { text: string; ok: boolean } | null
  /** Null: the count could not be read. */
  oldReplies?: number | null
}) {
  if (items?.length === 0 && !notice && oldReplies === 0) return null
  return <section id="stannade" aria-labelledby="stannade-rubrik" className="space-y-3 rounded-2xl border bg-white p-4">
    <h2 id="stannade-rubrik" className="font-bold">Stannade mätvärdesfiler i valt bolag</h2>
    {notice ? <p role={notice.ok ? 'status' : 'alert'} className="font-semibold">{notice.text}</p> : null}
    {items === null ? <p role="alert">{adminProblem('GX-EDIEL-D117', 'Stannade mätvärdesfiler kunde inte läsas.')}</p> : null}
    {oldReplies === null ? <p role="alert">Äldre svar på mätvärdesfiler kunde inte räknas.</p> : null}
    {oldReplies ? <p>{oldReplies} svar på äldre mätvärdesfiler är inte skickade. De skickas inte automatiskt.</p> : null}
    {items?.map(item => <article key={item.sourceId + (item.transactionId ?? '')} className="space-y-2 border-t pt-3">
      <h3 className="font-medium">Mätpunkt {item.externalPoint ?? 'saknas'}{item.environment === 'production' ? '' : ' · Test'}</h3>
      <p>{item.label}</p>
      {item.since ? <p className="text-sm">{item.waiting ? 'Väntar' : 'Stannade'} sedan {formatAdminDateTime(item.since)}</p> : null}
      {item.answered ? <p>{item.replyRequested ? 'Nätägaren får eller har fått ett positivt svar.' : 'Filen är mottagen. Nätägaren begärde inget kvitto och får därför inget svar.'} Något annat svar kan inte skickas. Blir det fel måste nätägaren kontaktas på annat sätt.</p>
        : item.replyDueAt ? <p className="font-semibold">Svaret ska skickas senast {formatAdminDateTime(item.replyDueAt)}.</p> : null}
      <Link href={'/admin/ediel/messages/' + item.sourceId} className="underline">Öppna meddelandet</Link>
      {item.canRetry ? <Decision item={item} companyId={companyId} decision="retry" button="Pröva om filen"
        text="Filen prövas från originalet mot dagens uppgifter. Varje timme får kunden i sin leveransperiod. Sparade värden ändras inte." /> : null}
      {item.rejectCode && item.rejectText ? <Decision item={item} companyId={companyId} decision="reject" code={item.rejectCode} button="Värdet kan inte lagras"
        text={`Nätägaren får felsvar för mätvärden med koden ${item.rejectText}. Inga värden från serien lagras. Beslutet kan inte ångras.`} /> : null}
      {item.canClose && !item.rejectCode ? <Decision item={item} companyId={companyId} decision="close" button="Avsluta med skäl"
        text={(item.cause === 'e66_request_not_updated' || item.cause === 'e66_older_value_applies' ? 'Mätvärdena och svaren står kvar.' : item.answered ? item.replyRequested ? 'Inga fler mätvärden läses in. Svaret till nätägaren ändras inte.' : 'Inga fler mätvärden läses in. Nätägaren får inget svar.'
          : 'Inga fler mätvärden läses in och nätägaren får inget svar.')
          + (item.cause === 'e66_request_not_updated' || item.cause === 'e66_older_value_applies' ? '' : ' Finns äldre värden för perioden gäller de tills nätägaren har skickat igen.')
          + ' En begäran som filen svarar på är fortfarande öppen. Beslutet kan inte ångras.'} /> : null}
    </article>)}
  </section>
}

function Decision({ item, companyId, decision, button, text, code }: {
  item: { sourceId: string; transactionId: string | null }; companyId: string; decision: 'retry' | 'close' | 'reject'; button: string; text: string; code?: string
}) {
  return <details>
    <summary className="cursor-pointer">{button}</summary>
    <form action={decideStuckE66Action} className="mt-2 space-y-2">
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="sourceId" value={item.sourceId} />
      <input type="hidden" name="transactionId" value={item.transactionId ?? ''} />
      <input type="hidden" name="decision" value={decision} />
      {code ? <input type="hidden" name="code" value={code} /> : null}
      <p>{text}</p>
      {decision !== 'retry' ? <label>Skäl utan personuppgifter<textarea className="block w-full rounded border p-2" name="note" required maxLength={1000} /></label> : null}
      <button type="submit" className="rounded border px-3 py-2">{button}</button>
    </form>
  </details>
}
