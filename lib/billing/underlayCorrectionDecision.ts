import { supabaseService } from '@/lib/supabase/service'

export const UNDERLAY_CORRECTION_TASK_TYPE = 'billing_underlay_correction_review'
export type UnderlayCorrectionDecision = 'invoice_stands' | 'credited'
type CorrectionTask = { task_type: string; status: string; metadata?: Record<string, unknown> | null }

/** Uppgiften gäller ett fakturerat, exporterat eller låst underlag och avgörs av en persons beslut. */
export function needsUnderlayCorrectionDecision(task: CorrectionTask): boolean {
  return task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) &&
    ['invoiced', 'exported', 'locked'].includes(String(task.metadata?.reason)) && !task.metadata?.decision
}

/** Sidan visar bara dessa besked; adressfältet bär koden, aldrig texten. */
export const UNDERLAY_DECISION_MESSAGES: Readonly<Record<string, string>> = {
  invoice_stands: 'Fakturan står fast. Den rättade uppgiften är avgjord.',
  credited: 'Fakturan är registrerad som krediterad. Beräkna månadens underlag på nytt.',
  billing_correction_decision_invalid: 'Ange en motivering på minst fem tecken. Vid kreditering krävs också kreditfakturans nummer.',
  billing_correction_decision_forbidden: 'Du saknar behörighet att besluta om fakturaunderlag i bolaget.',
  billing_correction_task_not_found: 'Uppgiften hittades inte i bolaget.',
  billing_correction_already_decided: 'Uppgiften är redan avgjord. Ladda om sidan.',
  billing_correction_decision_not_applicable: 'Uppgiften kan inte avgöras med ett fakturabeslut. Ladda om sidan.',
  billing_correction_invoice_not_issued: 'Fakturan är inte utfärdad än. Ett utkast med den gamla mängden kan varken stå fast eller krediteras.',
}
export class UnderlayCorrectionRefused extends Error {
  constructor(readonly code: string) { super(UNDERLAY_DECISION_MESSAGES[code]) }
}

export async function decideUnderlayCorrection(input: {
  companyId: string; taskId: string; actorUserId: string; decision: UnderlayCorrectionDecision; reason: string; creditReference: string | null
}): Promise<void> {
  // Behörighet, bolag, fakturaläge och revisionsrad prövas och skrivs i samma transaktion i databasen.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_decide_billing_underlay_correction_v1', args: {
    p_company_id: string; p_task_id: string; p_actor_user_id: string; p_decision: string; p_reason: string; p_credit_reference: string | null
  }) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { error } = await rpc('gridex_decide_billing_underlay_correction_v1', { p_company_id: input.companyId, p_task_id: input.taskId,
    p_actor_user_id: input.actorUserId, p_decision: input.decision, p_reason: input.reason, p_credit_reference: input.creditReference })
  if (!error) return
  throw Object.hasOwn(UNDERLAY_DECISION_MESSAGES, error.message) ? new UnderlayCorrectionRefused(error.message) : error
}
