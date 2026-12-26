import { getEdielMessageById } from '@/lib/ediel/db'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { E66_FILE_TURN_MS } from '@/lib/inbound-mail/continueE66PointDelivery'
import { failureReason } from '@/lib/inbound-mail/recordE66Failure'
import { supabaseService } from '@/lib/supabase/service'
import { getTenantOperationDecision, type TenantOperation } from '@/lib/tenant/operationPolicy'

type Environment = 'test' | 'production'

/**
 * NY.53, NY.58, NY.68: a prescribed reply follows the same rule as every other
 * reply and is sent whatever the status of the company is. A deleted test
 * company and an unknown status are refused. This is the only place that
 * decides it, and only stored replies to a received E66 ever reach it.
 */
const REPLY_OPERATION: TenantOperation = 'ediel.response.send'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Transport step for replies that the E66 qualification has drafted and
 * finalized. It uses the ordinary outbox, so every check before sending still
 * applies. A reply that may not be sent stays a draft, gets a case in its own
 * company and is tried again. Files received before the step existed are never
 * returned by the database.
 */
export async function queueDraftedE66Replies(input: {
  environment: Environment; mailboxIds: string[]; companyId: string | null; actorUserId: string
}, contrlOnly = false, deadline = Infinity): Promise<string[]> {
  // A queue turn gets at most the same time as one file. Leave unfinished
  // drafts untouched for the next turn, including after the last round.
  const until = Math.min(deadline, Date.now() + E66_FILE_TURN_MS)
  if (Date.now() >= until) return []
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_pending_e66_replies_v1' | 'gridex_record_e66_reply_transport_v1', args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_pending_e66_replies_v1', {
    p_environment: input.environment, p_mailboxes: input.mailboxIds, p_company: input.companyId,
    p_actor: input.actorUserId, p_limit: 100,
  })
  if (error) throw new Error(`e66_reply_transport_read_failed:${error.message}`)
  if (!Array.isArray(data)) throw new Error('e66_reply_transport_read_invalid')

  const errors: string[] = []
  // CONTRL comes first for each file. If it stops, the other replies of the file wait.
  const waiting = new Set<string>()
  for (const row of data as { replyId: unknown; sourceId: unknown; companyId: unknown; family: unknown; contrlMissing: unknown }[]) {
    if (Date.now() >= until) break
    const { replyId, sourceId, companyId } = row
    if (typeof replyId !== 'string' || !uuid.test(replyId) || typeof sourceId !== 'string' || !uuid.test(sourceId) ||
        typeof companyId !== 'string' || !uuid.test(companyId) || (input.companyId && companyId !== input.companyId)) {
      throw new Error('e66_reply_transport_read_invalid')
    }
    if (waiting.has(sourceId) || (contrlOnly && row.family !== 'CONTRL')) continue
    let reason: string | null = null
    try {
      const decision = await getTenantOperationDecision(companyId, REPLY_OPERATION)
      if (row.contrlMissing !== false) reason = 'contrl_missing'
      else if (!decision.allowed) reason = `send_not_allowed:${decision.reason_code}`
      else {
        const message = await getEdielMessageById(replyId, { companyId })
        if (!message || message.company_id !== companyId || message.environment !== input.environment ||
            message.direction !== 'outbound' || !isPrescribedEdielResponse(message) || message.related_message_id !== sourceId) {
          throw new Error('e66_reply_transport_scope_invalid')
        }
        // The key is the reply itself: a second worker finds the same row.
        await createOutboxItem({
          actorUserId: input.actorUserId, message, sourceMessageId: sourceId, status: 'queued', queueOnlyIfInserted: true,
          payload: { createdBy: 'e66_reply_transport', ackFamily: message.message_family, outcome: message.ack_outcome, sourceMessageId: sourceId },
        })
      }
    } catch (cause) {
      reason = `queue_failed:${failureReason(cause)}`
      errors.push(`e66-reply ${replyId}: ${failureReason(cause)}`)
    }
    if (reason) waiting.add(sourceId)
    const recorded = await rpc('gridex_record_e66_reply_transport_v1', {
      p_company: companyId, p_reply: replyId, p_actor: input.actorUserId, p_reason: reason,
    })
    if (recorded.error) errors.push(`e66-reply ${replyId}: ${recorded.error.message}`)
  }
  return errors
}
