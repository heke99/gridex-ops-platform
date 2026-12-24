import Link from 'next/link'
import type { listManualResponses } from '@/lib/ediel/operations/manualResponses'
import { formatAdminDateTime } from '@/lib/ui/format'
import { closeStoppedResponse } from './manualActions'

export default function ManualResponses({ items, companyId }: {
  items: Awaited<ReturnType<typeof listManualResponses>> | null; companyId: string
}) {
  if (!items) return <p role="alert">Kontrollen av stoppade svar är inte tillgänglig.</p>
  if (!items.items.length && !items.hasNext && items.page === 1) return null
  return <section id="stoppade" className="space-y-3 rounded-2xl border p-4">
    <h2 className="font-bold">Stoppade svar och meddelanden i valt bolag</h2>
    <p>Plattformsadministratören följer upp dessa uppgifter. Äldsta uppgifter visas först.</p>
    <nav aria-label="Stoppade svar" className="flex gap-4">
      {items.page > 1 ? <Link href={'?responses='+(items.page-1)+'#stoppade'}>Föregående sida</Link> : null}
      {items.hasNext ? <Link href={'?responses='+(items.page+1)+'#stoppade'}>Nästa sida</Link> : null}
    </nav>
    {items.items.map(item => <article key={item.id} className="space-y-2 border-t pt-3">
      <h3 className="font-medium">{item.label}</h3>
      <p>{item.dueAt ? 'Svar senast '+formatAdminDateTime(item.dueAt) : item.expired
        ? 'Den ursprungliga svarsfristen har gått ut.' : 'Ingen fastställd frist'}</p>
      <Link href={'/admin/ediel/messages/'+item.messageId} className="underline">Öppna meddelandet</Link>
      {item.canDecide ? <details>
        <summary className="cursor-pointer">{item.issueType==='response_stopped_by_company_status' ? 'Dokumentera att inget nytt utskick behövs' : 'Avsluta med motivering'}</summary>
        <form action={closeStoppedResponse} className="mt-2 space-y-2">
          <input type="hidden" name="type" value={item.issueType} />
          {item.issueType==='ediel_prodat_311_unanswered' ? <>
            <p>Före svarsfristen eller när en frist saknas kan du bara avsluta om svar inte kan lämnas.</p>
            <label><input type="checkbox" name="cannotReply" value="yes" /> Svar kan inte lämnas</label>
          </> : null}
          <input type="hidden" name="companyId" value={companyId} />
          <input type="hidden" name="itemId" value={item.id} />
          <input type="hidden" name="messageId" value={item.messageId} />
          <input type="hidden" name="version" value={item.version} />
          <p>Beslutet avslutar bara uppgiften. Inget skickas och utkorgen ändras inte.</p>
          <label>Motivering utan personuppgifter<textarea className="block w-full rounded border p-2" name="note" required maxLength={1000} /></label>
          <button type="submit" className="rounded border px-3 py-2">Spara beslut och avsluta uppgiften</button>
        </form>
      </details> : null}
    </article>)}
  </section>
}
