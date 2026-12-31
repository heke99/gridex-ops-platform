import { readStoppedMail } from '@/lib/email/stoppedMail'
import { formatAdminDateTime } from '@/lib/ui/format'
import { StoppedMailForm } from './StoppedMailForm'

const reasons: Record<string, string> = {
  mail_delivery_unverified: 'Mejlet är inte skickat. Kontrollen före utskicket kunde inte slutföras. Skicka det igen.',
  mail_sender_not_approved: 'Mejlet kunde inte skickas: avsändaren är inte godkänd. Rätta bolagets avsändaradress eller domän och skicka sedan igen.',
  mail_provider_key_rejected: 'Mejlet kunde inte skickas: anslutningen till mejltjänsten godkändes inte. Rätta anslutningen och skicka sedan igen.',
  mail_content_rejected: 'Mejlet kunde inte skickas: mejltjänsten godtog det inte. Kontrollera mottagarens adress och bilagorna. Är något fel i mejlet, avbryt det och skapa ett nytt.',
}
const UNCLEAR = 'Leveransen är oklar. Mejlet kan ha skickats. Fråga mottagaren. Har det inte kommit fram kan du avbryta mejlet, och sedan kan ett nytt skapas.'

/** Mejl som inte kommer vidare av sig själva, med knapp för varje. Visar inga kunduppgifter. */
export async function stoppedMailPanel() {
  const view = await readStoppedMail().catch(() => null)
  if (!view) return <p role="alert">Listan över stoppade mejl kunde inte läsas. Läs in sidan igen.</p>
  if (!view.mails.length) return null
  return <section id="stoppade-mejl" className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-900">
    <h2 className="text-lg font-semibold text-slate-950">Stoppade mejl</h2>
    <ul className="divide-y divide-amber-200">
      {view.mails.map(mail => <li key={mail.channel + mail.id} className="py-3">
        <p className="font-semibold">{mail.companyName}: {mail.kind}</p>
        <p>{Object.hasOwn(reasons, mail.reason) ? reasons[mail.reason] : UNCLEAR}</p>
        {mail.since ? <p className="text-slate-600">Sedan {formatAdminDateTime(mail.since)}</p> : null}
        <StoppedMailForm companyId={mail.companyId} channel={mail.channel} id={mail.id} canRetry={mail.canRetry} canCancel={mail.canCancel} />
        {!mail.canCancel ? <p>Mejltjänsten har tagit emot mejlet. Därför kan det inte avbrytas.</p> : null}
        <details className="mt-2 text-slate-600"><summary className="cursor-pointer">Teknisk detalj</summary><p className="break-all">{mail.reason} · {mail.id}</p></details>
      </li>)}
    </ul>
    {view.total > view.mails.length ? <p>{view.total - view.mails.length} mejl till visas när de här är hanterade.</p> : null}
  </section>
}
