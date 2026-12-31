// SV.11, F01, B.Q22, R5.01, PV.01: ett PRODAT nådde rätt adress men den juridiska mottagaren
// (NAD+DO, fält 208) finns inte hos något bolag. Adressens ägare svarar då med negativt APERAK.
// Databasen fattar beslutet och äger felkoden, fältet och texten. Här byggs bara svarets bytes och
// läggs i kö. Kan svaret inte skapas ligger ärendet "Fel mottagare, svar saknas" kvar med sin frist.
import { deriveEdielAckDefaults } from '@/lib/ediel/ack'
import { readProdatCommonHeaderNegativeAckRoute } from '@/lib/ediel/ack/prodatCommonHeaderNegativeAckRoute'
import { commonHeaderReplyApplicationReference, readProdatCommonHeaderRejectionEvidence, type ProdatCommonHeaderRejectionEvidence } from '@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority'
import { readPhysicalAckSourceCorrelation } from '@/lib/ediel/ack/sourceCorrelation'
import { requireEdielTechnicalSyntaxAckEvidence } from '@/lib/ediel/ack/technicalSyntaxAuthority'
import { readProtectedOutboundAckReplay } from '@/lib/ediel/core/ackPolicy'
import { persistAtomicOutboundAck } from '@/lib/ediel/core/atomicAckPersistence'
import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { originalAckLegalNadSegment } from '@/lib/ediel/core/originalAckPartyIdentities'
import { buildCanonicalAckReferences } from '@/lib/ediel/core/referenceRegistry'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { validateRulebookMessageWithRegistry } from '@/lib/ediel/rulebook/validator'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import type { CreateEdielMessageInput, EdielMessageRow } from '@/lib/ediel/types'
import { SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { supabaseService } from '@/lib/supabase/service'

type WrongRecipientInput = { actorUserId: string; sourceMessage: EdielMessageRow; companyId: string; checkTime?: () => void }
type Decision = { status?: unknown; reason?: unknown; companyId?: unknown }
type Rpc = (name: 'ediel_decide_prodat_wrong_recipient_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** Sparar svaret genom samma spärrar som kvittensmotorn: behörighet, originalets syntaxbeslut, rutt, regelkontroll
 * och den atomära lagringen, som ger högst ett svar per original. Kvittensmotorn tar bara original med bolag. */
async function persistWrongRecipientAck(input: WrongRecipientInput & { draft: CreateEdielMessageInput; evidence: ProdatCommonHeaderRejectionEvidence }): Promise<EdielMessageRow> {
  const { draft, evidence, sourceMessage, companyId, actorUserId, checkTime } = input
  const environment = sourceMessage.environment
  checkTime?.()
  await assertEdielTenantActor(environment === 'test' ? { companyId, actorUserId, permissionAnyOf: ['communication.write', 'ediel_testing.write'] } : { companyId, actorUserId, permission: 'communication.write' })
  const physical = readPhysicalAckSourceCorrelation({ id: 'prospective-ack', company_id: companyId, environment, direction: 'outbound', message_family: 'APERAK', raw_payload: draft.rawPayload ?? null }, sourceMessage)
  if (physical.classification.outcome !== 'negative' || physical.scope === 'transaction' || physical.scope === 'object') throw new Error('wrong_recipient_ack_scope_mismatch')
  const scope = { companyId, environment, actorUserId, sourceMessage, ackFamily: 'APERAK' as const, sequenceField: null, sequenceValue: null }
  const replay = () => readProtectedOutboundAckReplay({ ...scope, requestedRawPayload: draft.rawPayload })
  checkTime?.()
  const existing = await replay()
  if (existing) return existing

  checkTime?.()
  const syntax = await requireEdielTechnicalSyntaxAckEvidence(companyId, sourceMessage.id, { actorUserId, phase: 'prepare' })
  const { transport } = evidence.identities
  if (syntax.environment !== environment || syntax.sourceHash !== evidence.sourceHash || syntax.syntaxAssessmentId !== evidence.syntaxAssessmentId || syntax.syntaxDecision !== 'accepted'
    || syntax.originalUNB.interchangeReference !== transport.interchangeReference || syntax.originalUNB.applicationReference !== (evidence.identities.applicationReference ?? '')
    || JSON.stringify(syntax.originalUNB.sender) !== JSON.stringify(transport.senderComponents) || JSON.stringify(syntax.originalUNB.receiver) !== JSON.stringify(transport.receiverComponents)) {
    throw new Error('wrong_recipient_technical_source_mismatch')
  }
  checkTime?.()
  const route = await readProdatCommonHeaderNegativeAckRoute({ evidence, technicalEvidence: syntax, actorUserId, checkTime })
  checkTime?.()
  const message: CreateEdielMessageInput = { ...draft, ...buildCanonicalAckReferences({ sourceMessage, ackFamily: 'APERAK' }), actorUserId, companyId, environment,
    communicationRouteId: route.route.id, routeProfileId: route.routeRuntime.route_profile_id, senderEdielId: route.senderEdielId, senderSubAddress: route.senderSubAddress, senderEmail: route.senderEmail,
    receiverEdielId: route.receiverEdielId, receiverSubAddress: route.receiverSubAddress, receiverEmail: route.receiverEmail, mailbox: route.mailbox,
    applicationReference: commonHeaderReplyApplicationReference(evidence), sourceOperationId: `ediel_ack:${sourceMessage.id}:APERAK:message` }
  const validation = await validateRulebookMessageWithRegistry({ family: 'APERAK', code: 'APERAK', rawPayload: message.rawPayload, direction: 'outbound', mode: 'send', companyId, environment,
    applicationReference: message.applicationReference, prodatCommonHeaderRejectionEvidence: evidence, version: message.messageVersion, parsedPayload: message.parsedPayload })
  if (validation.fieldRuleSource !== 'common_header_source' || validation.blocking || validation.prodatCommonHeaderRejectionEvidence !== evidence) throw new Error('wrong_recipient_ack_validation_required')
  checkTime?.()
  try {
    return await persistAtomicOutboundAck(message, { ...scope, checkTime, outcome: 'negative', commonSmtp: { from: route.senderEmail, host: route.smtpHost, port: route.smtpPort } })
  } catch (error) {
    // Läs en samtidig körnings svar bara om tiden räcker. Behåll annars det ursprungliga felet.
    if (error === SAME_MAIL_DEADLINE) throw error
    try { checkTime?.() } catch { throw error }
    const saved = await replay()
    if (saved) return saved
    throw error
  }
}

/** Skapar högst ett svar per original. Säker att köra om: samma beslut och samma svar återanvänds. */
export async function queueWrongRecipientAck(input: WrongRecipientInput): Promise<{ status: 'queued'; ackMessageId: string } | { status: 'held' | 'not_applicable'; reason: string }> {
  const { actorUserId, sourceMessage, companyId, checkTime } = input
  checkTime?.()
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'ediel_decide_prodat_wrong_recipient_v1',
    { p_source_message_id: sourceMessage.id, p_actor_user_id: actorUserId })
  if (error) throw error
  const decision = data && typeof data === 'object' && !Array.isArray(data) ? data as Decision : null
  if ((decision?.status === 'not_applicable' || decision?.status === 'held') && typeof decision.reason === 'string' && decision.reason.trim()) {
    return { status: decision.status, reason: decision.reason }
  }
  if (decision?.status !== 'decided') throw new Error('wrong_recipient_decision_unavailable')
  if (decision.companyId !== companyId || !sourceMessage.raw_payload) throw new Error('wrong_recipient_scope_mismatch')

  checkTime?.()
  const { evidence } = await readProdatCommonHeaderRejectionEvidence({ companyId, environment: sourceMessage.environment, sourceMessageId: sourceMessage.id,
    expectedRawPayload: sourceMessage.raw_payload, actorUserId, checkTime })
  const field = evidence.negativeField
  if (evidence.basis !== 'legal_receiver_unknown' || !field) throw new Error('wrong_recipient_basis_required')

  checkTime?.()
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
  // Beslutet har prövat att filens testflagga hör till originalets miljö. Flaggan själv ingår inte i underlaget.
  const testFlag = sourceMessage.environment === 'test' ? 1 : 0
  const envelope = buildEdifactEnvelope({
    companyId, createdAt, testFlag, acknowledgementRequest: defaults.requiresContrl,
    senderEdielId, senderQualifier, senderSubAddress: senderSubAddress || undefined,
    receiverEdielId, receiverQualifier, receiverSubAddress: receiverSubAddress || undefined,
    messageTypeToken: version.messageTypeToken, applicationReference,
    segments: [
      // Felet står i huvudet: hela meddelandet är avvisat och inga anläggningar räknas upp.
      'BGM+++27',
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
  const ack = await persistWrongRecipientAck({ ...input, evidence, draft: {
    actorUserId, companyId, direction: 'outbound', messageStandard: 'edifact', messageFamily: 'APERAK', messageCode: 'APERAK', messageVersion: version.selectedVersion,
    processType: 'ack', environment: sourceMessage.environment, testFlag, status: 'draft', transportType: 'smtp', mimeType: 'application/edifact',
    fileName: `${envelope.interchangeReference}.edi`, rawPayload: envelope.raw, parsedPayload: metadata, validationReport: { ...metadata, generatedBy: 'wrongRecipientAck' },
    interchangeReference: envelope.interchangeReference, relatedMessageId: sourceMessage.id, requiresContrl: defaults.requiresContrl, requiresAperak: defaults.requiresAperak,
    contrlStatus: defaults.contrlStatus, aperakStatus: defaults.aperakStatus, utiltsErrStatus: defaults.utiltsErrStatus, ackOutcome: 'negative',
    syntaxCheckStatus: 'not_checked', functionalCheckStatus: 'failed', messageCreatedAt: createdAt.toISOString(),
  } })
  // Bryts körningen här återanvänder nästa hämtning det sparade svaret.
  checkTime?.()
  await createOutboxItem({ actorUserId, message: ack, sourceMessageId: sourceMessage.id, status: 'queued', queueOnlyIfInserted: true,
    payload: { createdBy: 'wrong_recipient_ack', ackFamily: 'APERAK', outcome: 'negative', sourceMessageId: sourceMessage.id } })
  return { status: 'queued', ackMessageId: ack.id }
}

/** Mottagningens anrop. Ett svar som inte kunde skapas får aldrig stoppa mottagningen: det syns i
 * händelseloggen och ärendet ligger kvar öppet med sin frist. */
export async function answerWrongRecipient(input: WrongRecipientInput): Promise<void> {
  let reason: string
  try {
    const result = await queueWrongRecipientAck(input)
    if (result.status !== 'held') return
    reason = result.reason
  } catch (error) {
    // Svar på en kopia har en egen väntelista. Ett avbrott eller köfel måste nå den även om CONTRL redan köats.
    if (input.checkTime) throw error
    reason = error && typeof error === 'object' && 'message' in error ? String(error.message).slice(0, 300) : 'okänt fel'
  }
  input.checkTime?.()
  await createEdielMessageEvent({ checkTime: input.checkTime, actorUserId: input.actorUserId, edielMessageId: input.sourceMessage.id, eventType: 'manual_note', eventStatus: 'warning',
    message: `APERAK skapades inte: ${reason}`, payload: { ackFamily: 'APERAK', disposition: 'wrong_recipient', sourceMessageId: input.sourceMessage.id, reason } })
}
