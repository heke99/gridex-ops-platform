// E-FEL-MOTTAGARE-208 (ägarbeslut, steg 8): fel juridisk mottagare. UTILTS (NAD+MR) får ett meddelandenivåfel
// med BGM 313 och samma 42/208. När den mottagna PRODAT:ens enda
// NAD+DO (fält 208) är ett korrekt formaterat Ediel-id som inget bolag bakom ombudet har, svarar
// ombudet med negativt APERAK (BGM 27) med ERC 42 och A904 208 per anläggning (P-35; P 27.A r1 s. 90).
// Kvittensen sänds från den adress och aktör som originalet var adresserat till: UNB vänds (avsändare
// är originalets UNB-mottagare, aldrig en literal) och NAD+FR/DO speglar originalets DO/FR. Inget
// bolag väljs; originalet ligger kvar i teknisk förvaring utan affärseffekt.
// Regeln PRODAT-MOTT-208-FEL-MOTTAGARE bestämmer läget. I läget logg planeras svaret och sparas med
// bytes och hash, men skickas inte.
import { createHash } from 'node:crypto'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { originalAckLegalNadSegment, originalAckPartyIdentities } from '@/lib/ediel/core/originalAckPartyIdentities'
import { duplicate103ObjectReferences } from '@/lib/ediel/inbound/duplicateResponses'
import { prodatAperakInvalidPrefix } from '@/lib/ediel/prodat/prodatAperakText'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'
import { edielSendVersion } from '@/lib/ediel/rulebook/guideRegistry'
import { evaluateRule, periodAt } from '@/lib/ediel/rules/registry'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { isUtiltsAperakSourceText } from '@/lib/ediel/utilts/aperakSourceText'
import { utiltsDocumentListAgency } from '@/lib/ediel/aperakEngine'
import { buildEdielAckGroupReference } from '@/lib/ediel/core/referenceRegistry'

const REGEL = { PRODAT: 'PRODAT-MOTT-208-FEL-MOTTAGARE', UTILTS: 'UTILTS-MOTT-208-FEL-MOTTAGARE' } as const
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
  const bgm = wire.segments.filter(segment => segment.tag === 'BGM')
  const document = bgm.length === 1 ? segmentComposite(bgm[0], 2, wire.una)[0] : ''
  const documentCode = bgm.length === 1 ? segmentComposite(bgm[0], 1, wire.una)[0] ?? '' : ''
  if (!document) return Object.freeze({ status: 'held', reason: 'original_document_required' })
  const received = input.receivedAt ? new Date(input.receivedAt) : null
  if (!received || !Number.isFinite(received.getTime())) return Object.freeze({ status: 'held', reason: 'received_at_required' })

  // The registry owns the code and the mode; the reply never carries a literal ERC.
  const at = received.toISOString()
  const regel = REGEL[family]
  const resultat = evaluateRule(regel, { finns: false }, at)
  if (resultat.utfall.status !== 'fail' || resultat.vidFel.typ !== 'ERC' || !resultat.vidFel.kod) {
    return Object.freeze({ status: 'not_applicable', reason: 'rule_not_failing' })
  }
  const erc = resultat.vidFel.kod
  const createdAt = input.createdAt ?? new Date()
  let segments: string[]
  if (family === 'PRODAT') {
    const prefix = prodatAperakInvalidPrefix(FALT) ?? FALT
    const text = escapeEdifactValue(Array.from(`${prefix} ${legalReceiver}`).slice(0, 70).join(''))
    const sg3 = [`ERC+${erc}::260`, `FTX+AAO++${FALT}::260+${text}`]
    // Per anläggning: one SG3 per own object, each with at most two SG4 RFF (Z07 and LI of that object).
    const objects = duplicate103ObjectReferences(wire).filter(refs => refs.length > 0)
    const groups = objects.length
      ? objects.flatMap(refs => ownReferenceChunks(refs).flatMap(chunk => [...sg3, ...chunk]))
      : sg3
    segments = [
      'BGM+++27',
      `DTM+137:${prodatNowDate203(createdAt)}:203`,
      `DTM+178:${prodatNowDate203(received)}:203`,
      `RFF+ACW:${escapeEdifactValue(document)}`,
      // The reply is sent by the actor the original was addressed to.
      originalAckLegalNadSegment('FR', parties.legalReceiver),
      originalAckLegalNadSegment('DO', parties.legalSender),
      ...groups,
    ]
  } else {
    // UTILTS: one message-level error (BGM 313), no transaction ACW; A905 follows the U text rule.
    const guide = CANONICAL_ACK_GUIDE_CONSTRAINTS.UTILTS
    const text = `INCORRECT DATA ${legalReceiver}`
    if (!isUtiltsAperakSourceText(erc, text)) return Object.freeze({ status: 'held', reason: 'utilts_aperak_text_unavailable' })
    segments = [
      `BGM+313+${escapeEdifactValue(input.interchangeReference)}+${guide.messageFunction}`,
      `DTM+137:${prodatNowDate203(createdAt)}:203`,
      `DTM+${guide.fixedOffset[0]}:?${guide.fixedOffset[1]}:${guide.fixedOffset[2]}`,
      `DOC+${escapeEdifactValue(documentCode)}:${utiltsDocumentListAgency(documentCode)}:${guide.agency}+${escapeEdifactValue(document)}`,
      originalAckLegalNadSegment('MS', parties.legalReceiver),
      originalAckLegalNadSegment('MR', parties.legalSender),
      `ERC+${erc}::${guide.agency}`,
      `FTX+${guide.textQualifier}++${FALT}::${guide.agency}+${escapeEdifactValue(text)}`,
      `RFF+DM:${buildEdielAckGroupReference({ parentReference: input.interchangeReference, groupIndex: 0, groupCount: 1, maxLength: guide.ownDmMax })}`,
    ]
  }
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
      messageTypeToken: family === 'PRODAT'
        ? `APERAK:D:96A:UN:${edielSendVersion('PRODAT', at.slice(0, 10))}`
        : CANONICAL_ACK_GUIDE_CONSTRAINTS.UTILTS.technicalProfile.join(':'),
      businessSegments: segments }],
  })
  return Object.freeze({
    status: 'planned', ruleId: regel, editionHash: resultat.editionHash, mode: periodAt(regel, at).lage,
    sent: false, authorizesBusinessEffect: false, dispatch: 'ombud_technical_endpoint',
    legalReceiver, sender, receiver, originalInterchangeReference: parties.transport.interchangeReference,
    rawPayload, rawPayloadSha256: createHash('sha256').update(rawPayload, 'utf8').digest('hex'),
  })
}

/** M-01 (sändning): ett SG4-par är endast eget RFF+Z07 följt av RFF+LI.
 * Fler referenser för samma objekt ger upprepade SG3 med en RFF var, så att
 * LI+LI eller LI före Z07 aldrig sänds. */
function ownReferenceChunks(refs: readonly string[]): string[][] {
  const z07 = refs.filter(ref => ref.startsWith('RFF+Z07:'))
  const rest = refs.filter(ref => !ref.startsWith('RFF+Z07:'))
  if (z07.length === 1 && rest.length) return [[z07[0], rest[0]], ...rest.slice(1).map(ref => [ref])]
  return refs.map(ref => [ref])
}
