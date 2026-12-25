// r4456: 13.1, NY.48, NY.49, NY.52, KQ7
import { createHash } from 'node:crypto'
import { getEdielMessageById } from '@/lib/ediel/db'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { receivedAreaDecisions } from './receivedArea'

type Work = {
  company_id: string; environment: 'test' | 'production'; id: string; message_id: string
  token: string; payload_hash: string; answered: boolean
}

async function retry(row: Work, actorUserId: string) {
  // A prior run may have committed the APERAK but lost the response before closing KQ7.
  if (row.answered) return
  const message = await getEdielMessageById(row.message_id, { companyId: row.company_id })
  if (!message?.raw_payload || message.id !== row.message_id || message.company_id !== row.company_id
    || message.environment !== row.environment || message.status === 'cancelled'
    || createHash('sha256').update(message.raw_payload).digest('hex') !== row.payload_hash) {
    throw new Error('last_resort_area_source_changed')
  }
  const areas = await receivedAreaDecisions(message)
  if (!areas.length || areas.some(area => area.decision === 'pending')) return
  // The normal inbound owner re-reads the original, routing, dates and each area's evidence.
  const { processInboundEdielMessage } = await import('@/lib/ediel/flows/inboundProcessing')
  await processInboundEdielMessage({ actorUserId, edielMessageId: message.id })
}

export async function sweepHeldAreaReplies(actorUserId: string) {
  const { data, error } = await reviewRpc('gridex_claim_area_replies_v1', { p_actor_user_id: actorUserId })
  if (error || !Array.isArray(data)) throw new Error('last_resort_area_retry_unavailable')
  const result = { checked: 0, closed: 0, failed: 0 }
  for (const row of data as Work[]) {
    result.checked++
    try {
      try {
        await retry(row, actorUserId)
      } finally {
        const finish = await reviewRpc('gridex_finish_area_reply_v1', { p_company_id: row.company_id, p_actor_user_id: actorUserId,
          p_review_id: row.id, p_message_id: row.message_id, p_token: row.token })
        if (finish.error || typeof finish.data !== 'boolean') throw new Error('last_resort_area_retry_finish_failed')
        if (finish.data) result.closed++
      }
    } catch { result.failed++ }
  }
  return result
}
