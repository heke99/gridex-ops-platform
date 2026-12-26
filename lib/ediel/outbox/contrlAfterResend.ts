// r4456: NY.03
// Samma fil sändes igen när motparten saknade den. Kommer den första filen ändå fram avvisar mottagaren den andra med
// nekande CONTRL, eftersom referensen redan är använd. Då är inget avvisat förrän en person har avgjort svaret.
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const CONTRL_AFTER_RESEND = 'ediel_contrl_after_resend'
export type ContrlDecision = 'first_received' | 'rejected'
export type ContrlAfterResend = {
  ackMessageId: string; originalMessageId: string; outboxId: string; sendAttemptId: string | null
  context: Record<string, unknown>; decision: { outcome: ContrlDecision; note: string } | null
  /** Beslutet om avvisning är sparat men meddelandet eller en följdåtgärd återstår. */
  unfinished: boolean
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown) => typeof value === 'string' ? value : null
const rpc = (name: string, args: Record<string, unknown>) =>
  (supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>)(name, args)

function readCase(row: unknown): ContrlAfterResend | null {
  const { ediel_message_id: ackMessageId, payload } = record(row), data = record(payload), decision = record(data.decision)
  const originalMessageId = text(data.originalMessageId), outboxId = text(data.outboxId)
  if (typeof ackMessageId !== 'string' || !originalMessageId || !outboxId) return null
  const outcome = decision.outcome === 'first_received' || decision.outcome === 'rejected' ? decision.outcome : null
  return { ackMessageId, originalMessageId, outboxId, sendAttemptId: text(data.sendAttemptId), context: record(data.context), decision: outcome ? { outcome, note: text(decision.note) ?? '' } : null, unfinished: false }
}

/** De nekande svar som väntar eller är avgjorda för en rad i utkorgen, nyast först. */
export async function readContrlAfterResend(input: { companyId: string; outboxId: string }): Promise<ContrlAfterResend[]> {
  const { data, error } = await tenantSelect(input.companyId, 'ediel_manual_review_items', 'ediel_message_id,payload')
    .eq('issue_type', CONTRL_AFTER_RESEND).contains('payload', { outboxId: input.outboxId }).order('created_at', { ascending: false }).limit(20)
  if (error) throw error
  const items = (Array.isArray(data) ? data : []).map(readCase).filter((item): item is ContrlAfterResend => item !== null)
  const rejected = items.filter(item => item.decision?.outcome === 'rejected')
  if (rejected.length === 0) return items
  const messages = await tenantSelect(input.companyId, 'ediel_messages', 'id,direction,message_family,status,contrl_status,related_message_id,outbound_request_id,message_code,original_message_id,validation_report')
    .in('id', rejected.flatMap(item => [item.originalMessageId, item.ackMessageId]))
  if (messages.error) throw messages.error
  const byId = new Map((messages.data ?? []).map(record).map(row => [row.id, row]))
  const stored = rejected.filter(item => !item.context.outboundMatch)
  const events = new Set<string>()
  if (stored.length) {
    const result = await tenantSelect(input.companyId, 'ediel_message_events', 'ediel_message_id,payload')
      .eq('event_type', 'contrl_received').in('ediel_message_id', stored.map(item => item.ackMessageId))
    if (result.error) throw result.error
    for (const event of (result.data ?? []).map(record)) {
      events.add(`${event.ediel_message_id}:${record(event.payload).sourceEdielMessageId}`)
    }
  }
  const requestIds = stored.flatMap(item => {
    const id = byId.get(item.originalMessageId)?.outbound_request_id
    return typeof id === 'string' ? [id] : []
  })
  const appliedRequests = new Map<string, string>()
  if (requestIds.length) {
    const result = await tenantSelect(input.companyId, 'outbound_requests', 'id,response_payload').in('id', requestIds).eq('status', 'failed')
    if (result.error) throw result.error
    for (const row of (result.data ?? []).map(record)) {
      const ack = record(row.response_payload)
      if (typeof row.id === 'string' && ack.inboundAckFamily === 'CONTRL' && ack.inboundAckOutcome === 'negative'
        && typeof ack.inboundAckMessageId === 'string') appliedRequests.set(row.id, ack.inboundAckMessageId)
    }
  }
  const cancellations = rejected.filter(item => {
    const source = byId.get(item.originalMessageId)
    return source?.message_code === 'Z03' && source.original_message_id
  })
  const pending = cancellations.length
    ? await (await import('@/lib/customer-cases/db')).pendingDecidedContrlCancellations(input.companyId, cancellations.map(item => item.originalMessageId))
    : null
  function applied(item: ContrlAfterResend) {
    const original = byId.get(item.originalMessageId)
    if (original?.direction !== 'outbound' || pending?.get(item.originalMessageId)?.ackId === item.ackMessageId) return false
    // Mejlvägen länkar från fil till svar. Den lagrade kvittensvägen länkar i andra riktningen.
    if (item.context.outboundMatch) return original.contrl_status === 'rejected' && original.related_message_id === item.ackMessageId
    const ack = byId.get(item.ackMessageId)
    const requestId = text(original.outbound_request_id)
    const report = record(ack?.validation_report)
    return (!requestId || appliedRequests.get(requestId) === item.ackMessageId)
      && original.status === 'failed' && original.contrl_status === 'failed'
      && ack?.direction === 'inbound' && ack.message_family === 'CONTRL' && ack.related_message_id === item.originalMessageId
      && ack.status === 'failed' && ack.outbound_request_id === original.outbound_request_id
      && report.wholeSourceRejected === true && report.matchedOutboundEdielMessageId === item.originalMessageId && report.ackOutcome === 'negative'
      && events.has(`${item.ackMessageId}:${item.originalMessageId}`)
  }
  return items.map(item => ({ ...item, unfinished: item.decision?.outcome === 'rejected' && !applied(item) }))
}

