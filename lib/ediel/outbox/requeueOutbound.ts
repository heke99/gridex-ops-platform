// Operatörsåtgärden "köa om" (rättningsplanen steg 4, G2-A-OMSANDNING-UNB).
// En blockerad, misslyckad eller osäker sändning köas om som ett nytt
// meddelande och en ny outbox-post med samma affärsinnehåll och nytt UNB/0020.
// Originalet ändras aldrig; ersättningen journalförs av databasen.
// Ett affärsmeddelande som är bundet till sitt underlag köas om som samma fil,
// eftersom underlaget gäller exakt den filen.
// Kan filen ha lämnat oss kräver databasen att motparten har bekräftat att den saknas, och ett
// mottaget svar stoppar alltid (NY.03, IN.14, E10).
import { supabaseService } from '@/lib/supabase/service'
import { buildEdielInterchangeReference } from '@/lib/ediel/core/referenceRegistry'
import { isRequeueableOutboundStatus, readEdifactInterchangeReference, renewEdifactWireReferences } from '@/lib/ediel/outbox/interchangeReissue'
import { prepareEdielOutboundOwnerWitness } from '@/lib/ediel/core/outboundOwnerWitness'
import { requireEdielSourceRulePackEvidence, type EdielSourceRulePackEvidence } from '@/lib/ediel/core/sourceRulePackEvidence'
import { ownSendStop } from '@/lib/ediel/outbox/ownSendStop'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type RequeueSourceMessage = {
  id: string; environment: string | null; message_family: string | null; message_code: string | null; related_message_id: string | null
  canonical_rule_pack_id: string | null; rule_profile_version_id: string | null; rule_profile_key: string | null
  rule_profile_version: string | null; rule_pack_checksum: string | null; rule_pack_snapshot: unknown
}
const OWNER_WITNESS_FAMILIES = ['PRODAT', 'UTILTS', 'APERAK', 'UTILTS_ERR']

/** The rule pack basis the replacement is bound to. A prescribed response keeps
 * the protected basis of the message it answers; a business message keeps the
 * basis stored on the original. The witness owner checks it against the current
 * rule pack, so a message rendered under superseded rules is refused. */
