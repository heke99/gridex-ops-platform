import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import 'server-only'
import { customerMayReadPortalRecords } from '@/lib/customer-portal/caseProjection'
import type { CustomerPortalSiteRow } from '@/lib/customer-portal/types'
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { getPortalMoveOutBlockReason } from './moveOutAccess'

const ACTIVE = ['submitted', 'in_review', 'accepted']
type Site = Pick<CustomerPortalSiteRow, 'id' | 'customer_id'>
type Context = Parameters<typeof getPortalMoveOutBlockReason>[0]
type Completion = { id: string; company_id: string; customer_id: string; site_id: string; created_by_user_id: string;
  status: string; completion_type: string; linked_case_id: string | null }
type CaseLink = { id: string; company_id: string; customer_id: string; site_id: string; source: string;
  reason_category: string; completion_id: string | null }

// A page reload may follow a committed submission whose response never reached the browser.
// Missing map entry = no active receipt for this owner. Null = no reliable link, never propose a new submission.
export async function readActiveMoveOutCases(context: Context, sites: Site[]) {
  const links = new Map<string, string | null>()
  const companyId = context.companyId
  if (!companyId) return links
  const owned = sites.filter(site => !getPortalMoveOutBlockReason(context, companyId, site.customer_id))
  if (!owned.length) return links
  const client = await createSupabaseServerClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user || !isUuid(user.id)) throw new InvalidReadModelResponseError()

  const customers = [...new Set(owned.map(site => site.customer_id))]
  const allowed = await mapWithConcurrency(customers, 6, id => customerMayReadPortalRecords(companyId, id))
  const readable = new Set(customers.filter((_, i) => allowed[i]))
  const bySite = new Map<string, string>()
  for (const site of owned) {
    if (readable.has(site.customer_id)) bySite.set(site.id, site.customer_id)
    else links.set(site.id, null)
  }
  if (!bySite.size) return links
  const completions = await tenantSelect(companyId, 'customer_portal_completions',
    'id,company_id,customer_id,site_id,created_by_user_id,status,completion_type,linked_case_id', { count: 'exact' })
    .in('customer_id', [...readable]).in('site_id', [...bySite.keys()])
    .eq('created_by_user_id', user.id).eq('completion_type', 'move_out').in('status', ACTIVE)
    .limit(bySite.size + 1).overrideTypes<Completion[], { merge: false }>()
  if (completions.error) throw completions.error
  if (!Array.isArray(completions.data) || completions.count !== completions.data.length) throw new InvalidReadModelResponseError()

  const byCase = new Map<string, Completion>()
  for (const row of completions.data) {
    if (row.company_id !== companyId || !bySite.has(row.site_id) || bySite.get(row.site_id) !== row.customer_id
      || row.created_by_user_id !== user.id || row.completion_type !== 'move_out' || !ACTIVE.includes(row.status)
      || !isUuid(row.id) || links.has(row.site_id)) throw new InvalidReadModelResponseError()
    links.set(row.site_id, null)
    if (!row.linked_case_id || !isUuid(row.linked_case_id)) continue
    if (byCase.has(row.linked_case_id)) throw new InvalidReadModelResponseError()
    byCase.set(row.linked_case_id, row)
  }
  if (!byCase.size) return links

  const cases = await tenantSelect(companyId, 'customer_cases',
    'id,company_id,customer_id,site_id,source,reason_category,completion_id:metadata->>completionId')
    .in('customer_id', [...readable]).in('site_id', [...bySite.keys()]).in('id', [...byCase.keys()])
    .eq('source', 'customer_portal').eq('reason_category', 'portal_move_out')
    .limit(byCase.size).overrideTypes<CaseLink[], { merge: false }>()
  if (cases.error) throw cases.error
  for (const row of cases.data ?? []) {
    const saved = byCase.get(row.id)
    if (saved && row.company_id === companyId && row.customer_id === saved.customer_id && row.site_id === saved.site_id
      && row.source === 'customer_portal' && row.reason_category === 'portal_move_out' && row.completion_id === saved.id) {
      links.set(row.site_id, row.id)
    }
  }
  return links
}
