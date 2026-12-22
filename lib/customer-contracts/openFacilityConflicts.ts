import 'server-only'

import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

export const FACILITY_CONFLICT_LINK_TEXT = 'Granska anläggningsuppgifterna'

/**
 * The customer's contracts whose facility values, entered at the send, still differ from the
 * facility and wait for a staff decision: contract id → the page where they are confirmed.
 */
export async function openContractFacilityConflictLinks(companyId: string, customerId: string): Promise<Map<string, string>> {
  const { data, error } = await tenantSelect(companyId, 'facility_data_quality_issues', 'id,metadata')
    .eq('customer_id', customerId).eq('issue_type', 'contract_send_value_conflict').eq('status', 'open')
    .order('created_at', { ascending: true })
  if (error) throw error
  const links = new Map<string, string>()
  for (const row of (data ?? []) as unknown as Array<{ id: string; metadata: { contract_id?: unknown } | null }>) {
    const contractId = row.metadata?.contract_id
    if (typeof contractId !== 'string' || !isUuid(contractId)) continue
    links.set(contractId, `/admin/customers/${customerId}/contracts/${contractId}/facility-values?issue=${row.id}`)
  }
  return links
}
