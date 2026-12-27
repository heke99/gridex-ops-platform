import { UNREADABLE_MAIL_ISSUE_TYPE } from '@/lib/inbound-mail/unreadableMailCase'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { unattributedDb } from '@/lib/supabase/tenantDb'

/** SV.11, IN.09: uppgiften att underrätta avsändaren. Databasen skapar den med färdig text i `reason`. */
export const WRONG_RECIPIENT_NOTICE_ISSUE_TYPE = 'ediel_wrong_recipient_notice'

/** SV.11: mejlet bär annat än meddelandet, eller mottagaren är numera vår. Då ligger brevet och innehållet kvar. */
export const WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE = 'ediel_wrong_recipient_mail_kept'
/** 20270120656101: databasen öppnar och stänger ärendet. */
export const SMTP_MAILBOX_DOWN_ISSUE_TYPE = 'ediel_smtp_mailbox_down'
const REASON_SHOWN = [SMTP_MAILBOX_DOWN_ISSUE_TYPE, UNREADABLE_MAIL_ISSUE_TYPE, WRONG_RECIPIENT_NOTICE_ISSUE_TYPE, WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE]

export type UnattributedNotice = { id: string; environment: string | null; reason: string | null; messageCode: string | null; mailId: string | null; createdAt: string; dueAt: string | null }

/** R-ALLM-X-063: original utan bolag vars svarstid löper. Raderna saknar bolag och följer därför
 * inte det valda bolaget. Läsningen görs med användarens egen behörighet: RLS visar dem bara för
 * plattformsadministratörer. */
export async function listUnattributedNotices(limit = 100): Promise<UnattributedNotice[]> {
  const { data, error } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id,environment,reason,message_code,inbound_email_message_id,created_at,extracted_identifiers')
    .is('company_id', null).in('status', ['open', 'manual_review']).not('extracted_identifiers->>responseRisk', 'is', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error || !Array.isArray(data)) throw new Error('unattributed_notices_unavailable')
  return data.map((row): UnattributedNotice => {
    const risk = (row.extracted_identifiers as { responseRisk?: { dueAt?: unknown } } | null)?.responseRisk
    return { id: row.id, environment: row.environment, reason: row.reason, messageCode: row.message_code, mailId: row.inbound_email_message_id, createdAt: row.created_at,
      dueAt: typeof risk?.dueAt === 'string' ? risk.dueAt : null }
  })
}

export type UnattributedCase = { id: string; environment: string | null; issueType: string; contrlVersion?: string; reason: string | null; mailId: string | null; messageId: string | null; createdAt: string }

/** Öppna ärenden utan bolag som inte är en avisering om svarstid, till exempel ett oläsbart mejl. De hör till
 * plattformen och följer inte det valda bolaget. Även här avgör RLS: ett bolags användare får inga rader. */
export async function listUnattributedCases(limit = 100): Promise<{ items: UnattributedCase[]; total: number }> {
  const { data, error, count } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id,environment,issue_type,reason,inbound_email_message_id,source_message_id,ediel_message_id,extracted_identifiers,created_at,updated_at', { count: 'exact' })
    .is('company_id', null).in('status', ['open', 'manual_review']).is('extracted_identifiers->>responseRisk', null)
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(limit)
  if (error || !Array.isArray(data)) throw new Error('unattributed_cases_unavailable')
  const items = data.map((row): UnattributedCase => {
    const identifiers = row.extracted_identifiers as { inboundEmailMessageId?: unknown; wrongRecipientContrl?: unknown } | null
    const named = identifiers?.inboundEmailMessageId
    // En obunden CONTRL får fast text utan parter, referenser eller tekniska felmeddelanden.
    const contrlReview = row.issue_type === 'ediel_unmatched_ack' && identifiers?.wrongRecipientContrl === true
    return { id: row.id, environment: row.environment, contrlVersion: contrlReview ? row.updated_at : undefined, issueType: row.issue_type, createdAt: row.created_at,
      // Orsaken visas för oläsbara mejl och för uppgifterna om fel mottagare. Övriga ärendetyper har tekniska orsakstexter.
      reason: contrlReview ? 'Granska motpartens CONTRL på vårt negativa APERAK vid fel mottagare. Utfallet har inte registrerats automatiskt.'
        : REASON_SHOWN.includes(row.issue_type) ? row.reason : null,
      mailId: row.inbound_email_message_id ?? (typeof named === 'string' ? named : null),
      messageId: row.source_message_id ?? row.ediel_message_id }
  })
  return { items, total: count ?? items.length }
}

type ScopedUpdate = { eq(column: string, value: string): ScopedUpdate; in(column: string, values: string[]): ScopedUpdate
  select(columns: string): PromiseLike<{ data: unknown[] | null; error: unknown }> }

/** Avsändaren är underrättad, eller mejlet som ligger kvar är hanterat. Anroparen har redan prövat att användaren är plattformsadministratör.
 * Bara plattformens egen uppgift träffas. Falskt betyder att den redan var klar eller inte finns. */
export async function resolveWrongRecipientNotice(input: { id: string; actorUserId: string }): Promise<boolean> {
  const now = new Date().toISOString()
  for (const [issueType, resolution] of [[WRONG_RECIPIENT_NOTICE_ISSUE_TYPE, 'sender_notified'], [WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE, 'mail_handled']]) {
    const { data, error } = await (unattributedDb().from('ediel_unresolved_items')
      .update({ status: 'resolved', resolution_status: resolution, resolved_at: now, resolved_by: input.actorUserId, updated_at: now }) as ScopedUpdate)
      .eq('id', input.id).eq('issue_type', issueType).in('status', ['open', 'manual_review']).select('id')
    if (error) throw new Error('wrong_recipient_notice_not_saved')
    if (data?.length === 1) return true
  }
  return false
}

/** Alla öppna ärenden utan bolag, för nyckeltalen. Null betyder att de inte kunde räknas. */
export async function countUnattributedItems(): Promise<number | null> {
  const { count, error } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id', { count: 'exact', head: true }).is('company_id', null).in('status', ['open', 'manual_review'])
  return error ? null : count
}
