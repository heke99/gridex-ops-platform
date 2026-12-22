import { supabaseService } from '@/lib/supabase/service'

/**
 * Which of the sites are no proof of identity: a public application added them to
 * a customer that already existed, and staff have not approved that applicant's
 * login. The applicant knows the facility id because they wrote it themselves.
 * Decided from the application that created the site, so it also holds when the
 * claim is missing (gridex_unproven_portal_site_ids_v1, 20261224833000).
 */
export async function unprovenPortalSiteIds(companyId: string, siteIds: string[]): Promise<Set<string>> {
  if (siteIds.length === 0) return new Set()
  const { data, error } = await supabaseService.rpc('gridex_unproven_portal_site_ids_v1', { p_company_id: companyId, p_site_ids: siteIds })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('unproven_portal_sites_unavailable')
  return new Set(data.map(String))
}
