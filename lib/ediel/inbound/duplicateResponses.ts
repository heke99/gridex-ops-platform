import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { createHash } from 'node:crypto'
import { buildEdielInterchangeReference } from '@/lib/ediel/core/referenceRegistry'
import { supabaseService } from '@/lib/supabase/service'
import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import { readSourceBoundOutboundAckRulePackEvidence } from '@/lib/ediel/core/ackSourceRulePackEvidence'
import { originalAckLegalNadSegment, originalAckPartyIdentities } from '@/lib/ediel/core/originalAckPartyIdentities'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { ownReferenceChunks } from '@/lib/ediel/core/aperakOwnReferenceChunks'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import type { EdielMessageRow } from '@/lib/ediel/types'

type Input = { companyId: string; sourceMessageId: string; inboundEmailMessageId: string; actorUserId: string }
type Result = { status: 'protocol_response_prepared'; ackMessage: EdielMessageRow; outboxId: string; receptionId: string; responseRequestId: string; businessEffectAuthorized: false; replayed: boolean }
type Route = { companyId: string; environment: string; sourceMessageId: string; sourceHash: string; senderEdielId: string; senderQualifier: string | null; senderSubAddress: string | null; receiverEdielId: string; receiverQualifier: string | null; receiverSubAddress: string | null; applicationReference: string; senderEmail: string; receiverEmail: string; mailbox: string; smtpHost: string; smtpPort: number; route: { id: string; company_id: string; is_active: boolean }; routeRuntime: { route_profile_id: string; company_id: string; communication_route_id: string; environment: string; is_enabled: boolean }; authorizesBusinessEffect: false }
type Qualified = { status: 'qualified'; sourceMessage: EdielMessageRow; sourceHash: string; receptionId: string; responseRequestId: string; serverDate203: string; sourceReceivedDate203: string; businessEffectAuthorized: false; route: Route | null }
const hash = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex')
function result(value: unknown, input: Input): Result {
  const r = value as Result | null, m = r?.ackMessage
  if (!r || r.status !== 'protocol_response_prepared' || !m || m.company_id !== input.companyId || m.related_message_id !== input.sourceMessageId ||
      m.direction !== 'outbound' || m.message_family !== 'APERAK' || m.ack_outcome !== 'negative' || !m.raw_payload ||
      typeof r.replayed !== 'boolean' || !r.outboxId || !r.receptionId || !r.responseRequestId || r.businessEffectAuthorized !== false) throw new Error('ediel_duplicate_native_result_mismatch')
  return r
}
/** This consumer only runs for a real NEW retained-mail reception. The native
 * owner determines 103; public reception classifications never authorize it. */
