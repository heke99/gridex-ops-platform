// r4456: NY.03
// En omköad rad prövas mot motpartens svar direkt före sändningen. Databasen avgör under samma lås som försöket.
import { supabaseService } from '@/lib/supabase/service'

export const REQUEUE_ANSWERED = 'ediel_requeue_answered'
/** Databasen nekade försöket före SMTP, eftersom motparten redan har svarat. */
export const isRequeueAnswered = (error: unknown): boolean => typeof error === 'object' && error !== null
  && 'code' in error && error.code === 'GX665' && 'message' in error && error.message === REQUEUE_ANSWERED

/** Raden bär märket från omkön: samma fil (requeueId) eller en kopia med ny referens (requeueOfMessageId). */
export function isRequeuedRow(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const { requeueId, requeueOfMessageId } = payload as { requeueId?: unknown; requeueOfMessageId?: unknown }
  return typeof requeueId === 'string' || typeof requeueOfMessageId === 'string'
}

const STATES = ['none', 'pending', 'requeued', 'stopped', 'not_owned'] as const
/** pending: motparten saknar filen, sänd den igen. stopped: motparten har svarat och raden är avslutad. */
export async function settleEdielRequeue(input: { companyId: string; outboxId: string; sendAttemptId: string; workerId: string }): Promise<typeof STATES[number]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: object | null }>
  const { data, error } = await rpc('gridex_settle_ediel_requeue_v1', {
    p_company_id: input.companyId, p_outbox_id: input.outboxId, p_send_attempt_id: input.sendAttemptId, p_worker_id: input.workerId,
  })
  if (error) throw error
  const state = STATES.find(value => value === data)
  if (!state) throw new Error('ediel_requeue_settlement_invalid')
  return state
}
