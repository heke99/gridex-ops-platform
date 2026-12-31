import { SYSTEM_ACCOUNT_USER_IDS } from '@/lib/auth/systemAccounts'
import { supabaseService } from '@/lib/supabase/service'

export type CompanyCountsView = 'usage' | 'governance' | 'operational' | 'overview' | 'actors'
export type CompanyCounts = {
  /** Noll betyder att databasen räknade och inte fann något. */
  count: (measure: string) => number
  at: (measure: string) => string | null
}

const COMPANIES_PER_CALL = 50

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>

/**
 * Ett anrop per femtio bolag i stället för cirka tjugo anrop per bolag.
 * Ger null bara när databasen ännu saknar funktionen. Då används den äldre läsningen.
 */
export async function readCompanyCounts(companyIds: string[], view: CompanyCountsView): Promise<Map<string, CompanyCounts> | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const result = new Map<string, CompanyCounts>()
  for (let offset = 0; offset < companyIds.length; offset += COMPANIES_PER_CALL) {
    const ids = companyIds.slice(offset, offset + COMPANIES_PER_CALL)
    const { data, error } = await rpc('gridex_platform_company_counts_v1', {
      p_company_ids: ids, p_view: view, p_excluded_user_ids: [...SYSTEM_ACCOUNT_USER_IDS],
    })
    if (error?.code === 'PGRST202') return null
    if (error) throw error
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Bolagens antal kunde inte läsas.')
    const byCompany = data as Record<string, Record<string, unknown> | undefined>
    for (const id of ids) {
      const row = byCompany[id] ?? {}
      result.set(id, {
        count: (measure) => {
          const value = row[measure] ?? 0
          if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Bolagens antal kunde inte läsas.')
          return value
        },
        at: (measure) => typeof row[measure] === 'string' ? row[measure] : null,
      })
    }
  }
  return result
}
