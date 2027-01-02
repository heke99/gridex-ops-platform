import { refusalTitle, rejectionNotice } from './gridOwnerRejection'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { PRODAT_APERAK_APPLICATION_TEXTS, PRODAT_APERAK_FIELD_NAMES } from '@/lib/ediel/prodat/prodatAperakText'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

const CUSTOMER = new Set(['227', '228', '229', '231', '232', '316', '249'])
const INVOICEE = new Set(['250', '251', '252', '253', '317', '318'])
const FACILITY = new Set(['209', '233', '234', '235', '236', '237', '260'])

function fixText(field: string): string {
  if (CUSTOMER.has(field)) return 'Rätta kundens uppgifter på kundkortet.'
  if (INVOICEE.has(field)) return 'Rätta fakturamottagaren.'
  if (FACILITY.has(field)) return 'Rätta anläggningens uppgifter på kundkortet.'
  if (field === '210') return 'Kontrollera startdagen.'
  if (field === '262') return 'Be plattformsansvarig kontrollera vem som är bolagets balansansvariga.'
  return ''
}

/** Alla fel som nätägaren har angett, ett per rad. Nätägarens egna ord återges oförändrade. */
export function gridOwnerRejectionReasons(rawPayload: string | null | undefined): string[] {
  if (!rawPayload?.trim()) return []
  const wire = tokenizeEdifact(rawPayload)
  const errors: Array<{ code: string; field: string; text: string }> = []
  for (const segment of wire.segments) {
    if (segment.tag === 'ERC') {
      errors.push({ code: segmentComposite(segment, 1, wire.una)[0] ?? '', field: '', text: '' })
    } else if (segment.tag === 'FTX' && errors.length) {
      const own = errors[errors.length - 1]
      own.field ||= segmentComposite(segment, 3, wire.una)[0] ?? ''
      own.text ||= segmentComposite(segment, 4, wire.una).filter(Boolean).join(' ').trim()
    }
  }
  return [...new Set(errors.filter(({ code }) => code !== '100').map(({ code, field, text }) => {
    const name = Object.hasOwn(PRODAT_APERAK_FIELD_NAMES, field) ? PRODAT_APERAK_FIELD_NAMES[field] : null
    const known = code === '40' && Object.hasOwn(PRODAT_APERAK_APPLICATION_TEXTS, field) ? PRODAT_APERAK_APPLICATION_TEXTS[field] : null
    const what = known ? `${known}.` : name ? `Fel i uppgiften ${name}.` : 'Nätägaren har angett ett fel som systemet inte känner igen.'
    return [what, text && text !== known ? `Nätägaren skriver: "${text}".` : '', known ? '' : fixText(field)].filter(Boolean).join(' ')
  }))]
}

export type RejectionTask = Pick<CustomerOperationTaskRow, 'id' | 'company_id' | 'customer_id' | 'title' | 'task_type' | 'description' | 'metadata'>

/** Äldre uppgifter saknar skäl. Läs bara de svaren, samlat per bolag. */
export async function withRejectionReasons<T extends RejectionTask>(tasks: T[]): Promise<T[]> {
  const legacy = (task: T) => task.task_type === 'ediel_negative_aperak' && /^BGM (27|34)\b/.test(task.description ?? '')
  const ackOf = (task: T) => legacy(task) && task.company_id && typeof task.metadata?.inboundEdielMessageId === 'string'
    ? { companyId: task.company_id, id: task.metadata.inboundEdielMessageId } : null
  const wanted = new Map<string, Set<string>>()
  for (const task of tasks) {
    const ack = ackOf(task)
    if (ack) wanted.set(ack.companyId, (wanted.get(ack.companyId) ?? new Set()).add(ack.id))
  }
  const reasons = new Map<string, ReturnType<typeof rejectionNotice>>()
  await mapWithConcurrency([...wanted], 6, async ([companyId, ids]) => {
    const { data, error } = await tenantSelect(companyId, 'ediel_messages', 'id,customer_id,raw_payload')
      .eq('direction', 'inbound').eq('message_family', 'APERAK').in('id', [...ids])
    if (error) {
      console.warn('[operation-tasks] rejection reasons unavailable', error.code ?? 'unknown')
      return
    }
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_id: string; raw_payload: string | null }>) {
      reasons.set(`${companyId}:${row.customer_id}:${row.id}`, rejectionNotice(row.raw_payload))
    }
  })
  return tasks.map(task => {
    if (!legacy(task)) return task
    const ack = ackOf(task)
    const notice = (ack && reasons.get(`${ack.companyId}:${task.customer_id}:${ack.id}`)) ?? rejectionNotice(null)
    return { ...task, title: refusalTitle, description: notice.description,
      metadata: { ...task.metadata, rejectionCodes: notice.rejectionCodes || task.description?.split('.')[0] } }
  })
}

/** Skälen för ett nekat byte. Tomt när svaret inte finns eller inte kan tolkas. */
export async function readSwitchRejection(companyId: string, switchRequestId: string, originalId: string | null): Promise<string[]> {
  if (!originalId) return []
  const original = await tenantSelect(companyId, 'ediel_messages', 'related_message_id')
    .eq('id', originalId).eq('switch_request_id', switchRequestId).eq('direction', 'outbound').maybeSingle()
  if (original.error) throw original.error
  const ackId = (original.data as unknown as { related_message_id: string | null } | null)?.related_message_id
  if (!ackId) return []
  const ack = await tenantSelect(companyId, 'ediel_messages', 'raw_payload')
    .eq('id', ackId).eq('direction', 'inbound').eq('message_family', 'APERAK').maybeSingle()
  if (ack.error) throw ack.error
  return gridOwnerRejectionReasons((ack.data as unknown as { raw_payload: string | null } | null)?.raw_payload)
}
