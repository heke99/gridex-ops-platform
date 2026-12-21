import { createSupabaseServerClient } from '@/lib/supabase/server'

export type UnattributedNotice = { id: string; environment: string | null; reason: string | null; messageCode: string | null; createdAt: string; dueAt: string | null }

/** R-ALLM-X-063: original utan bolag vars svarstid löper. Raderna saknar bolag och följer därför
 * inte det valda bolaget. Läsningen görs med användarens egen behörighet: RLS visar dem bara för
 * plattformsadministratörer. */
export async function listUnattributedNotices(limit = 100): Promise<UnattributedNotice[]> {
  const { data, error } = await (await createSupabaseServerClient()).from('ediel_unresolved_items')
    .select('id,environment,reason,message_code,created_at,extracted_identifiers')
    .is('company_id', null).in('status', ['open', 'manual_review']).not('extracted_identifiers->>responseRisk', 'is', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error || !Array.isArray(data)) throw new Error('unattributed_notices_unavailable')
  return data.map((row): UnattributedNotice => {
    const risk = (row.extracted_identifiers as { responseRisk?: { dueAt?: unknown } } | null)?.responseRisk
    return { id: row.id, environment: row.environment, reason: row.reason, messageCode: row.message_code, createdAt: row.created_at,
      dueAt: typeof risk?.dueAt === 'string' ? risk.dueAt : null }
  })
}
