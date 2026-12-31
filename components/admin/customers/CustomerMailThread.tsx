import Link from 'next/link'
import { formatManualMailTime } from '@/lib/inbound-mail/manualMailReviewQueue'
import { replyStatusText, type CustomerMail } from '@/lib/inbound-mail/mailReply'

/** Nätägarens mejl och våra svar på kundkortet. Texten visas först när mejlet öppnas. */
export default function CustomerMailThread({ mails, companyId }: { mails: CustomerMail[] | null; companyId: string }) {
  if (mails && !mails.length) return null
  return <section className="rounded-2xl border bg-white p-5"><h2 className="font-bold">Mejl från nätägaren</h2>
    {!mails ? <p role="alert" className="mt-2">Mejlen kunde inte hämtas. Läs in sidan igen.</p> : <ul className="mt-3 divide-y">{mails.map(mail => <li key={mail.id} className="py-3">
      <p className="break-words font-semibold">{mail.subject || 'Utan ämne'}</p>
      <p className="text-sm">Kom {formatManualMailTime(mail.receivedAt)}</p>
      {mail.replies.map(reply => <p key={reply.id} className="text-sm">Vårt svar {formatManualMailTime(reply.sentAt ?? reply.at)}: {replyStatusText(reply.status)}</p>)}
      <Link href={`/admin/mail-reply/${mail.id}?company=${companyId}`} className="text-sm underline">{mail.canReply ? 'Läs och svara' : 'Läs mejlet'}</Link>
    </li>)}</ul>}
  </section>
}
