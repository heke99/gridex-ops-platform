import { jsonError, requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { accessDenialReason, logAccessDenied } from '@/lib/audit/accessDenial'
import { readAssignedMailDocument } from '@/lib/inbound-mail/mailAttachmentDecisions'
import { originalAttachmentResponse } from '@/lib/inbound-mail/originalAttachmentResponse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** PROV.A05: a company downloads the one mail attachment that was assigned to it. */
export async function GET(_request: Request, context: { params: Promise<{ decisionId: string }> }) {
  const resource = async () => ({ resourceType: 'manual_inbound_attachment_decision', resourceId: (await context.params).decisionId, operation: 'read' }) as const
  const access = await requireAdminApiAccess(['documents.read'], { denialAudit: resource })
  if (access.response) return access.response
  const { decisionId } = await context.params
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(decisionId)) return jsonError('Ogiltig handlingsreferens.', 400)
  const { companyId, userId } = access.guard
  if (!companyId) {
    await logAccessDenied({ ...await resource(), actorUserId: userId, companyId, reason: 'company_not_selected' })
    return jsonError('Välj ett behörigt bolag.', 403)
  }
  try {
    const document = await readAssignedMailDocument({ companyId, actorUserId: userId, decisionId })
    return originalAttachmentResponse(document.bytes, document.filename, 'bilaga')
  } catch (error) {
    await logAccessDenied({ ...await resource(), actorUserId: userId, companyId, reason: accessDenialReason(error) })
    return jsonError('Handlingen är inte tilldelad ert bolag eller kunde inte verifieras.', 403)
  }
}