const TEXT = {
  contrl_first_received: 'Beslutet är sparat. Den första filen togs emot, så inget är avvisat.',
  contrl_rejected: 'Beslutet är sparat. Meddelandet är avvisat av motparten.',
  ediel_contrl_decision_forbidden: 'Du saknar rätt att avgöra svaret i bolaget.',
  ediel_contrl_decision_invalid: 'Välj ett besked och skriv vad motparten sa, minst tre tecken.',
  ediel_contrl_decision_not_found: 'Det finns inget svar att avgöra.',
  ediel_contrl_decision_made: 'Svaret är redan avgjort på ett annat sätt.',
  ediel_contrl_decision_failed: 'Beslutet kunde inte slutföras. Försök igen.',
} as const
export type ContrlDecisionCode = keyof typeof TEXT
const isCode = (value: string): value is ContrlDecisionCode => Object.hasOwn(TEXT, value)
export const contrlDecisionFeedback = (code: string | null): string | null => code && isCode(code) ? TEXT[code] : null

/** Sparar beslutet. Bara ett beslut om avvisning får verkan på meddelandet och det som hör till. */
export async function decideContrlAfterResend(input: { companyId: string; ackMessageId: string; actorUserId: string; outcome: ContrlDecision; note: string }): Promise<ContrlDecisionCode> {
  const { data, error } = await rpc('gridex_decide_contrl_after_resend_v1', {
    p_company_id: input.companyId, p_ack_message_id: input.ackMessageId, p_actor_user_id: input.actorUserId, p_outcome: input.outcome, p_note: input.note,
  })
  if (error) return error.message && isCode(error.message) ? error.message : 'ediel_contrl_decision_failed'
  if (input.outcome === 'first_received') return 'contrl_first_received'
  const context = record(record(data).context), originalMessageId = text(record(data).originalMessageId)
  if (!originalMessageId) return 'ediel_contrl_decision_failed'
  if (context.outboundMatch) {
    const { applyDecidedContrlRejection } = await import('@/lib/inbound-mail/canonicalInboundAckStatusUpdater')
    const applied = await applyDecidedContrlRejection({ companyId: input.companyId, ackMessageId: input.ackMessageId, originalMessageId, context })
    if (!applied) return 'ediel_contrl_decision_failed'
    // Fil och eventuellt annulleringsärende har redan fått verkan i samma transaktion.
    // Efter ett avbrott kan bara det här beslutets aviseringsjobb återstå.
    try {
      const { pendingDecidedContrlCancellations, finishDecidedContrlCancellation } = await import('@/lib/customer-cases/db')
      const readPending = async () => (await pendingDecidedContrlCancellations(input.companyId, [originalMessageId])).get(originalMessageId)
      const pending = await readPending()
      if (pending?.ackId === input.ackMessageId) {
        const { getEdielMessageById } = await import('@/lib/ediel/db')
        const [source, ack] = await Promise.all([originalMessageId, input.ackMessageId].map(id => getEdielMessageById(id, { companyId: input.companyId })))
        if (!source || !ack || source.message_code !== 'Z03' || !source.original_message_id
          || source.customer_id !== pending.row.customer_id || source.switch_request_id !== pending.row.supplier_switch_request_id
          || (pending.row.site_id && pending.row.site_id !== source.site_id)
          || (pending.row.metering_point_id && pending.row.metering_point_id !== source.metering_point_id)) {
          return 'ediel_contrl_decision_failed'
        }
        await finishDecidedContrlCancellation(pending.row.id, source, ack)
        if ((await readPending())?.ackId === input.ackMessageId) return 'ediel_contrl_decision_failed'
      }
    } catch {
      return 'ediel_contrl_decision_failed'
    }
  } else {
    const [{ processInboundAckMessage }, { getEdielMessageById }] = await Promise.all([import('@/lib/ediel/flows/inboundAckProcessing'), import('@/lib/ediel/db')])
    const message = await getEdielMessageById(input.ackMessageId, { companyId: input.companyId })
    if (!message) return 'ediel_contrl_decision_not_found'
    try {
      const result = await processInboundAckMessage({ actorUserId: input.actorUserId, message, decidedContrlMessageId: originalMessageId })
      if (result.sourceMessage?.id !== originalMessageId || result.outcome !== 'negative' || !result.wholeSourceRejected) return 'ediel_contrl_decision_failed'
    } catch (error) {
      const code = text(record(error).message)
      return code === 'ediel_contrl_decision_forbidden' || code === 'ediel_contrl_decision_not_found' ? code : 'ediel_contrl_decision_failed'
    }
  }
  return 'contrl_rejected'
}
