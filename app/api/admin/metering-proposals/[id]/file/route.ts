import { createHash } from 'node:crypto'
import { jsonError, requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { protectedCustomerAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { originalAttachmentResponse } from '@/lib/inbound-mail/originalAttachmentResponse'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Originalfilen bakom ett förslag, för den som får läsa bolagets mätvärden. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const access = await requireAdminApiAccess(['metering.read'], { denialAudit: async () => ({ resourceType: 'metering_mail_proposal', resourceId: id, operation: 'read' }) })
  if (access.response) return access.response
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return jsonError('Filen hittades inte.', 404)
  const { guard } = access
  // Superadmin saknar eget bolag och anger det i länken. Alla andra är bundna till sitt eget.
  const companyId = guard.isPlatformAdmin ? new URL(request.url).searchParams.get('bolag') ?? guard.companyId : guard.companyId
  if (!companyId || !/^[0-9a-f-]{36}$/i.test(companyId)) return jsonError('Filen hittades inte.', 404)
  const found = await tenantSelect(companyId, 'metering_mail_proposals', 'company_id,case_id,inbound_message_id,file_sha256').eq('id', id).maybeSingle()
  if (found.error) return jsonError('Filen kunde inte hämtas.', 500)
  const proposal = found.data as unknown as { company_id: string; case_id: string; inbound_message_id: string; file_sha256: string } | null
  if (!proposal) return jsonError('Filen hittades inte.', 404)
  const row = await tenantSelect(proposal.company_id, 'metering_request_cases', 'customer_id').eq('id', proposal.case_id).maybeSingle()
  const customerId = (row.data as unknown as { customer_id?: string } | null)?.customer_id
  if (row.error || !customerId) return jsonError('Filen kunde inte hämtas.', 500)
  if (await protectedCustomerAccess({ companyId: proposal.company_id, actorUserId: guard.userId, customerId }) === 'denied') return jsonError(RESTRICTED_FILE_MESSAGE, 403)
  const message = await tenantDb(proposal.company_id).unscoped().from('manual_inbound_messages').select('company_id,attachments').eq('id', proposal.inbound_message_id).maybeSingle()
  if (message.error) return jsonError('Filen kunde inte hämtas.', 500)
  if (!message.data || message.data.company_id && message.data.company_id !== proposal.company_id) return jsonError('Filen hittades inte.', 404)
  const file = (Array.isArray(message.data.attachments) ? message.data.attachments as Array<Record<string, unknown>> : []).find(item => item?.sha256 === proposal.file_sha256)
  if (!file || typeof file.contentBase64 !== 'string') return jsonError('Filen hittades inte.', 404)
  const bytes = Buffer.from(file.contentBase64, 'base64')
  if (createHash('sha256').update(bytes).digest('hex') !== proposal.file_sha256) return jsonError('Filen kunde inte kontrolleras.', 422)
  return originalAttachmentResponse(bytes, typeof file.filename === 'string' ? file.filename : '', 'bilaga')
}
