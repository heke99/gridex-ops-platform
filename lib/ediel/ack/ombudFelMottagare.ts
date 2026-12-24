// SV.11 (B.Q22, R5.01, PV.01): ett PRODAT till fel mottagare ska besvaras med negativt APERAK.
// Här noteras bara att svaret krävs, med regel, kod och text. Databasen fattar beslutet och
// lib/ediel/ack/wrongRecipientAck.ts köar svaret. UTILTS planeras för sig nedan.
import { createHash } from 'node:crypto'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { originalAckLegalNadSegment, originalAckPartyIdentities } from '@/lib/ediel/core/originalAckPartyIdentities'
import { prodatAperakInvalidPrefix } from '@/lib/ediel/prodat/prodatAperakText'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'
import { evaluateRule, periodAt } from '@/lib/ediel/rules/registry'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { isUtiltsAperakSourceText } from '@/lib/ediel/utilts/aperakSourceText'
import { utiltsDocumentListAgency, utiltsSubordinateRoles } from '@/lib/ediel/aperakEngine'
import { UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS } from '@/lib/ediel/utilts/headerIdentityGuide'
import { buildEdielAckGroupReference } from '@/lib/ediel/core/referenceRegistry'

const REGEL = 'UTILTS-MOTT-208-FEL-MOTTAGARE'
const PRODAT_REGEL = 'PRODAT-MOTT-208-FEL-MOTTAGARE'
const FALT = '208'
/** Ett Ediel-id i fält 208: GS1-nummer (13 siffror) eller kort Ediel-id (5 siffror). */
const EDIEL_ID = /^(?:\d{5}|\d{13})$/

type Part = Readonly<{ id: string; qualifier: string | null; subAddress: string | null }>

export type FelMottagareAperakPlan =
  | Readonly<{
      status: 'planned'
      ruleId: string
      editionHash: string
      mode: string
      sent: false
      authorizesBusinessEffect: false
      dispatch: 'ombud_technical_endpoint'
      legalReceiver: string
      sender: Part
      receiver: Part
      originalInterchangeReference: string
      rawPayload: string
      rawPayloadSha256: string
    }>
  | Readonly<{ status: 'response_required'; requiredResponse: 'negative_aperak'; ruleId: string; editionHash: string
      ercCode: string; fieldCode: string; text: string; sent: false; authorizesBusinessEffect: false }>
  | Readonly<{ status: 'not_applicable' | 'held'; reason: string }>

const part = (components: readonly string[]): Part => Object.freeze({ id: components[0], qualifier: components[1] || null, subAddress: components[2] || null })

