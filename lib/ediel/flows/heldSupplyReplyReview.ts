// KQ7, NY.44: ett leveransslut (Z05) som inte kan kopplas till en bekräftad leverans hålls utan svar.
// Rätt svar är inte givet, så inget skickas eller avvisas här. Handläggaren får ett larm med det som
// inte stämmer och den tid då svaret senast ska vara skickat.
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import type { SupplyObjectPartition } from '@/lib/ediel/flows/supplyMarketTransition'
import type { ProdatApplicationObjectValidation } from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import { recordRuleReview, reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import type { EdielMessageRow } from '@/lib/ediel/types'

type Input = {
  actorUserId: string
  message: Pick<EdielMessageRow, 'id' | 'company_id' | 'environment' | 'message_code' | 'message_received_at'>
  partition: readonly SupplyObjectPartition[] | null
  rolledBackApplication?: ProdatApplicationObjectValidation
  rejectionWaits: boolean
}

// Efter en återställd transaktion saknas verkställighetens förteckning.
// Enbart de egna redan godkända objekten i samma granskning behöver larm.
function afterRollback(application?: ProdatApplicationObjectValidation): SupplyObjectPartition[] {
  if (application?.headerDecision !== 'accepted') return []
  return application.objects.filter(entry => entry.applicationDecision === 'accepted')
    .map(({ messageIndex, messageReference, objectId, identityAgency, registers }) => ({
      object: { messageIndex, messageReference, objectId, identityAgency, registers },
      disposition: 'held', reason: 'supply_source_apply_rolled_back',
    }))
}

/** Felet syns på meddelandet och i kontrolltornet. Det stoppar aldrig mottagningen eller andra svar. */
async function reportFailure(input: Input, part: 'reply_alarm' | 'reply_alarm_facts', segmentIndex: number | null) {
  try {
    await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: input.message.id, eventType: 'manual_note', eventStatus: 'error',
      message: part === 'reply_alarm'
        ? 'Beskedet är inte besvarat och larmet till handläggaren kunde inte sparas. Kontrollera beskedet och svara nätföretaget i tid.'
        : 'Det gick inte att ta reda på vad som inte stämmer i beskedet. Larmet är sparat utan den uppgiften.',
      payload: { part, segmentIndex } })
  } catch { console.error('ediel_held_supply_reply_failure_not_recorded', { part, edielMessageId: input.message.id }) }
}

/** Ett larm per anläggning. Samma meddelande en gång till ger inget nytt larm. Kastar aldrig. */
export async function recordHeldSupplyReplies(input: Input): Promise<number> {
  const { message } = input, companyId = message.company_id
  if (!companyId || message.message_code !== 'Z05') return 0
  let saved = 0
  for (const entry of input.partition ?? afterRollback(input.rolledBackApplication)) {
    // Ett avvisat objekt får sitt eget negativa svar. Övriga hållna avslut,
    // även återtagna avslut (Z05C), behöver en handläggare före KQ7.
    if (entry.disposition !== 'held' || entry.reason === 'own_application_not_accepted') continue
    const segmentIndex = entry.object.registers[0]?.segmentIndex ?? null
    try {
      const received = new Date(message.message_received_at ?? '')
      const dueAt = Number.isFinite(received.getTime()) ? new Date(received.getTime() + edielAckDeadlineMinutesAt(received) * 60_000).toISOString() : null
      let facts: { deviations?: unknown, meteringPointId?: unknown } = {}
      try {
        const { data, error } = await reviewRpc('gridex_ediel_held_supply_deviations_v1', { p_company_id: companyId, p_message_id: message.id, p_object: entry.object })
        if (error) throw error
        facts = (data ?? {}) as typeof facts
      } catch { await reportFailure(input, 'reply_alarm_facts', segmentIndex) }
      await recordRuleReview(companyId, input.actorUserId, {
        environment: message.environment, ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: `${message.id}:${segmentIndex}`,
        meteringPointId: typeof facts.meteringPointId === 'string' ? facts.meteringPointId : null, status: 'action_required', dueAt,
        inputRefs: { edielMessageId: message.id, segmentIndex, messageCode: 'Z05', heldReason: entry.reason,
          deviations: Array.isArray(facts.deviations) ? facts.deviations : [], rejectionWaits: input.rejectionWaits },
        outcome: { result: 'held_reply_unanswered' },
      })
      saved += 1
    } catch { await reportFailure(input, 'reply_alarm', segmentIndex) }
  }
  return saved
}

/** NY.48: ett Z04A som väntar på ett områdesbesked. Samma larm och frist som ett hållet Z05. Kastar aldrig. */
export async function recordHeldAreaReplies(input: Omit<Input, 'partition'>): Promise<number> {
  const { message } = input, companyId = message.company_id
  if (!companyId || message.message_code !== 'Z04') return 0
  try {
    const received = new Date(message.message_received_at ?? '')
    await recordRuleReview(companyId, input.actorUserId, {
      environment: message.environment, ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: `${message.id}:area`, meteringPointId: null,
      status: 'action_required',
      dueAt: Number.isFinite(received.getTime()) ? new Date(received.getTime() + edielAckDeadlineMinutesAt(received) * 60_000).toISOString() : null,
      inputRefs: { edielMessageId: message.id, messageCode: 'Z04', heldReason: 'last_resort_area_undecided', deviations: ['areaDecision'],
        rejectionWaits: input.rejectionWaits },
      outcome: { result: 'held_area_reply' },
    })
    return 1
  } catch { await reportFailure({ ...input, partition: null }, 'reply_alarm', null); return 0 }
}
