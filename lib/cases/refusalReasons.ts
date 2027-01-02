import 'server-only'
import { checkWithOwner, missingReason, rejectionEvidence, refusalTitle } from '@/lib/operations/gridOwnerRejection'
import { withRejectionReasons, type RejectionTask } from '@/lib/operations/rejectionReasons'
import { readByIds } from '@/lib/db/completeRead'
import type { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { plainText } from './casePresentation'

export type Refusal = { reason: string; step?: string; codes?: string }

// I en bytesrad kan flera fel tillhöra olika kunder. Återge bara en säker orsak.
// Ett okänt eller ofullständigt svar ska inte leda till en uppmaning att skicka om.
function switchRefusal(raw: string | null): Refusal {
  const { errors, reason, step } = rejectionEvidence(raw)
  return errors === 1 && reason ? { reason, step } : { reason: '', step: checkWithOwner }
}

export function switchRefusalReason(raw: string | null) {
  return switchRefusal(raw).reason || null
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>
type Message = { id: string; company_id: string; related_message_id: string | null; ack_outcome: string | null; message_family: string; direction: string }

/**
 * Skälen för de nekade bytena på sidan, lästa samlat. Läsarens egna rättigheter avgör vilka svar som får läsas.
 * Själva meddelandet är stängt för inloggade. Servern läser det bara för de svaren, inom ärendets bolag.
 */
export async function readSwitchRefusals(client: Client, rows: ReadonlyArray<{ id: string; company_id: string }>): Promise<Map<string, Refusal>> {
  if (rows.length === 0) return new Map()
  const company = new Map(rows.map(row => [row.id, row.company_id]))
  const switches = await readByIds<{ id: string; company_id: string; outbound_z03_message_id: string | null }>([...company.keys()], (ids, from, to) =>
    client.from('supplier_switch_requests').select('id,company_id,outbound_z03_message_id').in('id', ids).order('id').range(from, to))
  const messages = async (ids: Array<string | null>) => new Map((await readByIds<Message>([...new Set(ids.filter((id): id is string => Boolean(id)))], (chunk, from, to) =>
    client.from('ediel_messages').select('id,company_id,related_message_id,ack_outcome,message_family,direction').in('id', chunk).order('id').range(from, to)))
    .map(message => [message.id, message]))
  const sent = await messages(switches.map(row => row.outbound_z03_message_id))
  const answers = await messages([...sent.values()].filter(message => message.ack_outcome === 'negative').map(message => message.related_message_id))
  const refusals = switches.flatMap(row => {
    const answer = answers.get(sent.get(row.outbound_z03_message_id ?? '')?.related_message_id ?? '')
    if (!answer || answer.company_id !== company.get(row.id) || answer.direction !== 'inbound' || answer.message_family !== 'APERAK') return []
    return [{ switchId: row.id, companyId: answer.company_id, answerId: answer.id }]
  })
  const originals = new Map<string, string | null>()
  for (const companyId of new Set(refusals.map(row => row.companyId))) {
    const ids = [...new Set(refusals.flatMap(row => row.companyId === companyId ? [row.answerId] : []))]
    const own = await readByIds<{ id: string; raw_payload: string | null }>(ids, (chunk, from, to) =>
      tenantSelect(companyId, 'ediel_messages', 'id,raw_payload').in('id', chunk).order('id').range(from, to))
    for (const row of own) originals.set(row.id, row.raw_payload)
  }
  return new Map(refusals.map(row => [row.switchId, switchRefusal(originals.get(row.answerId) ?? null)]))
}

type TaskRow = { source: string; id: string; company_id: string | null; customer_id: string | null; kind: string | null; title: string | null; message: string | null }

export function isRefusalTask(row: TaskRow) {
  return row.source === 'customer_operation_tasks' && row.kind === 'ediel_negative_aperak'
    && (row.title === refusalTitle || /^BGM (27|34)\b/.test(row.message ?? ''))
}

/** Samma lydelse på kundkortet och i Ärenden. Hämta originalet enbart för äldre uppgifter. */
export async function readTaskRefusals(client: Client, rows: TaskRow[], technical: boolean): Promise<Map<string, Refusal>> {
  const refusals = rows.filter(isRefusalTask)
  const ids = refusals.filter(row => technical || row.title !== refusalTitle).map(row => row.id)
  const tasks = await readByIds<RejectionTask>(ids, (chunk, from, to) => client.from('customer_operation_tasks')
    .select('id,company_id,customer_id,title,description,task_type,metadata').eq('task_type', 'ediel_negative_aperak')
    .in('id', chunk).order('id').range(from, to))
  const own = new Map((await withRejectionReasons(tasks)).map(task => [task.id, task]))
  return new Map(refusals.map(row => {
    const task = own.get(row.id)
    const match = task && task.company_id === row.company_id && task.customer_id === row.customer_id ? task : null
    const saved = row.title === refusalTitle ? row.message : match?.description
    const [reason, step] = saved?.split('\n') ?? []
    const codes = match?.metadata?.rejectionCodes
    return [row.id, { reason: plainText(reason) ?? missingReason, step: plainText(step) ?? checkWithOwner,
      codes: technical && typeof codes === 'string' ? codes : undefined }]
  }))
}