export function planFelMottagareAperak(input: {
  rawPayload: string
  /** Tenant resolution of this UNH. Only a held UNH whose complete identity set has no
   * company with the legal receiver (legalReceiverUnknown) is a wrong receiver. */
  tenantStatus: string
  legalReceiverUnknown: boolean
  receivedAt: string | null
  interchangeReference: string
  createdAt?: Date
}): FelMottagareAperakPlan {
  if (input.tenantStatus === 'resolved' || !input.legalReceiverUnknown) return Object.freeze({ status: 'not_applicable', reason: `tenant_${input.tenantStatus}` })
  let wire: ReturnType<typeof tokenizeEdifact>
  try { wire = tokenizeEdifact(input.rawPayload) } catch { return Object.freeze({ status: 'held', reason: 'source_untokenizable' }) }
  const unh = wire.segments.filter(segment => segment.tag === 'UNH')
  const family = unh.length === 1 ? segmentComposite(unh[0], 2, wire.una)[0] : null
  if (family !== 'PRODAT' && family !== 'UTILTS') return Object.freeze({ status: 'not_applicable', reason: 'not_single_prodat_or_utilts' })
  let parties: ReturnType<typeof originalAckPartyIdentities>
  try { parties = originalAckPartyIdentities({ rawPayload: input.rawPayload, expectedFamily: family }) }
  catch { return Object.freeze({ status: 'held', reason: 'legal_parties_unqualified' }) }
  const legalReceiver = parties.legalReceiver.id
  if (!EDIEL_ID.test(legalReceiver)) return Object.freeze({ status: 'held', reason: 'legal_receiver_format_invalid' })
  if (family === 'PRODAT') {
    if (input.tenantStatus !== 'unassigned') return Object.freeze({ status: 'held', reason: 'tenant_ambiguous' })
    const received = input.receivedAt ? new Date(input.receivedAt) : null
    if (!received || !Number.isFinite(received.getTime())) return Object.freeze({ status: 'held', reason: 'received_at_required' })
    const resultat = evaluateRule(PRODAT_REGEL, { finns: false }, received.toISOString())
    if (periodAt(PRODAT_REGEL, received.toISOString()).lage !== 'aktiv' || resultat.utfall.status !== 'fail' || resultat.vidFel.typ !== 'ERC' || !resultat.vidFel.kod) {
      return Object.freeze({ status: 'not_applicable', reason: 'rule_not_failing' })
    }
    return Object.freeze({ status: 'response_required', requiredResponse: 'negative_aperak', ruleId: PRODAT_REGEL, editionHash: resultat.editionHash,
      ercCode: resultat.vidFel.kod, fieldCode: FALT, text: `${prodatAperakInvalidPrefix(FALT)} ${legalReceiver}`, sent: false, authorizesBusinessEffect: false })
  }
  const bgm = wire.segments.filter(segment => segment.tag === 'BGM')
  const document = bgm.length === 1 ? segmentComposite(bgm[0], 2, wire.una)[0] : ''
  const documentCode = bgm.length === 1 ? segmentComposite(bgm[0], 1, wire.una)[0] ?? '' : ''
  if (!document) return Object.freeze({ status: 'held', reason: 'original_document_required' })
  const received = input.receivedAt ? new Date(input.receivedAt) : null
  if (!received || !Number.isFinite(received.getTime())) return Object.freeze({ status: 'held', reason: 'received_at_required' })

  // The registry owns the code and the mode; the reply never carries a literal ERC.
  const at = received.toISOString()
  const regel = REGEL
  const resultat = evaluateRule(regel, { finns: false }, at)
  if (resultat.utfall.status !== 'fail' || resultat.vidFel.typ !== 'ERC' || !resultat.vidFel.kod) {
    return Object.freeze({ status: 'not_applicable', reason: 'rule_not_failing' })
  }
  const erc = resultat.vidFel.kod
  const createdAt = input.createdAt ?? new Date()
  // UTILTS: one message-level error (BGM 313), no transaction ACW; A905 follows the U text rule.
  const guide = CANONICAL_ACK_GUIDE_CONSTRAINTS.UTILTS
  const text = `INCORRECT DATA ${legalReceiver}`
  if (!isUtiltsAperakSourceText(erc, text)) return Object.freeze({ status: 'held', reason: 'utilts_aperak_text_unavailable' })
  const segments = [
    `BGM+313+${escapeEdifactValue(input.interchangeReference)}+${guide.messageFunction}`,
    `DTM+137:${prodatNowDate203(createdAt)}:203`,
    `DTM+${guide.fixedOffset[0]}:?${guide.fixedOffset[1]}:${guide.fixedOffset[2]}`,
    `DOC+${escapeEdifactValue(documentCode)}:${utiltsDocumentListAgency(documentCode)}:${guide.agency}+${escapeEdifactValue(document)}`,
    originalAckLegalNadSegment('MS', parties.legalReceiver),
    originalAckLegalNadSegment('MR', parties.legalSender),
    // U A509 (25.A-5 s. 109): originalets faktiskt angivna underroll speglas; ogiltigt värde utelämnas (beslut E38).
    ...utiltsSubordinateRoles(input.rawPayload)
      .filter(role => UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS.ancillaryRoles.includes(role))
      .map(role => `NAD+${role}`),
    `ERC+${erc}::${guide.agency}`,
    `FTX+${guide.textQualifier}++${FALT}::${guide.agency}+${escapeEdifactValue(text)}`,
    `RFF+DM:${buildEdielAckGroupReference({ parentReference: input.interchangeReference, groupIndex: 0, groupCount: 1, maxLength: guide.ownDmMax })}`,
  ]
  const sender = part(parties.transport.receiverComponents), receiver = part(parties.transport.senderComponents)
  const rawPayload = EdifactEnvelopeCodec.encode({
    sender: sender.id, senderQualifier: sender.qualifier, senderSubAddress: sender.subAddress,
    receiver: receiver.id, receiverQualifier: receiver.qualifier, receiverSubAddress: receiver.subAddress,
    interchangeReference: input.interchangeReference,
    applicationReference: parties.applicationReference,
    acknowledgementRequest: false,
    environment: parties.transport.testIndicator === '1' ? 'test' : 'production',
    createdAt,
    messages: [{ messageReference: '1',
      messageTypeToken: guide.technicalProfile.join(':'),
      businessSegments: segments }],
  })
  return Object.freeze({
    status: 'planned', ruleId: regel, editionHash: resultat.editionHash, mode: periodAt(regel, at).lage,
    sent: false, authorizesBusinessEffect: false, dispatch: 'ombud_technical_endpoint',
    legalReceiver, sender, receiver, originalInterchangeReference: parties.transport.interchangeReference,
    rawPayload, rawPayloadSha256: createHash('sha256').update(rawPayload, 'utf8').digest('hex'),
  })
}
