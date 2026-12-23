import { UNREADABLE_MAIL_ISSUE_TYPE } from '@/lib/inbound-mail/unreadableMailCase'
import { createSupabaseServerClient } from '@/lib/supabase/server'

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

export type UnattributedCase = { id: string; environment: string | null; issueType: string; reason: string | null; mailId: string | null; messageId: string | null; createdAt: string }

/** Öppna ärenden utan bolag som inte är en avisering om svarstid, till exempel ett oläsbart mejl. De hör till
 * plattformen och följer inte det valda bolaget. Även här avgör RLS: ett bolags användare får inga rader. */
export async function listUnattributedCases(limit = 100): Promise<{ items: UnattributedCase[]; total: number }> {
  const { data, error, count } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id,environment,issue_type,reason,inbound_email_message_id,source_message_id,ediel_message_id,extracted_identifiers,created_at', { count: 'exact' })
    .is('company_id', null).in('status', ['open', 'manual_review']).is('extracted_identifiers->>responseRisk', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error || !Array.isArray(data)) throw new Error('unattributed_cases_unavailable')
  const items = data.map((row): UnattributedCase => {
    const named = (row.extracted_identifiers as { inboundEmailMessageId?: unknown } | null)?.inboundEmailMessageId
    return { id: row.id, environment: row.environment, issueType: row.issue_type, createdAt: row.created_at,
      // Orsaken visas bara för oläsbara mejl. Övriga ärendetyper har tekniska orsakstexter.
      reason: row.issue_type === UNREADABLE_MAIL_ISSUE_TYPE ? row.reason : null,
      mailId: row.inbound_email_message_id ?? (typeof named === 'string' ? named : null),
      messageId: row.source_message_id ?? row.ediel_message_id }
  })
  return { items, total: count ?? items.length }
}

/** Alla öppna ärenden utan bolag, för nyckeltalen. Null betyder att de inte kunde räknas. */
export async function countUnattributedItems(): Promise<number | null> {
  const { count, error } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id', { count: 'exact', head: true }).is('company_id', null).in('status', ['open', 'manual_review'])
  return error ? null : count
}