export async function prepareDuplicate103Response(input: Input): Promise<Result> {
  const args = { p_company_id: input.companyId, p_source_message_id: input.sourceMessageId, p_inbound_email_message_id: input.inboundEmailMessageId, p_actor_user_id: input.actorUserId }
  const read = async (smtp: { from: string; host: string; port: number } | null) => {
    const { data, error } = await supabaseService.rpc('ediel_prepare_duplicate_103_response_v1', { ...args, p_smtp: smtp })
    if (error) throw error
    return data as Qualified | Result | null
  }
  // Immutable committed response is read before SMTP readiness, renderer,
  // route selection or any attempted insertion. No caller draft affects replay.
  let q = await read(null)
  if (q?.status === 'protocol_response_prepared') return result(q, input)
  if (!q || q.status !== 'qualified') throw new Error('ediel_duplicate_native_qualification_required')
  const smtp = assertEdielSmtpReadiness()
  q = await read({ from: smtp.from, host: smtp.host, port: smtp.port })
  if (q?.status === 'protocol_response_prepared') return result(q, input)
  if (!q || q.status !== 'qualified' || !q.route || q.businessEffectAuthorized !== false || q.sourceMessage.id !== input.sourceMessageId ||
      q.sourceMessage.company_id !== input.companyId || q.sourceMessage.direction !== 'inbound' || q.sourceMessage.message_family !== 'PRODAT' ||
      !q.sourceMessage.raw_payload || hash(q.sourceMessage.raw_payload) !== q.sourceHash || !/^[0-9]{12}$/.test(q.serverDate203) || !/^[0-9]{12}$/.test(q.sourceReceivedDate203)) throw new Error('ediel_duplicate_native_qualification_mismatch')
  const source = await readSourceBoundOutboundAckRulePackEvidence({ companyId: input.companyId, environment: q.sourceMessage.environment, sourceMessageId: input.sourceMessageId })
  if (source.sourceMessage.raw_payload !== q.sourceMessage.raw_payload) throw new Error('ediel_duplicate_original_changed')
  const parties = originalAckPartyIdentities({ rawPayload: source.sourceMessage.raw_payload, expectedFamily: 'PRODAT' }), route = q.route
  const original = parties.transport
  if (route.companyId !== input.companyId || route.environment !== q.sourceMessage.environment || route.sourceMessageId !== input.sourceMessageId || route.sourceHash !== q.sourceHash ||
      route.senderEdielId !== original.receiverComponents[0] || route.receiverEdielId !== original.senderComponents[0] ||
      route.senderQualifier !== (original.receiverComponents[1] || null) || route.senderSubAddress !== (original.receiverComponents[2] || null) || route.receiverQualifier !== (original.senderComponents[1] || null) || route.receiverSubAddress !== (original.senderComponents[2] || null) || route.applicationReference !== parties.applicationReference || route.senderEmail !== smtp.from || route.mailbox !== smtp.from || route.smtpHost !== smtp.host || route.smtpPort !== smtp.port ||
      route.route.company_id !== input.companyId || !route.route.is_active || route.routeRuntime.company_id !== input.companyId ||
      route.routeRuntime.communication_route_id !== route.route.id || route.routeRuntime.environment !== q.sourceMessage.environment || !route.routeRuntime.is_enabled || route.authorizesBusinessEffect !== false) throw new Error('ediel_duplicate_route_scope_mismatch')
  const wire = tokenizeEdifact(source.sourceMessage.raw_payload)
  const bgm = wire.segments.filter(s => s.tag === 'BGM')
  const document = segmentComposite(bgm[0], 2, wire.una)
  if (bgm.length !== 1 || document.length !== 1 || !document[0]) throw new Error('ediel_duplicate_original_document_required')
  // Every physically known own reference remains in the wire. P 26.A r4 s. 97
  // (E-DUBBLETT-SG4): SG4 högst två gånger per SG3, och A209/Z07 och A226/LI
  // kommer ur samma egna objekt — ett eget ERC 40/103 per objekt.
  const groups = duplicate103ErcGroups(duplicate103ObjectReferences(wire))
  const reference = buildEdielInterchangeReference()
  // The qualified server timestamp is standard time (UTC+1) all year.
  const day = q.serverDate203
  const asOf = new Date(`${day.slice(0,4)}-${day.slice(4,6)}-${day.slice(6,8)}T${day.slice(8,10)}:${day.slice(10,12)}:00+01:00`)
  const { messageTypeToken } = selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT', asOf })
  const built = buildEdifactEnvelope({ companyId: input.companyId, ackSourceQualification: source,
    senderEdielId: route.senderEdielId, senderQualifier: route.senderQualifier, senderSubAddress: route.senderSubAddress,
    receiverEdielId: route.receiverEdielId, receiverQualifier: route.receiverQualifier, receiverSubAddress: route.receiverSubAddress,
    applicationReference: route.applicationReference, acknowledgementRequest: false, testFlag: q.sourceMessage.environment === 'production' ? 0 : 1,
    interchangeReference: reference, messageReference: '1', messageTypeToken, segments: [
      `BGM+++27`, `DTM+137:${q.serverDate203}:203`, `DTM+178:${q.sourceReceivedDate203}:203`, `RFF+ACW:${escapeEdifactValue(document[0])}`,
      originalAckLegalNadSegment('FR', parties.legalReceiver), originalAckLegalNadSegment('DO', parties.legalSender),
      ...groups,
    ] })
  const { data, error } = await supabaseService.rpc('ediel_commit_duplicate_103_response_v1', { ...args, p_smtp: { from: smtp.from, host: smtp.host, port: smtp.port }, p_draft: {
    rawPayload: built.raw, messageVersion: messageTypeToken.slice('APERAK:'.length), transportType: 'smtp', mailbox: route.mailbox,
    senderEmail: route.senderEmail, receiverEmail: route.receiverEmail, communicationRouteId: route.route.id, routeProfileId: route.routeRuntime.route_profile_id,
    subject: 'APERAK – Dubblett av meddelandet', fileName: `APERAK-${reference}.edi`, mimeType: 'application/EDIFACT',
    parsedPayload: {}, validationReport: built.payloadPreflight, syntaxCheckStatus: 'ok', functionalCheckStatus: 'ok',
  } })
  if (error) throw error
  return result(data, input)
}

const DUPLICATE_103_ERC = ['ERC+40::260', 'FTX+AAO++103::260+Dubblett av meddelandet'] as const

/** Egna referenser per fysiskt LIN-objekt (Z07 och LI ur samma objekt), utan dubbletter. */
export function duplicate103ObjectReferences(wire: ReturnType<typeof tokenizeEdifact>): string[][] {
  const objects: string[][] = []
  for (const s of wire.segments) {
    if (s.tag === 'LIN') {
      const id = segmentComposite(s, 3, wire.una)[0]
      objects.push(id ? [`RFF+Z07:${escapeEdifactValue(id)}`] : [])
    } else if (s.tag === 'RFF' && segmentComposite(s, 1, wire.una)[0] === 'LI' && segmentComposite(s, 1, wire.una)[1]) {
      const li = `RFF+LI:${escapeEdifactValue(segmentComposite(s, 1, wire.una)[1])}`
      if (objects.length) objects[objects.length - 1].push(li)
      else objects.push([li])
    }
  }
  const seen = new Set<string>()
  return objects.map(refs => [...new Set(refs)]).filter(refs => {
    const key = refs.join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Ett SG3 (ERC 40/103 + FTX) per eget objekt, vart och ett med högst två SG4 RFF. */
export function duplicate103ErcGroups(objects: readonly (readonly string[])[]): string[] {
  const groups = objects.filter(refs => refs.length > 0)
  if (!groups.length) return [...DUPLICATE_103_ERC]
  const chunks = groups.flatMap(refs => ownReferenceChunks(refs))
  return chunks.flatMap(refs => [...DUPLICATE_103_ERC, ...refs])
}
