import { formatManualMailTime, type getManualMailReviewDetail } from '@/lib/inbound-mail/manualMailReviewQueue'
import type { MailAttachmentDecision } from '@/lib/inbound-mail/mailAttachmentDecisions'
import type { ActiveCompanyOption } from '@/lib/tenant/activeCompanies'
import MailAttachmentCustomerForm from '@/components/admin/MailAttachmentCustomerForm'
import { linkReviewedAttachmentCustomerAction } from './actions'
import AttachmentDecisionForm from './AttachmentDecisionForm'

type Attachment = NonNullable<Awaited<ReturnType<typeof getManualMailReviewDetail>>>['attachmentDescriptors'][number]

/** The decision for one attachment: what applies now, what applied before, and the form that changes it. */
export default function AttachmentDecisions({ attachment, messageId, ownedByCompany, decisions, companyNames, companies }: {
  attachment: Attachment; messageId: string
  /** The whole mail already belongs to a company, so there is nothing to divide. */
  ownedByCompany: boolean
  decisions: MailAttachmentDecision[]; companyNames: Map<string, string>; companies: ActiveCompanyOption[]
}) {
  const own = decisions.filter(decision => decision.mimePart === attachment.mimePart)
  const current = own.find(decision => !decision.supersededAt), earlier = own.filter(decision => decision.supersededAt)
  const outcome = (decision: MailAttachmentDecision) => decision.companyId ? `Tilldelad ${companyNames.get(decision.companyId) || decision.companyId}` : 'Hålls centralt, inget bolag'
  return <>
    {current ? <p className="mt-2 text-sm"><span className="font-semibold">{outcome(current)}</span> sedan {formatManualMailTime(current.decidedAt)}. Underlag: {current.reason}</p>
      : !ownedByCompany && <p className="mt-2 text-sm font-semibold">Inget beslut om bilagan ännu.</p>}
    {current && current.sha256 !== attachment.sha256 && <p className="text-sm text-amber-900">Filen har ändrats efter beslutet. Bolaget kan inte läsa den förrän du beslutar igen.</p>}
    {current?.companyId && ((current as { customerLinked?: boolean }).customerLinked ? <p className="text-sm">Kunden är kopplad.</p>
      : <><p className="text-sm">Kunden är inte kopplad. Bilagan är begränsad i bolaget tills den är det.</p>
        <MailAttachmentCustomerForm decisionId={current.id} action={linkReviewedAttachmentCustomerAction} /></>)}
    {earlier.length > 0 && <details className="mt-1 text-sm"><summary className="cursor-pointer">Tidigare beslut</summary><ul className="mt-1 list-disc pl-5">{earlier.map(decision =>
      <li key={decision.id}>{outcome(decision)} från {formatManualMailTime(decision.decidedAt)} till {formatManualMailTime(decision.supersededAt)}. Underlag: {decision.reason}</li>)}</ul></details>}
    {!ownedByCompany && attachment.downloadable && attachment.mimePart !== null && attachment.sha256 && <AttachmentDecisionForm key={current?.id ?? 'first'}
      messageId={messageId} mimePart={attachment.mimePart} sha256={attachment.sha256} filename={attachment.filename}
      currentDecisionId={current?.id ?? null} currentCompany={current ? current.companyId ?? 'central' : ''}
      companies={companies.map(company => ({ id: company.id, name: company.name || company.id }))} />}
  </>
}
