import { supabaseService } from '@/lib/supabase/service'

// PROV.A05: a mail that carries documents for several companies stays in platform
// custody. A reviewer decides each MIME part on its own; a company only ever gets
// the part assigned to it, through the two company functions below.

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i
export type MailAttachmentDecision = {
  id: string; mimePart: number; sha256: string; decision: 'assigned' | 'kept_central'
  companyId: string | null; reason: string; decidedAt: string; supersededAt: string | null
}
export type AssignedMailDocument = { decisionId: string; filename: string; contentType: string; sizeBytes: number | null; assignedAt: string }

/** Every decision for one mail, newest first. SQL verifies that the actor is a platform reviewer. */
export async function listMailAttachmentDecisions(input: { messageId: string; actorUserId: string }): Promise<MailAttachmentDecision[]> {
  const { data, error } = await supabaseService.rpc('gridex_list_manual_mail_attachment_decisions_v1', { p_actor_user_id: input.actorUserId, p_message_id: input.messageId })
  if (error || !Array.isArray(data)) throw new Error('Besluten om bilagorna kunde inte hämtas.')
  return data as MailAttachmentDecision[]
}

/** SQL verifies the reviewer, the exact file, the company and that nobody decided in between. */
export async function decideMailAttachment(input: {
  actorUserId: string; messageId: string; mimePart: number; sha256: string; companyId: string | null; reason: string; expectedDecisionId: string | null
}): Promise<{ decisionId: string }> {
  const { data, error } = await supabaseService.rpc('gridex_decide_manual_mail_attachment_v1', {
    p_actor_user_id: input.actorUserId, p_message_id: input.messageId, p_mime_part: input.mimePart, p_sha256: input.sha256,
    p_decision: input.companyId ? 'assigned' : 'kept_central', p_company_id: input.companyId, p_reason: input.reason, p_expected_decision_id: input.expectedDecisionId,
  })
  if (error) throw error
  if (!UUID.test(data?.decisionId) || (data.companyId ?? null) !== input.companyId) throw new Error('mail_attachment_decision_response_invalid')
  return { decisionId: data.decisionId }
}

export async function listAssignedMailDocuments(input: { companyId: string; actorUserId: string }): Promise<AssignedMailDocument[]> {
  const { data, error } = await supabaseService.rpc('gridex_list_company_mail_attachments_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('mail_attachment_list_response_invalid')
  return data.map(row => ({ decisionId: String(row.decisionId), filename: typeof row.filename === 'string' && row.filename.trim() ? row.filename.trim() : 'Bilaga',
    contentType: String(row.contentType ?? 'application/octet-stream'), sizeBytes: typeof row.sizeBytes === 'number' ? row.sizeBytes : null, assignedAt: String(row.assignedAt) }))
}

/** One assigned part. SQL logs the access and checks the stored bytes against the decision before returning them. */
export async function readAssignedMailDocument(input: { companyId: string; actorUserId: string; decisionId: string }): Promise<{ filename: string; bytes: Buffer }> {
  const { data, error } = await supabaseService.rpc('gridex_read_company_mail_attachment_v1', {
    p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_decision_id: input.decisionId,
  })
  if (error) throw error
  if (typeof data?.contentBase64 !== 'string') throw new Error('mail_attachment_read_response_invalid')
  return { filename: typeof data.filename === 'string' ? data.filename : 'bilaga', bytes: Buffer.from(data.contentBase64, 'base64') }
}
