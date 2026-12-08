// Operatörsåtgärden "köa om" (rättningsplanen steg 4, G2-A-OMSANDNING-UNB).
// En blockerad, misslyckad eller osäker sändning köas om som ett nytt
// meddelande och en ny outbox-post med samma affärsinnehåll och nytt UNB/0020.
// Originalet ändras aldrig; ersättningen journalförs av databasen.
import { supabaseService } from '@/lib/supabase/service'
import { buildEdielInterchangeReference } from '@/lib/ediel/core/referenceRegistry'
import { isRequeueableOutboundStatus, readEdifactInterchangeReference, renewEdifactWireReferences } from '@/lib/ediel/outbox/interchangeReissue'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type RequeueResult = { requeueId: string; messageId: string; outboxId: string; interchangeReference: string }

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
    .from('ediel_messages').select('id,company_id,direction,status,raw_payload,interchange_reference')
    .eq('id', String(outbox.ediel_message_id)).eq('company_id', input.companyId).maybeSingle()
  if (messageError) throw messageError
  if (!message || message.direction !== 'outbound' || typeof message.raw_payload !== 'string') throw new Error('ediel_requeue_message_not_found')
  if (!isRequeueableOutboundStatus(outbox.status) && message.status !== 'delivery_uncertain') throw new Error('ediel_requeue_status_not_requeueable')

  // Alla egna reserverade referenser förnyas (UNB, UNH, BGM, IDE, RFF+DM);
  // databasen kontrollerar att innehållet i övrigt är originalets.
  const { rawPayload } = renewEdifactWireReferences(message.raw_payload, allocateReference)
  const reference = readEdifactInterchangeReference(rawPayload)
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc('ediel_requeue_outbound_new_interchange_v1', {
    p_company_id: input.companyId, p_outbox_id: input.outboxId, p_actor_user_id: input.actorUserId,
    p_new_raw_payload: rawPayload, p_new_interchange_reference: reference, p_reason: reason,
  })
  if (error) throw new Error(error.message ?? 'ediel_requeue_failed')
  const result = data as RequeueResult | null
  if (!result?.messageId || !result.outboxId || result.interchangeReference !== reference) throw new Error('ediel_requeue_unconfirmed')
  return result
}
