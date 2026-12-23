import { supabaseService } from '@/lib/supabase/service'
import { UNDERLAY_DECISION_MESSAGES, type UnderlayCorrectionDecision, type UnderlayDecisionReceipt } from '@/lib/billing/underlayCorrectionTask'

export class UnderlayCorrectionRefused extends Error {
  constructor(readonly code: string) { super(UNDERLAY_DECISION_MESSAGES[code]) }
}

export async function decideUnderlayCorrection(input: {
  companyId: string; taskId: string; actorUserId: string; decision: UnderlayCorrectionDecision; reason: string; creditReference: string | null
}): Promise<UnderlayDecisionReceipt> {
  // Behörighet, bolag, fakturaläge och revisionsrad prövas och skrivs i samma transaktion i databasen.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_decide_billing_underlay_correction_v1', args: {
    p_company_id: string; p_task_id: string; p_actor_user_id: string; p_decision: string; p_reason: string; p_credit_reference: string | null
  }) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_decide_billing_underlay_correction_v1', { p_company_id: input.companyId, p_task_id: input.taskId,
    p_actor_user_id: input.actorUserId, p_decision: input.decision, p_reason: input.reason, p_credit_reference: input.creditReference })
  // En krediterad omfakturering faktureras om från fakturan, inte av månadens körning.
  if (!error) return input.decision === 'credited' && (data as { rebill?: unknown } | null)?.rebill === true ? 'credited_rebill' : input.decision
  throw Object.hasOwn(UNDERLAY_DECISION_MESSAGES, error.message) ? new UnderlayCorrectionRefused(error.message) : error
}
