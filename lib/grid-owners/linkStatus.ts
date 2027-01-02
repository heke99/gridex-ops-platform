import type { createSupabaseServerClient } from '@/lib/supabase/server'

export type GridOwnerLinkStatus = { sentAt: string; expiresAt: string; usedAt: string | null; stop: string | null; waiting: boolean; revocable: boolean
  events: Array<{ event: string; reason: string | null; at: string }> }

/** null när ärendet saknar länk eller när personen inte får skicka mejl för bolaget. */
export async function readGridOwnerLinkStatus(db: Awaited<ReturnType<typeof createSupabaseServerClient>>, companyId: string, requestId: string): Promise<GridOwnerLinkStatus | null> {
  const { data, error } = await db.rpc('gridex_grid_owner_link_status_v1', { p_company_id: companyId, p_request_id: requestId })
  return error ? null : data as GridOwnerLinkStatus | null
}
