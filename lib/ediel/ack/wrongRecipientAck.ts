// SV.11, F01, B.Q22, R5.01, PV.01: ett PRODAT nådde rätt adress men den juridiska mottagaren
// (NAD+DO, fält 208) finns inte hos något bolag. Adressens ägare svarar då med negativt APERAK.
// Databasen fattar beslutet och äger felkoden, fältet och texten. Här byggs bara svarets bytes och
// läggs i kö. Kan svaret inte skapas ligger ärendet "Fel mottagare, svar saknas" kvar med sin frist.
import { deriveEdielAckDefaults } from '@/lib/ediel/ack'
import { readProdatCommonHeaderRejectionEvidence } from '@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority'
import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { createCanonicalAckMessage } from '@/lib/ediel/core/kernel'
import { originalAckLegalNadSegment } from '@/lib/ediel/core/originalAckPartyIdentities'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

type Decision = { status?: unknown; reason?: unknown; companyId?: unknown }
type Rpc = (name: 'ediel_decide_prodat_wrong_recipient_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** Skapar högst ett svar per original. Säker att köra om: samma beslut och samma svar återanvänds. */
export async function queueWrongRecipientAck(input: { actorUserId: string; sourceMessage: EdielMessageRow; companyId: string }): Promise<{ status: 'queued'; ackMessageId: string } | { status: 'held'; reason: string }> {
  const { actorUserId, sourceMessage, companyId } = input
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'ediel_decide_prodat_wrong_recipient_v1',
    { p_source_message_id: sourceMessage.id, p_actor_user_id: actorUserId })
  if (error) throw error
  const decision = (data ?? {}) as Decision
  if (decision.status !== 'decided') return { status: 'held', reason: String(decision.reason ?? 'wrong_recipient_undecided') }
  if (decision.companyId !== companyId || !sourceMessage.raw_payload) throw new Error('wrong_recipient_scope_mismatch')

  const { evidence } = await readProdatCommonHeaderRejectionEvidence({ companyId, environment: sourceMessage.environment, sourceMessageId: sourceMessage.id,
    expectedRawPayload: sourceMessage.raw_payload, actorUserId })
  const field = evidence.negativeField
  if (evidence.basis !== 'legal_receiver_unknown' || !field) throw new Error('wrong_recipient_basis_required')

  const wire = tokenizeEdifact(sourceMessage.raw_payload)
  const document = segmentComposite(wire.segments.find(segment => segment.tag === 'BGM'), 2, wire.una)[0]
  if (!document) return { status: 'held', reason: 'original_document_required' }
  const { transport, legalSender, legalReceiver, applicationReference } = evidence.identities
  const [senderEdielId, senderQualifier, senderSubAddress] = transport.receiverComponents
  const [receiverEdielId, receiverQualifier, receiverSubAddress] = transport.senderComponents
  const version = selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT' })
  const guide = CANONICAL_ACK_GUIDE_CONSTRAINTS.PRODAT
  const defaults = deriveEdielAckDefaults({ family: 'APERAK', code: 'APERAK' })
  const createdAt = new Date()
  const envelope = buildEdifactEnvelope({
    companyId, createdAt, testFlag: transport.testIndicator === '1' ? 1 : 0, acknowledgementRequest: defaults.requiresContrl,
    senderEdielId, senderQualifier, senderSubAddress: senderSubAddress || undefined,
    receiverEdielId, receiverQualifier, receiverSubAddress: receiverSubAddress || undefined,
    messageTypeToken: version.messageTypeToken, applicationReference,
    segments: [
      // Felet står i huvudet: hela meddelandet är avvisat och inga anläggningar räknas upp.
      `BGM+++${guide.rejectedMessageFunction}`,
      `DTM+137:${prodatNowDate203(createdAt)}:203`,
      `DTM+178:${prodatNowDate203(new Date(evidence.sourceReceivedAt))}:203`,
      `RFF+ACW:${escapeEdifactValue(document)}`,
      originalAckLegalNadSegment('FR', legalReceiver),
      originalAckLegalNadSegment('DO', legalSender),
      `ERC+${field.ercCode}::${guide.agency}`,
      `FTX+${guide.textQualifier}++${field.fieldCode}::${guide.agency}+${escapeEdifactValue(field.text)}`,
    ],
  })
  const metadata = { ackFamily: 'APERAK', ackOutcome: 'negative', sourceMessageId: sourceMessage.id, ackScope: 'message',
    generatedInterchangeReference: envelope.interchangeReference, generatedMessageReference: envelope.messageReference }
  const ack = await createCanonicalAckMessage({ actorUserId, sourceMessage, ackFamily: 'APERAK', outcome: 'negative', draft: {
    actorUserId, companyId, direction: 'outbound', messageStandard: 'edifact', messageFamily: 'APERAK', messageCode: 'APERAK', messageVersion: version.selectedVersion,
    processType: 'ack', environment: sourceMessage.environment, testFlag: transport.testIndicator === '1' ? 1 : 0, status: 'draft', transportType: 'smtp', mimeType: 'application/edifact',
    fileName: `${envelope.interchangeReference}.edi`, rawPayload: envelope.raw, parsedPayload: metadata, validationReport: { ...metadata, generatedBy: 'wrongRecipientAck' },
    interchangeReference: envelope.interchangeReference, relatedMessageId: sourceMessage.id, requiresContrl: defaults.requiresContrl, requiresAperak: defaults.requiresAperak,
    contrlStatus: defaults.contrlStatus, aperakStatus: defaults.aperakStatus, utiltsErrStatus: defaults.utiltsErrStatus, ackOutcome: 'negative',
    syntaxCheckStatus: 'not_checked', functionalCheckStatus: 'failed', messageCreatedAt: createdAt.toISOString(),
  } })
  await createOutboxItem({ actorUserId, message: ack, sourceMessageId: sourceMessage.id, status: 'queued', queueOnlyIfInserted: true,
    payload: { createdBy: 'wrong_recipient_ack', ackFamily: 'APERAK', outcome: 'negative', sourceMessageId: sourceMessage.id } })
  return { status: 'queued', ackMessageId: ack.id }
}

/** Mottagningens anrop. Ett svar som inte kunde skapas får aldrig stoppa mottagningen: det syns i
 * händelseloggen och ärendet ligger kvar öppet med sin frist. */
export async function answerWrongRecipient(input: { actorUserId: string; sourceMessage: EdielMessageRow; companyId: string }): Promise<void> {
  let reason: string
  try {
    const result = await queueWrongRecipientAck(input)
    if (result.status === 'queued') return
    reason = result.reason
  } catch (error) {
    reason = error && typeof error === 'object' && 'message' in error ? String(error.message).slice(0, 300) : 'okänt fel'
  }
  await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: input.sourceMessage.id, eventType: 'manual_note', eventStatus: 'warning',
    message: `APERAK skapades inte: ${reason}`, payload: { ackFamily: 'APERAK', disposition: 'wrong_recipient', sourceMessageId: input.sourceMessage.id, reason } })
}
