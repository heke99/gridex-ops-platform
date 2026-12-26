import { supabaseService } from '@/lib/supabase/service'
import { isUnderlayWriteBusy } from './underlayPeriodOverlap'
import { PRODUCTION_CREDIT_MESSAGES } from './productionCreditDecision'

export class ProductionCreditRefused extends Error {
  constructor(readonly code: string) { super(PRODUCTION_CREDIT_MESSAGES[code]) }
}

/** Behörighet, bolag, saldo och revisionsrad prövas och skrivs i samma transaktion i databasen. */
export async function decideProductionCredit(input: { companyId: string; taskId: string; actorUserId: string; decision: 'whole' | 'own'; reason: string }): Promise<void> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'ediel_decide_production_credit_v1', args: Record<string, string>) =>
    PromiseLike<{ error: { code?: string; message: string } | null }>
  const { error } = await rpc('ediel_decide_production_credit_v1', { p_company_id: input.companyId, p_task_id: input.taskId, p_actor_user_id: input.actorUserId,
    p_decision: input.decision, p_reason: input.reason })
  if (!error) return
  if (isUnderlayWriteBusy(error)) throw new ProductionCreditRefused('production_credit_busy')
  throw Object.hasOwn(PRODUCTION_CREDIT_MESSAGES, error.message) ? new ProductionCreditRefused(error.message) : error
}
