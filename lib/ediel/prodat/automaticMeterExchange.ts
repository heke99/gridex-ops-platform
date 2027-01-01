import { createEdielMessageEvent } from '@/lib/ediel/db'
import { noteFailedAnswer } from '@/lib/ediel/core/interruptedAnswers'
import { approveEdielInboundCase, type EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import { readStructuralSourceWire } from '@/lib/ediel/sources/structuralSourceWire'
import { reviewReceivedStructuralSource } from '@/lib/ediel/sources/reviewReceivedStructuralSource'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { recordInitialMeterExchange } from './initialMeterExchange'
import type { ProdatApplicationObjectValidation } from './prodatApplicationObjectValidation'

/** EL-T20. Bara ett entydigt original får gå igenom den ordinarie skrivaren.
 * En rättelse, flera objekt eller en påbörjad handläggning lämnas för granskning. */
export async function applyAutomaticMeterExchange(message: EdielMessageRow, row: EdielInboundCaseRow & { assigned_to?: string | null },
  application: ProdatApplicationObjectValidation | null | undefined, actorUserId: string): Promise<boolean> {
  const companyId = message.company_id
  if (!companyId || message.message_code !== 'Z10' || message.message_family !== 'PRODAT' || message.direction !== 'inbound'
    || !message.raw_payload || companyId !== row.company_id || message.id !== row.ediel_message_id
    || row.assigned_to || row.proposed_action?.directionConflicts || row.status !== 'pending_review' || row.reviewed_by || row.failure_reason
    || Object.keys(row.review_decision ?? {}).length || application?.headerDecision !== 'accepted'
    || application.objects.length !== 1 || application.objects[0].applicationDecision !== 'accepted') return false
  const wire = readStructuralSourceWire(message.raw_payload, application.objects[0])
  if (wire?.businessCase !== 'meter_exchange' || wire.functionCode !== '9' || !wire.oldMeterNumber
    || !wire.meterNumber || wire.meterNumber === wire.oldMeterNumber || !wire.effectiveFrom.marketMinute.endsWith('0000')) return false

  // Kontrollera åter det sparade originalet, nätägaren, mottagaren, punkten och
  // den enda styrkta leveransperioden. Samma aktör och behörigheter i båda stegen.
  const source = await reviewReceivedStructuralSource({ companyId, environment: message.environment, sourceMessageId: message.id,
    reviewerUserId: actorUserId, confirmedOriginal: true, replacesSourceMessageId: null, verifyMeterBaseline: true })
  if (source.status !== 'recorded') return false
  if (source.sourceDisposition !== 'accepted') {
    if (source.missingMeterBaseline !== true) return false
    return recordInitialMeterExchange(message, row, actorUserId)
  }

  // Kontrollerar också föregående mätare vid bytestiden. APERAK kräver skrivkvitto.
  const saved = await approveEdielInboundCase({ companyId, actorUserId, caseId: row.id,
    note: 'Automatiskt mätarbyte enligt Z10 E58. Anläggning, nätägare, leveransperiod och tidigare mätare har kontrollerats.' })
  return saved.status === 'applied'
}

export async function finishStructuralReception({ message, inboundCase, actorUserId, ackIds, hasOwnNegative, application }: {
  message: EdielMessageRow
  inboundCase: EdielInboundCaseRow | null
  actorUserId: string
  ackIds: string[]
  hasOwnNegative: boolean
  application?: ProdatApplicationObjectValidation
}) {
  if (message.message_code === 'Z10' && inboundCase?.status === 'applied') return
  const applied = !hasOwnNegative && inboundCase && message.message_code === 'Z10'
    && await applyAutomaticMeterExchange(message, inboundCase, application, actorUserId)
      .catch(error => { noteFailedAnswer(error); return false })
  await createEdielMessageEvent({
    actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: applied ? 'success' : 'warning',
    message: applied ? 'Mätarbytet har registrerats automatiskt. Svaret till nätägaren är köat.'
      : 'PRODAT-objekten har lagts i källbunden granskning. Egna slutliga svar följer deras beständiga skrivkvitton.',
    payload: {
      inboundCaseId: inboundCase?.id ?? null, createdAckMessageIds: [...new Set(ackIds)], reviewRequired: !applied,
      ...(applied ? { automaticMeterExchange: true } : {}),
      objectScopes: application?.objects.map(object => ({
        objectId: object.objectId, identityAgency: object.identityAgency,
        lineIndex: object.registers[0]?.segmentIndex, applicationDecision: object.applicationDecision,
      })) ?? [],
    },
  })
}
