import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { formatManualMailTime, getManualMailReviewDetail } from '@/lib/inbound-mail/manualMailReviewQueue'
import { mailReplyMessage, previewMailReply, replyStatusText } from '@/lib/inbound-mail/mailReply'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { mailReplyAction } from './actions'
import MailPointSearch from './MailPointSearch'
import MailReplyForm from './MailReplyForm'

export const dynamic = 'force-dynamic'
export default async function MailReplyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ company?: string | string[] }> }) {
  const access = await requireAdminPageKeyAccess('operations.tasks')
  const [{ id }, { company }] = await Promise.all([params, searchParams])
  const db = await createSupabaseServerClient()
  if (typeof company !== 'string') notFound()
  const mail = await getManualMailReviewDetail(db, id, company)
  if (!mail) notFound()
  const draft = await previewMailReply(db, company, id, '')
  const stopped = draft.stop && draft.stop !== 'reply_text_missing' ? draft.stop : null
  return <div className="min-h-screen bg-slate-50">
    <AdminHeader title="Svara nätägaren" subtitle="Svaret skickas i samma mejltråd. Tider visas i svensk tid." userEmail={access.email} />
    <main className="space-y-6 p-6 lg:p-8">
      {mail.customer_id && <Link href={`/admin/customers/${mail.customer_id}`} className="underline">Till kunden</Link>}
      <section className="rounded-2xl border bg-white p-5"><h2 className="break-words text-xl font-bold">{mail.subject || 'Utan ämne'}</h2>
        <p className="mt-2 text-sm">Från {mail.from_email}, {formatManualMailTime(mail.received_at)}</p>
        <p className="mt-3 whitespace-pre-wrap break-words">{mail.body_text || 'Mejlet har ingen text. Öppna bilagorna i mejlgranskningen.'}</p></section>
      {draft.replies.map(reply => <section key={reply.id} className="rounded-2xl border bg-white p-5"><h2 className="font-bold">Svar från {reply.by ?? 'bolaget'}</h2>
        <p className="mt-2 text-sm">{formatManualMailTime(reply.sentAt ?? reply.at)}, till {reply.to}. {replyStatusText(reply.status)}.</p>
        <p className="mt-3 whitespace-pre-wrap break-words">{reply.text}</p></section>)}
      <section className="rounded-2xl border bg-white p-5"><h2 className="mb-3 font-bold">Svara</h2>
        {stopped ? <><p>{mailReplyMessage(stopped)}</p>{stopped === 'reply_contact_missing' && (access.isPlatformAdmin && draft.gridOwnerId
          ? <Link href={`/admin/network-owners/${draft.gridOwnerId}/contact-channels`} className="mt-3 inline-block underline">Lägg in nätägarens adress</Link>
          : <p className="mt-2">Be Gridex lägga in adressen.</p>)}</>
          : <>
            <MailPointSearch key={company + id} companyId={company} messageId={id} />
            <MailReplyForm companyId={company} messageId={id} action={mailReplyAction} />
          </>}
      </section>
    </main>
  </div>
}
