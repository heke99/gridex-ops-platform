import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { noteEdielOutboxBatch } from './batchJournal'

/** Endast före transport, eller efter att journalen bekräftat att ingen transport påbörjats.
 * Båda räknarna höjdes när raden togs. Lämna aldrig tillbaka en annan arbetares rad. */
export async function releasePausedEdielClaim(input: {
  companyId: string
  outboxId: string
  attemptId: string | null
  workerId: string
  attempts: unknown
  sendAttemptCount: unknown
  runId?: string
}) {
  const { attempts, sendAttemptCount, attemptId, workerId, outboxId } = input
  if (!attemptId || typeof attempts !== 'number' || typeof sendAttemptCount !== 'number'
    || !Number.isSafeInteger(attempts) || !Number.isSafeInteger(sendAttemptCount) || attempts < 1 || sendAttemptCount < 1) {
    throw new Error('ediel_pause_claim_invalid')
  }
  const { data, error } = await (tenantDb(input.companyId).from('ediel_outbox').update({
    status: 'queued', locked_at: null, locked_by: null, current_send_attempt_id: null,
    attempts: attempts - 1, send_attempt_count: sendAttemptCount - 1, updated_at: new Date().toISOString(),
  }) as ReturnType<ReturnType<typeof supabaseService.from>['update']>)
    .eq('id', outboxId).eq('status', 'sending').eq('locked_by', workerId).eq('current_send_attempt_id', attemptId)
    .eq('attempts', attempts).eq('send_attempt_count', sendAttemptCount).is('sent_at', null)
    .select('id').maybeSingle()
  if (error) throw error
  if (!data) throw new Error('ediel_outbox_unsent_release_claim_lost')
  if (input.runId) await noteEdielOutboxBatch(input.runId, {
    kind: 'outcome', outboxId, attemptId, workerId, status: 'released_unstarted',
  })
  return { status: 'blocked' as const, messageId: null, error: 'platform_outbound_paused', releasedForPause: true as const }
}
