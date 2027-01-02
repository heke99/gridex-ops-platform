import { FIRST_MAIL_HOLD } from '@/lib/email/firstMailApproval'

export type SignatureRequestDelivery =
  | 'queued' | 'processing' | 'sent' | 'delivered' | 'failed'
  | 'delivery_uncertain' | 'cancelled' | 'blocked' | 'complained'
  | 'unknown' | 'unavailable' | 'awaiting_approval'

export type TransportStatus = {
  status: string | null
  provider_message_id: string | null
  sent_at: string | null
  delivered_at?: string | null
  bounced_at?: string | null
  complained_at?: string | null
  failed_at?: string | null
  blocked_reason?: string | null
}

function hasReceipt(row: TransportStatus, at: string | null | undefined) {
  return Boolean(row.provider_message_id?.trim() && at && Number.isFinite(Date.parse(at)))
}

function communicationOutcome(log: TransportStatus): SignatureRequestDelivery {
  switch (log.status) {
    case 'sent':
      return hasReceipt(log, log.sent_at) ? 'sent' : 'unknown'
    case 'delivered':
      return hasReceipt(log, log.delivered_at) ? 'delivered' : 'unknown'
    case 'complained':
      return log.provider_message_id?.trim() ? 'complained' : 'unknown'
    case 'failed':
    case 'bounced':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    case 'skipped':
    case 'blocked':
      return 'blocked'
    default:
      return 'unknown'
  }
}

export function deliveryOutcome(log: TransportStatus, queue: TransportStatus | undefined): SignatureRequestDelivery {
  const reported = communicationOutcome(log)
  const failed = log.bounced_at || log.failed_at || log.complained_at
  if (failed && !['failed', 'complained'].includes(reported)) return 'unknown'
  if (log.delivered_at && reported === 'sent') return 'unknown'
  if (!queue) return reported
  const matching = Boolean(log.provider_message_id?.trim() && log.provider_message_id === queue.provider_message_id)
  if (log.provider_message_id && queue.provider_message_id && !matching) return 'unknown'
  // Only a matching provider event can resolve an interrupted queue update.
  if (queue.status === 'delivery_uncertain' || queue.status === 'sent') {
    if (matching && (reported === 'delivered' || reported === 'failed' || reported === 'complained')) return reported
    if (queue.status === 'delivery_uncertain') return 'delivery_uncertain'
    // The local queue receipt may precede the log projection. A cancelled,
    // blocked, skipped or otherwise contradictory log is never a success.
    if (!hasReceipt(queue, queue.sent_at)) return 'unknown'
    if (log.status === 'queued' && !log.provider_message_id && !log.sent_at && !log.delivered_at) return 'sent'
    if (matching && reported === 'sent' && log.sent_at && queue.sent_at &&
        Date.parse(log.sent_at) === Date.parse(queue.sent_at)) return 'sent'
    return 'unknown'
  }
  if (log.provider_message_id || queue.provider_message_id || log.sent_at || queue.sent_at ||
      log.delivered_at || log.status === 'sent' || log.status === 'delivered') return 'unknown'
  if (log.status === 'blocked' || log.status === 'skipped' || log.status === 'cancelled' || reported === 'failed') return reported
  if (log.status !== 'queued') return 'unknown'
  switch (queue.status) {
    case 'queued':
    case 'processing':
    case 'failed':
    case 'cancelled':
      return queue.status
    case 'blocked_tenant_state':
      return queue.blocked_reason === FIRST_MAIL_HOLD ? 'awaiting_approval' : 'blocked'
    default:
      return 'unknown'
  }
}
