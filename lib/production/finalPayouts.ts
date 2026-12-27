// PB.07: det som är kvar föreslås för utbetalning när kundens slutfaktura är klar. Ingen utbetalning godkänns här och inga pengar flyttas.
import { supabaseService } from '@/lib/supabase/service'

type FinalPayoutRun = { companies: number; created: number; waiting: number; failed: number }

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
async function forEachCompany<T extends { companyId: string }>(name: string, label: string, add: (result: T) => void) {
  let companies = 0, failed = 0
  for (const companyId of await activeCompanyIds()) {
    const { data, error } = await supabaseService.rpc(name as never, { p_company_id: companyId } as never)
    if (error && ['PGRST202', '42883'].includes(error.code)) throw error
    const result = data as T | null
    if (error || result?.companyId !== companyId) {
      failed += 1
      console.error(`[${label}] company failed`, { companyId, code: error?.code ?? 'scope_invalid' })
      continue
    }
    companies += 1; add(result)
  }
  if (failed) throw new Error(`${label.replaceAll('-', '_')}_failed:${failed}`)
  return { companies, failed }
}

export async function runProductionFinalPayouts(): Promise<FinalPayoutRun> {
  let created = 0, waiting = 0
  const run = await forEachCompany<{ companyId: string; created: number; waiting: number }>('ediel_run_production_final_payouts_v1', 'production-final-payouts', r => { created += r.created; waiting += r.waiting })
  return { ...run, created, waiting }
}
/** NY.65: en uppgift per skickad elfaktura när kunden inte kan se specifikationen på Mina sidor. Inget mejl skickas här. */
export async function runProductionSpecifications() {
  let created = 0, closed = 0
  const run = await forEachCompany<{ companyId: string; created: number; closed: number }>('ediel_run_production_specifications_v1', 'production-specifications', r => { created += r.created; closed += r.closed })
  return { ...run, created, closed }
}
