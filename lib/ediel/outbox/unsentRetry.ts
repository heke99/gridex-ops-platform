// r4456: TR.12, TR.15, NY.53. A row that certainly has not left us is tried again by itself. The database decides
// from the send journal, counts the tries and keeps the waits inside the 30 minutes of an answer (20270120656001).
import { supabaseService } from '@/lib/supabase/service'

export type UnsentRetry = { state: 'queued' | 'failed' | 'blocked' | 'may_have_left' | 'not_owned' | 'local_policy'; connection: boolean }
const states: readonly unknown[] = ['queued', 'failed', 'blocked', 'may_have_left', 'not_owned', 'local_policy']
const pauses = [250, 1500]

/**
 * The same fault may also stop this call, so it is tried three times. When every try fails the row keeps its lease,
 * and the queue takes it back after ten minutes under the same rule.
 */
export async function retryUnsentOutboxItem(input: { companyId: string; outboxId: string; sendAttemptId: string; workerId: string; error: string }): Promise<UnsentRetry> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { data, error } = await supabaseService.rpc('gridex_retry_unsent_ediel_outbox_v1', {
        p_company_id: input.companyId, p_outbox_id: input.outboxId, p_send_attempt_id: input.sendAttemptId, p_worker_id: input.workerId, p_error: input.error,
      })
      if (error) throw error
      const result = data as { state?: unknown; connection?: unknown } | null
      if (!result || !states.includes(result.state)) throw new Error('ediel_unsent_retry_receipt_invalid')
      // A lost answer to an earlier try: the row is already settled for this attempt.
      if (attempt > 0 && result.state === 'not_owned') return { state: 'blocked', connection: false }
      return { state: result.state as UnsentRetry['state'], connection: result.connection === true }
    } catch (error) {
      if (attempt >= pauses.length) throw error
      await new Promise(resolve => setTimeout(resolve, pauses[attempt]))
    }
  }
}
