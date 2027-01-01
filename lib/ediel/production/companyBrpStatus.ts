import { supabaseService } from '@/lib/supabase/service'

const STATES = ['missing', 'ended', 'not_verified', 'not_started', 'not_registered', 'ready'] as const
export type CompanyBrpStatus = { status: typeof STATES[number]; brpEdielId: string | null; brpName: string | null; validFrom: string | null }

/** Är bolagets val av balansansvarig klart för anmälan, eller vad saknas? */
export async function readCompanyBrpStatus(companyId: string): Promise<CompanyBrpStatus> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, string>) =>
    PromiseLike<{ data: (CompanyBrpStatus & { companyId?: string; environment?: string }) | null; error: unknown }>
  const { data, error } = await rpc('gridex_company_brp_status_v1', { p_company_id: companyId, p_environment: 'production' })
  if (error) throw error
  if (data?.companyId !== companyId || data.environment !== 'production' || !STATES.includes(data.status)) throw Error('company_brp_status_invalid')
  return { status: data.status, brpEdielId: data.brpEdielId, brpName: data.brpName, validFrom: data.validFrom }
}
