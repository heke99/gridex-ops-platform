import type { SupabaseClient } from '@supabase/supabase-js'

/** Samma urval och beslutsdag som i Arkiv. En misslyckad läsning får inte visas som noll. */
export async function dailyRefusalCount(client: Pick<SupabaseClient, 'rpc'>, companyId: string | null | undefined, day: string) {
  try {
    const { data, error } = await client.rpc('gridex_case_overview_v1', {
      p_company_id: companyId ?? null, p_customer_id: null, p_sources: ['automatiskt_nej'],
      p_filter: { tab: 'arkiv', part: 'arkiv', type: 'automatiskt_nej', from: day, to: day },
      p_extra: [], p_limit: 0, p_offset: 0,
    })
    const count = data?.counts?.arkiv
    return !error && Number.isSafeInteger(count) && count >= 0 ? count as number : null
  } catch {
    return null
  }
}
