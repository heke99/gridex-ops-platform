import { isDeepStrictEqual } from 'node:util'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { inboundBusinessEffectsSuppressed } from '@/lib/ediel/inbound/environmentGate'
import { CANONICAL_UTILTS_ERR_GUIDE_CONSTRAINTS as errGuide, hasUtiltsSubaddress } from '@/lib/ediel/rulebook/ackGuidePolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import type { AdminTenantReadScope } from '@/lib/tenant/adminScope'

type Props = { message: EdielMessageRow; messageId: string; scope: AdminTenantReadScope }
type Advice = { meaning: string; check: string; evidence: EdifactTokenizedSegment[] }

function resolvedFor(value: unknown, companyId: string, receiverSubaddress: string | null): boolean {
  return !!value && typeof value === 'object' && 'status' in value && value.status === 'resolved'
    && 'companyId' in value && value.companyId === companyId
    && ('receiverSubaddress' in value ? value.receiverSubaddress : null) === receiverSubaddress
}

// Explain the received evidence only. A late reply can refer to an earlier
// dispatch. This view has no authority over the current business decision.
function explain(message: EdielMessageRow, raw: string): Advice | null {
  const stored = message.parsed_payload, report = message.validation_report
  // The legacy test_flag column defaults to 1 even on inbound production
  // inserts. Require agreement of the real envelope and the inbound gate.
  if (stored.rawPayload !== raw || !validateEdifactEnvelope(raw).ok) return null
  const envelope = EdifactEnvelopeCodec.decode(raw)
  if (envelope.environment !== message.environment || envelope.sender !== message.sender_ediel_id
    || envelope.receiver !== message.receiver_ediel_id || envelope.senderSubAddress !== message.sender_sub_address
    || envelope.receiverSubAddress !== message.receiver_sub_address) return null
  const parsed = parseEdifactPayload(raw)
  if (parsed.messageFamily !== message.message_family || parsed.messageCode !== message.message_code
    || stored.messageFamily !== parsed.messageFamily || stored.messageCode !== parsed.messageCode
    || !parsed.senderEdielId || parsed.senderEdielId !== envelope.sender || stored.senderEdielId !== envelope.sender
    || !parsed.receiverEdielId || parsed.receiverEdielId !== envelope.receiver || stored.receiverEdielId !== envelope.receiver
    || parsed.senderSubAddress !== envelope.senderSubAddress || stored.senderSubAddress !== envelope.senderSubAddress
    || parsed.receiverSubAddress !== envelope.receiverSubAddress || stored.receiverSubAddress !== envelope.receiverSubAddress
    || parsed.interchangeReference !== message.interchange_reference
    || stored.messageFunctionCode !== parsed.messageFunctionCode || !isDeepStrictEqual(stored.references, parsed.references)
    || !isDeepStrictEqual(stored.errorCodes, parsed.errorCodes) || !isDeepStrictEqual(stored.segments, parsed.segments)) return null

  const wire = tokenizeEdifact(raw)
  const rows = (tag: string) => wire.segments.filter(segment => segment.tag === tag)
  if (parsed.messageFamily === 'UTILTS_ERR') {
    if (hasUtiltsSubaddress(wire) || report.status !== 'parsed_by_batch_7a1_inbound_mail_engine' || message.processing_status !== 'failed'
      || message.utilts_err_status !== 'received' || message.functional_check_status !== 'failed'
      || parsed.messageCode !== errGuide.documentCode || rows('BGM').length !== 1 || rows('UNH').length !== 1
      || !isDeepStrictEqual(segmentComposite(rows('UNH')[0], 2, wire.una), errGuide.technicalProfile)) return null
    const reasons = rows('STS').filter(segment => segmentComposite(segment, 1, wire.una)[0] === errGuide.responseQualifier)
    if (reasons.length !== 1) return null
    const field = (index: number) => segmentComposite(reasons[0], index, wire.una)
    const code = field(3)[0]
    if (!isDeepStrictEqual(field(1), [errGuide.responseQualifier, '', errGuide.agency])
      || !isDeepStrictEqual(field(2), [errGuide.responseStatus])
      || !isDeepStrictEqual(field(3), [code, '', errGuide.agency]) || reasons[0].elements.slice(4).some(Boolean)) return null
    const advice = new Map([
      ['E10', 'Kontrollera att mätpunkten går att identifiera i originalet.'],
      ['E14', 'Kontrollera varför motparten inte kan läsa in uppgifterna.'],
      ['E50', 'Jämför perioden för mätpunkten med den avtalade leveransperioden.'],
      ['E55', 'Kontrollera vilket nätföretag som ansvarar för mätpunkten.'],
    ]).get(code)
    return advice ? { meaning: 'Motparten har anmält ett fel i mätvärdesflödet.', check: advice, evidence: reasons } : null
  }

  const ack = classifyCanonicalInboundAck(parsed)
  if (message.processing_status !== 'manual_review' || report.status !== 'canonical_ack_classified'
    || ack.outcome !== 'negative' || !isDeepStrictEqual(stored.canonicalAck, ack)
    || !isDeepStrictEqual(report.canonicalAck, ack)) return null
  if (ack.family === 'CONTRL' && message.contrl_status === 'rejected' && message.syntax_check_status === 'failed'
    && rows('UCI').length === 1 && rows('BGM').length === 0) {
    return { meaning: 'Motparten har avvisat den överförda filen.',
      check: 'Be teknisk support kontrollera filens format och referens mot originalet.', evidence: rows('UCI') }
  }
  if (ack.family !== 'APERAK' || message.aperak_status !== 'rejected' || message.functional_check_status !== 'failed'
    || rows('BGM').length !== 1 || rows('ERC').length !== parsed.errorCodes.length) return null
  const codes = new Set(parsed.errorCodes)
  const utilts = ack.profile === 'UTILTS_25_A'
  if (utilts && (hasUtiltsSubaddress(wire) || parsed.messageFunctionCode !== '9'
    || !codes.size || [...codes].some(code => !['41', '42'].includes(code)))) return null
  const checks = [
    codes.has('40') && 'Kontrollera affärsregeln för den avvisade uppgiften.',
    codes.has('41') && 'Kontrollera vilken obligatorisk uppgift som saknas.',
    codes.has('42') && 'Jämför det felaktiga värdet med originalunderlaget.',
  ].filter(Boolean)
  if (!checks.length) return null
  // UTILTS 313 can concern one IDE transaction while its siblings succeed.
  // Show the received ACW reference without deciding which series were accepted.
  return {
    meaning: utilts ? 'Motparten har rapporterat ett fel i mätvärdesmeddelandet. Kontrollera om felet gäller en eller flera serier eller hela meddelandet.'
      : parsed.messageFunctionCode === '27' ? 'Motparten har avvisat hela meddelandet.'
        : 'Motparten har behandlat meddelandet och rapporterat fel i minst en uppgift.',
    check: checks.join(' '),
    evidence: wire.segments.filter(segment => segment.tag === 'BGM'
      || (segment.tag === 'ERC' && segmentComposite(segment, 1, wire.una)[0] !== '100')
      || (utilts && segment.tag === 'RFF' && segmentComposite(segment, 1, wire.una)[0] === 'ACW')),
  }
}

