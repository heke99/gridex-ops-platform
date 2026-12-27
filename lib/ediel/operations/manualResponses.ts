// r4456: KQ7, SV.02
import 'server-only'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { canWriteOperationTaskCompany } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

export const STOPPED_RESPONSE = 'response_stopped_by_company_status'
const unanswered = 'ediel_prodat_311_unanswered'
const expired = 'ediel_prodat_edition_expired'
const labels: Record<string, string> = {
  [STOPPED_RESPONSE]: 'Bolagets status stoppade kvittensen. Kontrollera om svaret fortfarande behövs.',
  [unanswered]: 'Fel eller saknad uppgift i fält 311. Kontrollera bolagets roll och vilket svar som krävs.',
  [expired]: 'PRODAT-utgåvan gäller inte längre. Kontrollera om ett nytt meddelande behövs.',
}
type Item = { id: string; company_id: string; issue_type: string; ediel_message_id: string; updated_at: string;
  payload: { outboxId?: string; environment?: string } | null }
type Message = { id: string; company_id: string; environment: string; direction: string; message_family: string;
  message_code: string; message_received_at: string | null; message_sent_at: string | null }
const fields = 'id,company_id,issue_type,ediel_message_id,updated_at,payload'
const messageFields = 'id,company_id,environment,direction,message_family,message_code,message_received_at,message_sent_at'
const open = ['open','in_review']

// Directly reading the source as the operator keeps protected messages behind their own RLS.
async function sources(companyId: string, rows: Item[]) {
  const session = await createSupabaseServerClient()
  const ids = [...new Set(rows.map(row => row.ediel_message_id).filter(isUuid))]
  if (!ids.length) return new Map<string,Message>()
  const { data, error } = await session.from('ediel_messages').select(messageFields).eq('company_id',companyId).in('id',ids)
  if (error || !data || data.some(row => row.company_id !== companyId || !ids.includes(row.id))) throw new Error('Källan kunde inte verifieras.')
  return new Map((data as Message[]).map(row => [row.id,row]))
}
function stopped(item: Item, message: Message) {
  return item.issue_type === STOPPED_RESPONSE && message.direction === 'outbound' && message.message_sent_at === null
    && (['APERAK','CONTRL','UTILTS_ERR'].includes(message.message_family) || (message.message_family === 'UTILTS' && message.message_code?.trim().toUpperCase() === 'ERR'))
    && item.payload?.environment === message.environment && isUuid(item.payload?.outboxId)
}

async function decidable(companyId: string, rows: Item[], messages: Map<string,Message>) {
  const candidates = rows.filter(item => {
    const message = messages.get(item.ediel_message_id)
    return message && stopped(item,message)
  })
  const ids = new Set<string>()
  if (!candidates.length) return ids
  const boxes = await tenantSelect(companyId,'ediel_outbox',
    'id,company_id,ediel_message_id,environment,status,sent_at,attempts,send_attempt_count,current_send_attempt_id,blocked_reason,locked_by,locked_at')
    .in('id',candidates.map(item => item.payload!.outboxId!))
  if (boxes.error || !boxes.data) return ids
  for (const item of candidates) {
    const row = (boxes.data as Record<string,unknown>[]).find(box => box?.id === item.payload!.outboxId)
    if (row && row.company_id === companyId && row.ediel_message_id === item.ediel_message_id
      && row.environment === item.payload?.environment && row.status === 'blocked_tenant_state'
      && row.sent_at === null && row.send_attempt_count === 0 && row.attempts === 0
      && row.current_send_attempt_id === null && row.locked_by === null && row.locked_at === null
      && row.blocked_reason !== 'customer_processing_restricted') ids.add(item.id)
  }
  return ids
}

export async function listManualResponses(companyId: string, page = 1) {
  const actor = await requirePlatformAdminAccess()
  if (!isUuid(companyId) || actor.companyId !== companyId) throw new Error('Välj rätt bolag.')
  const offset = (page-1)*100
  const query = tenantSelect(companyId,'ediel_manual_review_items',fields)
    .in('issue_type',Object.keys(labels)).in('status',open).order('created_at',{ascending:true}).order('id')
  const { data, error } = await (offset ? query.range(offset,offset+100) : query.limit(101))
  if (error || !data) throw new Error('Uppgifterna är inte tillgängliga.')
  const rows = data.slice(0,100) as unknown as Item[]
  if (rows.some(item => item.company_id !== companyId || !Object.hasOwn(labels,item.issue_type))) throw new Error('Fel uppgift.')
  const messages = await sources(companyId,rows)
  const writable = await canWriteOperationTaskCompany(await createSupabaseServerClient(),companyId)
  const decisions = writable ? await decidable(companyId,rows,messages) : new Set<string>()
  const items = rows.flatMap(item => {
    const message = messages.get(item.ediel_message_id)
    if (!message) return []
    let dueAt: string | null = null
    if (item.issue_type === unanswered && message.direction === 'inbound' && message.message_family === 'PRODAT' &&
      message.message_code && message.message_code !== 'Z01' && message.message_received_at) {
      try { dueAt = addEdielAckDeadline(new Date(message.message_received_at)).toISOString() }
      catch { /* No inferred time when the anchor or the rule is missing. */ }
    }
    return [{ id:item.id, messageId:message.id, label:labels[item.issue_type], dueAt, expired:item.issue_type === STOPPED_RESPONSE,
      version:item.updated_at, issueType:item.issue_type,
      canDecide:decisions.has(item.id) || (writable && message.message_family==='PRODAT' &&
        ((item.issue_type===unanswered && message.direction==='inbound') ||
          (item.issue_type===expired && ['inbound','outbound'].includes(message.direction)))) }]
  })
  const extra = await listFollowUps(companyId,offset,writable).catch(() => null)
  return { items, page, followUps:extra?.rows ?? null, hasNext:data.length>100 || extra?.more===true }
}

