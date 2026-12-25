import { supabaseService } from '@/lib/supabase/service'

/** Root access must already be established. Resolve the chain in one database snapshot. */
export async function mergedReadIds(companyId: string, rootIds: readonly string[]): Promise<string[]> {
  if (!companyId || !rootIds.length) return []
  const { data, error } = await supabaseService.rpc('gridex_merged_read_ids_v1', {
    p_company_id: companyId, p_root_ids: [...rootIds],
  })
  if (error) throw error
  if (!Array.isArray(data) || data.some(id => typeof id !== 'string')) throw Error('customer_merge_read_invalid')
  return [...new Set([...rootIds.filter(id => data.includes(id)), ...data])]
}