export default function AckReviewProposal({ message, messageId, scope }: Props) {
  const companyId = message.company_id
  if (!companyId || message.id !== messageId || (scope.companyId ? scope.companyId !== companyId : !scope.isPlatformAdmin)
    || message.direction !== 'inbound' || !['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(message.message_family)
    || message.message_standard !== 'edifact' || message.environment !== 'production' || inboundBusinessEffectsSuppressed(message)
    || !('resolved_company_id' in message) || message.resolved_company_id !== companyId
    || message.ack_status != null || message.acknowledged_at != null
    || message.tenant_resolution_status !== 'tenant_resolved'
    || !resolvedFor(message.parsed_payload?.tenantResolution, companyId, message.receiver_sub_address)
    || !resolvedFor(message.validation_report?.tenantResolution, companyId, message.receiver_sub_address)
    || message.ack_outcome !== 'negative' || message.status !== 'failed') return null

  let advice: Advice | null = null
  if (message.business_match_status === 'matched' && message.raw_payload) {
    try { advice = explain(message, message.raw_payload) } catch { /* Leave unreadable evidence for manual review. */ }
  }
  return (
    <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
      <h2 className="font-semibold">Granska motpartens svar</h2>
      {advice ? <>
        <p>{advice.meaning}</p>
        <p>{advice.check}</p>
        {scope.isPlatformAdmin && <details>
          <summary className="cursor-pointer font-semibold">Visa raderna i den mottagna kvittensen</summary>
          {advice.evidence.map(segment => <code key={segment.index} className="mt-1 block whitespace-pre-wrap break-all">{segment.raw}</code>)}
        </details>}
      </> : <p>Det går inte att säkert förklara svaret. Be support jämföra originalet och kvittensen.</p>}
      <p>Kontrollera vilket utskick svaret gäller och om senare besked finns. Skicka inte om och ändra inget beslut utifrån enbart den här kvittensen.</p>
    </section>
  )
}