export async function verifyManualResponse(companyId: string, id: string, messageId: string, version: string, type: string) {
  const { data, error } = await tenantSelect(companyId,'ediel_manual_review_items',fields)
    .eq('id',id).eq('ediel_message_id',messageId).eq('updated_at',version).eq('issue_type',type).in('status',open).maybeSingle()
  const item = data as unknown as Item | null
  if (error || !item || item.company_id !== companyId || item.id !== id || item.ediel_message_id !== messageId) return false
  const messages = await sources(companyId,[item])
  const message = messages.get(messageId)
  if (!message || item.issue_type!==type) return false
  if (type===STOPPED_RESPONSE) return (await decidable(companyId,[item],messages)).has(item.id)
  return message.message_family==='PRODAT' && ((type===unanswered && message.direction==='inbound') ||
    (type===expired && ['inbound','outbound'].includes(message.direction)))
}

const receiptReviews = new Map([
  ['ediel_negative_contrl', 'Negativ CONTRL. Kontrollera felet i överföringen och dokumentera hur det hanterades.'],
  ['ediel_negative_aperak', 'Negativ APERAK. Kontrollera orsaken med motparten innan du avslutar granskningen.'],
  ['ediel_inbound_ack_conflict', 'Motstridiga kvittenser. Jämför avsändare, referenser och meddelanden.'],
  ['ediel_unmatched_ack', 'Kvittensen saknar matchning. Kontrollera vilken överföring den hör till.'],
  ['ediel_invalid_ack', 'Ogiltig kvittens. Kontrollera format och meddelandereferens.'],
])
const monitored = new Map([
  ['ediel_resend_contact', 'Uppföljning av omsändning. Kontrollera kontakten med motparten i meddelandet.'],
  ['ediel_utilts_meter_value_review', 'Mätvärden kräver granskning. Kontrollera mätpunkt, period och serie.'],
  ['ediel_outbox_reconciliation', 'Oklart sändningsläge. Stäm av överföringen mot utkorgen före en ny åtgärd.'],
])

type FollowUp = { id:string; company_id:string; issue_type:string; updated_at:string; ediel_message_id:string|null; mail_id:string|null; receipt_matches:boolean; status:string }

async function listFollowUps(companyId:string,offset:number,writable:boolean) {
  const request = tenantSelect(companyId,'gridex_ediel_follow_ups_v1',
    'id,company_id,issue_type,updated_at,ediel_message_id,mail_id,receipt_matches,status').order('created_at',{ascending:true}).order('id')
  const { data,error } = await (offset ? request.range(offset,offset+100) : request.limit(101))
  if (error || !data) throw new Error('Granskningarna kunde inte läsas.')
  const rows = data.slice(0,100) as unknown as FollowUp[]
  if (rows.some(row => row.company_id!==companyId || !open.includes(row.status))) throw new Error('Fel bolag eller status.')
  const client = await createSupabaseServerClient()
  // Verify access through the current session. A stored identifier is never enough to show a link.
  const visible = async (table:'ediel_messages'|'inbound_email_messages',values:(string|null)[]) => {
    const ids = new Set(values.filter((id):id is string=>isUuid(id)))
    if (!ids.size) return new Set<string>()
    const result = await client.from(table).select('id,company_id').eq('company_id',companyId).in('id',[...ids])
    if (result.error || !result.data || result.data.some(r=>r.company_id!==companyId || !ids.has(r.id))) {
      throw new Error('Källan kunde inte verifieras.')
    }
    return new Set(result.data.map(row=>row.id))
  }
  const [messages,emails] = await Promise.all([visible('ediel_messages',rows.map(r=>r.ediel_message_id)),
    visible('inbound_email_messages',rows.map(r=>r.mail_id))])
  return { more:data.length>100, rows:rows.map(row=>{
    const mailId = row.mail_id && emails.has(row.mail_id) ? row.mail_id : null
    const messageId = (!row.mail_id || mailId) && row.ediel_message_id && messages.has(row.ediel_message_id) ? row.ediel_message_id : null
    const canDecide = writable && !!messageId && row.receipt_matches === true && receiptReviews.has(row.issue_type)
    return { id:row.id, messageId, mailId, canDecide, version:row.updated_at, inReview:row.status==='in_review',
      type:canDecide ? row.issue_type : null,
      label:receiptReviews.get(row.issue_type) ?? monitored.get(row.issue_type) ?? 'Kontrollera meddelandets referenser och kopplingen till kunden.' }
  }) }
}

export async function visibleReceipt(companyId:string,itemId:string,messageId:string,type:string) {
  if (!receiptReviews.has(type)) return false
  const source = await tenantSelect(companyId,'gridex_ediel_follow_ups_v1','id,company_id,mail_id,receipt_matches')
    .eq('id',itemId).eq('ediel_message_id',messageId).eq('issue_type',type).maybeSingle()
  const row = source.data as unknown as FollowUp | null
  if (source.error || !row?.receipt_matches || row.id!==itemId || row.company_id!==companyId) return false
  const client = await createSupabaseServerClient()
  if (row.mail_id) {
    const mail = await client.from('inbound_email_messages').select('id,company_id')
      .eq('company_id',companyId).eq('id',row.mail_id).maybeSingle()
    if (mail.error || mail.data?.id!==row.mail_id || mail.data.company_id!==companyId) return false
  }
  const { data,error } = await client.from('ediel_messages').select('id,company_id')
    .eq('company_id',companyId).eq('id',messageId).maybeSingle()
  return !error && data?.id===messageId && data.company_id===companyId
}
