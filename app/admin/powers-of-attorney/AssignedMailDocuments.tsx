import { traceApiError } from '@/lib/http/apiError'
import MailAttachmentCustomerForm from '@/components/admin/MailAttachmentCustomerForm'
import { listCompanyMailDocuments, type CompanyMailDocument } from '@/lib/customers/mailAttachmentCustomer'
import { linkMailAttachmentCustomerAction } from './actions'

const time = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })

/** PROV.A05: documents a platform reviewer assigned to this company from a mail that concerned several companies. */
export default async function AssignedMailDocuments({ companyId, actorUserId }: { companyId: string; actorUserId: string }) {
  let documents: CompanyMailDocument[] | null = null
  try { documents = await listCompanyMailDocuments({ companyId, actorUserId }) } catch (error) { traceApiError('assigned_mail_documents', error) }
  if (documents?.length === 0) return null
  return <section aria-labelledby="assigned-mail-documents" className="rounded-2xl border border-slate-200 bg-white p-5">
    <h2 id="assigned-mail-documents" className="font-bold">Handlingar från den gemensamma inkorgen</h2>
    <p className="mt-1 text-sm text-slate-600">Bilagor som plattformens granskare har tilldelat ert bolag. Själva mejlet och andra bolags bilagor visas inte. Tills kunden är kopplad kan bara en behörig handläggare öppna bilagan.</p>
    {documents ? <ul className="mt-3 divide-y divide-slate-200">{documents.map(document => <li key={document.decisionId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <span><span className="font-semibold break-all">{document.filename ?? 'Handling för behörig handläggare'}</span><span className="block text-slate-600">Tilldelad {time.format(new Date(document.assignedAt))}</span></span>
      {document.readable ? <a className="font-semibold underline" href={`/api/admin/assigned-mail-documents/${encodeURIComponent(document.decisionId)}`}>Ladda ner</a> : null}
      {document.readable && !document.customerLinked ? <MailAttachmentCustomerForm decisionId={document.decisionId} action={linkMailAttachmentCustomerAction} /> : null}
    </li>)}</ul> : <p role="alert" className="mt-3 text-sm text-amber-900">Handlingarna kunde inte hämtas. Ladda om sidan om en stund.</p>}
  </section>
}