async function requeueRulePackEvidence(companyId: string, message: RequeueSourceMessage): Promise<EdielSourceRulePackEvidence> {
  if (isPrescribedEdielResponse(message)) {
    if (!message.related_message_id) throw new Error('ediel_requeue_response_source_required')
    return requireEdielSourceRulePackEvidence(companyId, message.related_message_id)
  }
  const snapshot = message.rule_pack_snapshot
  if (!message.canonical_rule_pack_id || !message.rule_profile_version_id || !message.rule_profile_key || !message.rule_profile_version
    || !message.rule_pack_checksum || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('ediel_requeue_rule_pack_basis_required')
  return { rulePackId: message.canonical_rule_pack_id, messageProfileId: message.rule_profile_version_id, profileKey: message.rule_profile_key,
    version: message.rule_profile_version, sourceHash: message.rule_pack_checksum, snapshot: snapshot as Record<string, unknown> }
}

async function prepareRequeueOwnerWitness(input: { companyId: string; actorUserId: string; message: RequeueSourceMessage; rawPayload: string }): Promise<string | null> {
  const family = String(input.message.message_family ?? '').trim().toUpperCase()
  if (!OWNER_WITNESS_FAMILIES.includes(family)) return null
  if (input.message.environment !== 'test' && input.message.environment !== 'production') throw new Error('ediel_requeue_message_not_found')
  const rulePackEvidence = await requeueRulePackEvidence(input.companyId, input.message)
  const witness = await prepareEdielOutboundOwnerWitness({ companyId: input.companyId, actorUserId: input.actorUserId, environment: input.message.environment,
    rawPayload: input.rawPayload, rulePackEvidence, relatedMessageId: input.message.related_message_id })
  return witness.witnessId
}

export type RequeueResult = { requeueId: string; messageId: string; outboxId: string; interchangeReference: string; sameMessage?: boolean }

export async function requeueEdielOutboundWithNewInterchange(input: {
  companyId: string; outboxId: string; actorUserId: string; reason: string
}, allocateReference: () => string = () => buildEdielInterchangeReference()): Promise<RequeueResult> {
  if (!UUID.test(input.companyId) || !UUID.test(input.outboxId) || !UUID.test(input.actorUserId)) throw new Error('ediel_requeue_invalid')
  const reason = String(input.reason ?? '').trim()
  if (reason.length < 3) throw new Error('ediel_requeue_reason_required')

  const { data: outbox, error: outboxError } = await supabaseService
    .from('ediel_outbox').select('id,company_id,ediel_message_id,status')
    .eq('id', input.outboxId).eq('company_id', input.companyId).maybeSingle()
  if (outboxError) throw outboxError
  if (!outbox) throw new Error('ediel_requeue_outbox_not_found')
  const { data: message, error: messageError } = await supabaseService
    .from('ediel_messages').select('id,company_id,created_at,environment,direction,status,raw_payload,interchange_reference,message_family,message_code,related_message_id,canonical_rule_pack_id,rule_profile_version_id,rule_profile_key,rule_profile_version,rule_pack_checksum,rule_pack_snapshot')
    .eq('id', String(outbox.ediel_message_id)).eq('company_id', input.companyId).maybeSingle()
  if (messageError) throw messageError
  if (!message || message.direction !== 'outbound' || typeof message.raw_payload !== 'string') throw new Error('ediel_requeue_message_not_found')
  if (!isRequeueableOutboundStatus(outbox.status) && message.status !== 'delivery_uncertain') throw new Error('ediel_requeue_status_not_requeueable')

  // Kopian får en ny skapandetid. Fristen prövas därför mot originalet, så att en omsändning inte öppnar ett stängt fönster.
  const stop = await ownSendStop(message as Parameters<typeof ownSendStop>[0])
  if (stop) throw new Error(stop.kind === 'deadline' ? 'ediel_requeue_deadline_passed' : 'ediel_requeue_deadline_unknown')

  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data: bound, error: boundError } = await rpc('ediel_requeue_bound_outbound_v1', {
    p_company_id: input.companyId, p_outbox_id: input.outboxId, p_actor_user_id: input.actorUserId, p_reason: reason,
  })
  if (boundError) throw new Error(boundError.message ?? 'ediel_requeue_failed')
  const kept = bound as (RequeueResult & { state: string }) | null
  if (kept?.state === 'queued' && kept.messageId === message.id && kept.outboxId === input.outboxId) {
    return { requeueId: kept.requeueId, messageId: kept.messageId, outboxId: kept.outboxId, interchangeReference: kept.interchangeReference, sameMessage: true }
  }
  if (kept?.state !== 'not_applicable') throw new Error('ediel_requeue_unconfirmed')

  // Alla egna reserverade referenser förnyas (UNB, UNH, BGM, IDE, RFF+DM);
  // databasen kontrollerar att innehållet i övrigt är originalets.
  const { rawPayload } = renewEdifactWireReferences(message.raw_payload, allocateReference)
  const reference = readEdifactInterchangeReference(rawPayload)
  // The replacement is a new outbound message: it gets its own owner witness for
  // exactly the new payload, prepared the same way as an ordinary outbound send.
  // The database consumes it on insert; the original's witness is never reused.
  const ownerWitnessId = await prepareRequeueOwnerWitness({ companyId: input.companyId, actorUserId: input.actorUserId, message: message as RequeueSourceMessage, rawPayload })
  const { data, error } = await rpc('ediel_requeue_outbound_new_interchange_v1', {
    p_company_id: input.companyId, p_outbox_id: input.outboxId, p_actor_user_id: input.actorUserId,
    p_new_raw_payload: rawPayload, p_new_interchange_reference: reference, p_reason: reason,
    p_owner_witness_id: ownerWitnessId,
  })
  if (error) throw new Error(error.message ?? 'ediel_requeue_failed')
  const result = data as RequeueResult | null
  if (!result?.messageId || !result.outboxId || result.interchangeReference !== reference) throw new Error('ediel_requeue_unconfirmed')
  return result
}
