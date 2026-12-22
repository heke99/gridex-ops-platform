import { supabaseService } from '@/lib/supabase/service'

// R19 / PROV.A05. A mail attachment assigned to a company may concern a protected customer until
// somebody has said which customer it is. The database decides who may read it and who may link
// it; the file name is not returned to anybody else.

export type CompanyMailDocument = { decisionId: string; filename: string | null; assignedAt: string; readable: boolean; customerLinked: boolean }

export async function listCompanyMailDocuments(input: { companyId: string; actorUserId: string }): Promise<CompanyMailDocument[]> {
  const { data, error } = await supabaseService.rpc('gridex_list_company_mail_attachments_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('mail_attachment_list_response_invalid')
  return data.map(row => ({ decisionId: String(row.decisionId), assignedAt: String(row.assignedAt), readable: row.readable === true, customerLinked: row.customerLinked === true,
    filename: row.readable === true ? (typeof row.filename === 'string' && row.filename.trim()) || 'Bilaga' : null }))
}

const REFUSALS: Record<string, string> = {
  mail_attachment_not_assigned: 'Bilagan är inte längre tilldelad bolaget. Ladda om sidan.',
  mail_attachment_link_forbidden: 'Bara granskaren som tilldelade bilagan eller en behörig handläggare kan koppla kunden.',
  mail_attachment_customer_not_found: 'Ingen kund i bolaget har det kundnumret.',
}
export async function linkMailAttachmentCustomer(input: { actorUserId: string; decisionId: string; customerNumber: string }): Promise<{ ok: boolean; message: string }> {
  const { error } = await (supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ error: { message?: string } | null }>)(
    'gridex_link_mail_attachment_customer_v1', { p_actor_user_id: input.actorUserId, p_decision_id: input.decisionId, p_customer_number: input.customerNumber })
  if (!error) return { ok: true, message: 'Kunden är kopplad till bilagan.' }
  return { ok: false, message: REFUSALS[error.message ?? ''] ?? 'Kopplingen kunde inte sparas. Försök igen.' }
}
