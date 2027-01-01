import { approveFirstMailAction } from '@/app/admin/platform/go-live/first-mail-actions'
import Link from 'next/link'
import PendingButton from '@/components/admin/PendingButton'
import type { FirstMailState, FirstMailView } from '@/lib/email/firstMailApproval'
import { formatAdminDateTime } from '@/lib/ui/format'

const states: Record<FirstMailState, string> = {
  sent: 'Skickat.', queued: 'Ligger i kö och skickas automatiskt.', stopped: 'Inte skickat. Mejlet är stoppat.',
  cancelled: 'Avbrutet av support. Skapa mejlet på nytt om det behövs.',
  failed: 'Inte skickat trots flera försök. Skapa mejlet på nytt.',
  unclear: 'Leveransen är oklar. Mejlet kan ha skickats. Fråga mottagaren om det har kommit fram, och kontakta support om det inte har det.',
}

/** Bolagets första mejl av varje slag. Bara den utsedda ägaren får se innehållet och godkänna. */
export function FirstMailConsent({ companyId, view, mailStopHref }: { companyId: string; view: FirstMailView | null; mailStopHref?: string }) {
  // Spärren prövas före ägarens godkännande. Därför kan kön fortfarande vara tom.
  const empty = view && !view.waiting && !view.decisions.length
  if (empty && (!view.isOwner || view.globallyFrozen === false)) return null
  const manual = view?.items.length ? view.items.every(item => item.channel === 'manual_email') : false
  return <section id="forsta-mejlet" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-lg font-semibold text-slate-950">{empty ? 'Första mejlet' : manual ? 'Godkänn första mejlet till nätägaren' : 'Godkänn första mejlet till kund'}</h2>
    {!view ? <p role="alert">Det gick inte att läsa vilka mejl som väntar. Läs in sidan igen.</p> : <>
      {view.globallyFrozen === true ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-950">
        Utskick av mejl är stoppade för hela plattformen. Det gäller både kunder och nätägare, även om mejlet redan är godkänt.
        {mailStopHref ? <><Link prefetch={false} href={mailStopHref} className="font-semibold underline">Öppna för mejl</Link> i plattformsvyn.</> : 'Kontakta en superadmin för att öppna utskicken.'} Bolagets utsedda godkännare måste fortfarande godkänna det första mejlet av varje slag.
      </p> : view.globallyFrozen === false ? null : <p role="alert">Det gick inte att kontrollera om utskick av mejl är stoppade. Läs in sidan igen.</p>}
      {view.waiting && !view.isOwner ? <p>{view.waiting === 1 ? 'Ett mejl har' : `${view.waiting} mejl har`} inte skickats, eftersom bolagets första mejl av varje slag måste godkännas.{' '}
        {view.ownerName ? `${view.ownerName} kan godkänna.` : 'Bolaget har ingen utsedd ägare som kan godkänna. Kontakta support.'}</p> : null}
      {view.items.map(item => <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 p-4">
        <h3 className="font-semibold text-slate-950">{item.kind}</h3>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div><dt className="text-slate-500">Till</dt><dd className="break-words font-medium">{item.recipientName}{item.recipientAddress ? `, ${item.recipientAddress}` : ''}</dd></div>
          {item.sender ? <div><dt className="text-slate-500">Från</dt><dd className="break-words font-medium">{item.sender}</dd></div> : null}
          {item.subject ? <div><dt className="text-slate-500">Ämne</dt><dd className="break-words font-medium">{item.subject}</dd></div> : null}
          {item.attachments.length ? <div><dt className="text-slate-500">Bilagor</dt><dd className="break-words font-medium">{item.attachments.join(', ')}</dd></div> : null}
        </dl>
        {item.approval && item.refused ? <p role="alert" className="text-amber-900">{item.refused}</p> : null}
        {item.content ? <details open><summary className="cursor-pointer font-semibold">Så här lyder mejlet</summary>
          <p className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3">{item.content}</p></details> : null}
        {item.approval ? <form action={approveFirstMailAction.bind(null, companyId, item.channel, item.id, item.approval.binding, item.approval.basis)} className="space-y-3">
          <label className="block"><input type="checkbox" required name="first_mail" value="approve" /> Jag har läst mejlet och godkänner att det skickas.</label>
          <PendingButton className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" pendingLabel="Godkänner">
            {item.channel === 'manual_email' ? 'Godkänn första mejlet till nätägaren' : 'Godkänn första mejlet till kund'}</PendingButton>
        </form> : <p role="alert" className="text-amber-900">{item.obstacle}</p>}
      </article>)}
      {view.isOwner && view.waiting > view.items.length ? <p>{view.waiting - view.items.length} mejl till väntar. De visas när de här är klara.</p> : null}
      {view.decisions.length ? <ul className="space-y-1" aria-label="Godkända första mejl">
        {view.decisions.map(decision => <li key={decision.id}>{decision.kind}: godkänt av {decision.actorName} {formatAdminDateTime(decision.approvedAt)}. {decision.state === 'queued' && view.globallyFrozen !== false ? 'Ligger i kö.' : states[decision.state]}</li>)}
      </ul> : null}
    </>}
  </section>
}
