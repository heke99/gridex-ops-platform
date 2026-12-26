import { supabaseService } from '@/lib/supabase/service'
import { isUnderlayWriteBusy } from '@/lib/billing/underlayPeriodOverlap'
import { UNDERLAY_DECISION_MESSAGES, type UnderlayCorrectionDecision, type UnderlayReleaseAction } from '@/lib/billing/underlayCorrectionTask'

export class UnderlayCorrectionRefused extends Error {
  constructor(readonly code: string) { super(UNDERLAY_DECISION_MESSAGES[code]) }
}

/** Avbröts beslutet för att en annan skrivning pågick (55P03, 40P01, 40001) har inget sparats och det kan göras om. */
function refused(error: { code?: string; message: string }): Error {
  if (Object.hasOwn(UNDERLAY_DECISION_MESSAGES, error.message)) return new UnderlayCorrectionRefused(error.message)
  return isUnderlayWriteBusy(error) ? new UnderlayCorrectionRefused('invoice_correction_source_busy') : error as Error
}

export async function decideUnderlayCorrection(input: {
  companyId: string; taskId: string; actorUserId: string; decision: UnderlayCorrectionDecision; reason: string; creditReference: string | null
}): Promise<void> {
  // Behörighet, bolag, fakturaläge och revisionsrad prövas och skrivs i samma transaktion i databasen.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_decide_billing_underlay_correction_v1', args: {
    p_company_id: string; p_task_id: string; p_actor_user_id: string; p_decision: string; p_reason: string; p_credit_reference: string | null
  }) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>
  const { error } = await rpc('gridex_decide_billing_underlay_correction_v1', { p_company_id: input.companyId, p_task_id: input.taskId,
    p_actor_user_id: input.actorUserId, p_decision: input.decision, p_reason: input.reason, p_credit_reference: input.creditReference })
  if (!error) return
  throw refused(error)
}

/** Makulerar ett outfärdat utkast, avbryter en stoppad export eller släpper ett låst pris. Databasen prövar att
 * underlaget och kunden är uppgiftens egna. Svarar om månaden nu kan räknas om. */
export async function releaseCorrectedUnderlay(input: {
  companyId: string; taskId: string; underlayId: string; actorUserId: string; action: UnderlayReleaseAction; reason: string; partnerChecked: boolean
}): Promise<{ recalculable: boolean }> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_release_corrected_underlay_v1', args: {
    p_company_id: string; p_task_id: string; p_underlay_id: string; p_actor_user_id: string; p_action: string; p_reason: string; p_partner_checked: boolean
  }) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>
  const { data, error } = await rpc('gridex_release_corrected_underlay_v1', { p_company_id: input.companyId, p_task_id: input.taskId, p_underlay_id: input.underlayId,
    p_actor_user_id: input.actorUserId, p_action: input.action, p_reason: input.reason, p_partner_checked: input.partnerChecked })
  if (error) throw refused(error)
  return { recalculable: (data as { remainingHold?: unknown } | null)?.remainingHold === null }
}
