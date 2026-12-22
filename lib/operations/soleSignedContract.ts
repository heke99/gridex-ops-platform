import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The facility's signed contract when there is exactly one; null otherwise. A
 * switch started by staff or by an uploaded document names no contract, and the
 * database refuses an active request without one. Nothing is chosen between several.
 */
export async function soleSignedContractId(supabase: SupabaseClient, input: { companyId: string; customerId: string; siteId: string }): Promise<string | null> {
  const { data, error } = await supabase.from('customer_contracts').select('id,site_id,customer_site_id')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('status', 'signed').limit(200)
  if (error) throw error
  const here = ((data ?? []) as Array<{ id: string; site_id?: string | null; customer_site_id?: string | null }>)
    .filter((row) => row.site_id === input.siteId || row.customer_site_id === input.siteId)
  return here.length === 1 ? here[0].id : null
}
