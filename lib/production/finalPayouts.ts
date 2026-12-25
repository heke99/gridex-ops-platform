// PB.07: det som är kvar föreslås för utbetalning när kundens slutfaktura är klar. Ingen utbetalning godkänns här och inga pengar flyttas.
import { supabaseService } from '@/lib/supabase/service'

type CompanyResult = { companyId: string; created: number; waiting: number }
export type FinalPayoutRun = { companies: number; created: number; waiting: number; failed: number }

async function activeCompanyIds() {
  const ids: string[] = []
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabaseService.from('companies').select('id').eq('is_active', true).eq('status', 'active').order('id').range(from, from + 499)
    if (error) throw error
    ids.push(...(data ?? []).map(row => row.id))
    if ((data ?? []).length < 500) return ids
  }
}

/** Ett bolag i taget. Ett fel hos ett bolag stoppar inte de andra, men körningen räknas som misslyckad. */
export async function runProductionFinalPayouts(): Promise<FinalPayoutRun> {
  const run: FinalPayoutRun = { companies: 0, created: 0, waiting: 0, failed: 0 }
  for (const companyId of await activeCompanyIds()) {
    const { data, error } = await supabaseService.rpc('ediel_run_production_final_payouts_v1' as never, { p_company_id: companyId } as never)
    if (error && ['PGRST202', '42883'].includes(error.code)) throw error
    const result = data as CompanyResult | null
    if (error || result?.companyId !== companyId) {
      run.failed += 1
      console.error('[production-final-payouts] company failed', { companyId, code: error?.code ?? 'scope_invalid' })
      continue
    }
    run.companies += 1; run.created += result.created; run.waiting += result.waiting
  }
  if (run.failed) throw new Error(`production_final_payouts_failed:${run.failed}`)
  return run
}
