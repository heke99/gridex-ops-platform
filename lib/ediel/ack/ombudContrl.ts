// CONTRL på ombudsnivå (steg 8, del 1). Den tekniska kvittensen hör till
// transporten och ombudet, inte till bolaget: den kan planeras innan bolaget är
// känt. UNB vänds: avsändaren är originalets mottagare (ombudets transport-id
// ur originalet, aldrig en literal) och mottagaren är originalets avsändare.
// Utfallet följer kuvertets syntax och de aktiva tjänstekontrollerna.
import { contrlSourceEnvelope, renderContrl2Ediel2 } from '@/lib/ediel/contrlEngine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactEnvelope, validateUnsmGrammar } from '@/lib/ediel/core/edifactValidation'
import { parseInterchange } from '@/lib/ediel/core/parsedInterchange'
import type { InboundServiceCheckResult } from '@/lib/ediel/core/inboundServiceChecks'
import { edielSendVersion } from '@/lib/ediel/rulebook/guideRegistry'


export type OmbudContrlPlan =
  | Readonly<{
      status: 'planned'
      outcome: 'positive' | 'negative'
      /** Transport identity of the answer: the original's UNB receiver. */
      sender: Readonly<{ id: string; qualifier: string | null; subAddress: string | null }>
      receiver: Readonly<{ id: string; qualifier: string | null; subAddress: string | null }>
      originalInterchangeReference: string
      rejectingDefectIds: readonly string[]
      loggedDefectIds: readonly string[]
      rawPayload: string
    }>
  | Readonly<{ status: 'held'; reason: string }>

function party(components: readonly string[]) {
  return Object.freeze({ id: components[0], qualifier: components[1] || null, subAddress: components[2] || null })
}

export function planOmbudContrl(input: {
  rawPayload: string
  serviceChecks: InboundServiceCheckResult
  interchangeReference: string
  messageReference: string
  createdAt?: Date
}): OmbudContrlPlan {
  let original: ReturnType<typeof contrlSourceEnvelope>
  try { original = contrlSourceEnvelope(input.rawPayload) }
  catch { return Object.freeze({ status: 'held', reason: 'contrl_source_envelope_unqualified' }) }
  const envelope = validateEdifactEnvelope(input.rawPayload)
  let syntaxOk = envelope.syntaxOk
  // PROV.A14. Packaging is an application hold. Check every physical UNH
  // against its own directory before planning one UCI for the interchange.
  if (!envelope.issues.some(issue => issue.code === 'syntax_tokenization_failed')) {
    const { messages } = parseInterchange(input.rawPayload)
    if (messages.length > 1 && messages.some(message => message.family === 'UTILTS')) {
      const grammar = validateUnsmGrammar(input.rawPayload, { direction: 'inbound' })
      if (grammar.qualification !== 'qualified' || grammar.sources.length !== messages.length) {
        return Object.freeze({ status: 'held', reason: 'ediel_unsm_directory_source_unavailable' })
      }
      syntaxOk = syntaxOk && grammar.syntaxOk
    }
  }
  const outcome = syntaxOk && input.serviceChecks.rejecting.length === 0 ? 'positive' : 'negative'
  let uci: string[]
  try { uci = renderContrl2Ediel2({ source: { rawPayload: input.rawPayload }, outcome }).segments }
  catch { return Object.freeze({ status: 'held', reason: 'contrl_source_syntax_unqualified' }) }
  const sender = party(original.receiverComponents), receiver = party(original.senderComponents)
  const rawPayload = EdifactEnvelopeCodec.encode({
    sender: sender.id, senderQualifier: sender.qualifier, senderSubAddress: sender.subAddress,
    receiver: receiver.id, receiverQualifier: receiver.qualifier, receiverSubAddress: receiver.subAddress,
    interchangeReference: input.interchangeReference,
    // T 24.A §4.2.1: 0026 repeats the original's, and is left out when it has none.
    applicationReference: original.applicationReference || null,
    acknowledgementRequest: false,
    environment: original.testIndicator === '1' ? 'test' : 'production',
    createdAt: input.createdAt,
    // UNH/S009 association from the rule registry (CONTRL-VERSION), never a literal.
    messages: [{ messageReference: input.messageReference,
      messageTypeToken: `CONTRL:2:2:UN:${edielSendVersion('CONTRL', (input.createdAt ?? new Date()).toISOString().slice(0, 10))}`, businessSegments: uci }],
  })
  return Object.freeze({
    status: 'planned', outcome, sender, receiver,
    originalInterchangeReference: original.interchangeReference,
    rejectingDefectIds: Object.freeze([...new Set(input.serviceChecks.rejecting.map(item => item.defectId))]),
    loggedDefectIds: Object.freeze([...new Set(input.serviceChecks.logged.map(item => item.defectId))]),
    rawPayload,
  })
}
