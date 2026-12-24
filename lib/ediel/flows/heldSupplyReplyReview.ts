// KQ7, NY.44: ett leveransslut (Z05) som inte kan kopplas till en bekräftad leverans hålls utan svar.
// Rätt svar är inte givet, så inget skickas eller avvisas här. Handläggaren får ett larm med det som
// inte stämmer och den tid då svaret senast ska vara skickat.
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import type { SupplyObjectPartition } from '@/lib/ediel/flows/supplyMarketTransition'
import { recordRuleReview } from '@/lib/ediel/reviews/ruleReviewStore'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** Ett larm per anläggning. Samma meddelande en gång till ger inget nytt larm. */
export async function recordHeldSupplyReplies(input: {
  actorUserId: string
  message: Pick<EdielMessageRow, 'id' | 'company_id' | 'environment' | 'message_code' | 'message_received_at'>
  partition: readonly SupplyObjectPartition[] | null
  rejectionWaits: boolean
}): Promise<number> {
  const { message } = input, companyId = message.company_id
  if (!companyId || message.message_code !== 'Z05') return 0
  const held = (input.partition ?? []).filter(entry => entry.disposition === 'held' && entry.reason === 'z05_accepted_relationship_baseline_required')
  const received = new Date(message.message_received_at ?? '')
  const dueAt = Number.isFinite(received.getTime()) ? new Date(received.getTime() + edielAckDeadlineMinutesAt(received) * 60_000).toISOString() : null
  for (const { object } of held) {
    let points: { id: string }[] = []
    if (object.objectId) {
      const { data, error } = await tenantSelect(companyId, 'metering_points', 'id').eq('ediel_metering_point_id', object.objectId).limit(2)
      if (error) throw error
      points = (data ?? []) as unknown as { id: string }[]
    }
    await recordRuleReview(companyId, input.actorUserId, {
      environment: message.environment, ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: `${message.id}:${object.registers[0].segmentIndex}`,
      meteringPointId: points.length === 1 ? points[0].id : null, status: 'action_required',
      dueAt,
      inputRefs: { edielMessageId: message.id, segmentIndex: object.registers[0].segmentIndex, messageCode: 'Z05', heldReason: 'z05_accepted_relationship_baseline_required',
        deviations: [points.length ? 'supply' : 'meteringPoint'], rejectionWaits: input.rejectionWaits },
      outcome: { result: 'held_reply_unanswered' },
    })
  }
  return held.length
}
