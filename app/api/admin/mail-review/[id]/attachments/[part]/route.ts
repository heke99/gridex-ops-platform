import { createHash } from 'node:crypto'
import { requireAdminApiAccess, jsonError } from '@/lib/admin/apiGuards'
import { logAccessDenied } from '@/lib/audit/accessDenial'
import { supabaseService } from '@/lib/supabase/service'
import { customerFileAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { object } from '@/lib/inbound-mail/manualMailReviewQueue'
import { originalAttachmentResponse } from '@/lib/inbound-mail/originalAttachmentResponse'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(_request: Request, context: { params: Promise<{ id: string; part: string }> }) {
  const resource = async () => ({ resourceType: 'manual_inbound_message', resourceId: (await context.params).id, operation: 'read' }) as const
  const access = await requireAdminApiAccess([], { denialAudit: resource })
  if (access.response) return access.response
  if (!access.guard.isPlatformAdmin) {
    await logAccessDenied({ ...await resource(), actorUserId: access.guard.userId, companyId: access.guard.companyId, reason: 'platform_admin_required' })
    return jsonError('Endast plattformsadmin kan granska originalbilagor.', 403)
  }
  if (!access.guard.userId?.trim()) return jsonError('Endast plattformsadmin kan granska originalbilagor.', 403)
  const { id, part } = await context.params
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id) || !/^\d{1,5}$/.test(part)) return jsonError('Ogiltig bilagereferens.', 400)
  const { data, error } = await supabaseService.from('manual_inbound_messages').select('id,company_id').eq('id', id).maybeSingle()
  if (error) return jsonError('Originalbilagan kunde inte hämtas.', 500)
  if (!data) return jsonError('Mejlet hittades inte.', 404)
  // R19: a mail that names a protected customer, or that nobody has linked in a company that has one.
  if (data.company_id && await customerFileAccess({ companyId: data.company_id, userId: access.guard.userId }, data.id) === 'denied') {
    await logAccessDenied({ ...await resource(), actorUserId: access.guard.userId, companyId: data.company_id, reason: 'protected_customer_handler_required' })
    return jsonError(RESTRICTED_FILE_MESSAGE, 403)
  }
  // Only the chosen file is read, and only while the mail still belongs to the company checked above.
  const original = await supabaseService.rpc('gridex_manual_mail_original_part_v1', { p_message_id: data.id, p_mime_part: Number(part), p_company_id: data.company_id })
  if (original.error || !Array.isArray(original.data)) return jsonError('Originalbilagan kunde inte hämtas.', 500)
  const matching = original.data.map(object).filter(a => a.mimePart === Number(part))
  if (!matching.length) return jsonError('Bilagan hittades inte.', 404)
  if (matching.length !== 1) return jsonError('Bilagans originalunderlag är tvetydigt.', 422)
  const a = matching[0]
  if (typeof a.contentBase64 !== 'string' || typeof a.sizeBytes !== 'number' || !Number.isSafeInteger(a.sizeBytes) || a.sizeBytes < 1 || a.sizeBytes > 4 * 1024 * 1024 || a.contentBase64.length > 5592408 || typeof a.sha256 !== 'string') return jsonError('Komplett originalunderlag saknas.', 422)
  const bytes = Buffer.from(a.contentBase64, 'base64')
  if (bytes.toString('base64') !== a.contentBase64 || bytes.length !== a.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== a.sha256) return jsonError('Bilagans originalunderlag kunde inte verifieras.', 422)
  // The original stays in platform custody even if the reviewer has selected
  // a company. Record authorization, not a claim that the download completed.
  try {
    const { error: auditError } = await supabaseService.from('audit_logs').insert({
      actor_user_id: access.guard.userId,
      company_id: null,
      entity_type: 'manual_inbound_message',
      entity_id: data.id,
      action: 'mail_review_attachment_access_authorized',
      metadata: { mimePart: Number(part) },
    })
    if (auditError) throw auditError
  } catch {
    return jsonError('Åtkomsten kunde inte loggas. Försök igen senare.', 503)
  }
  return originalAttachmentResponse(bytes, typeof a.filename === 'string' ? a.filename : '', `bilaga-${part}`)
}
