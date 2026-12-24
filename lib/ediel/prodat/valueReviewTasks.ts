// r4456: NY.23, NY.24, SV.01, R5.24
import 'server-only'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { reviewProdatValues } from '@/lib/ediel/prodat/outboundValueReview'

type Request = { environment: 'production' | 'test'; direction: 'inbound' | 'outbound'; page: number }
type Message = {
  id: string; company_id: string; environment: string; direction: string; message_family: string
  message_code: string; status: string; raw_payload: string | null; message_sent_at: string | null
  original_message_id: string | null
}
type Task = {
  messageId: string; messageCode: string; retry: boolean
  field: string; line: number; severity: 'error' | 'warning'; description: string
}
const outboundStates = ['draft', 'prepared', 'validated', 'validation_failed', 'failed', 'queued']
const historyInstructions = {
  '226': 'Jämför med motsvarande objekt i det ursprungliga meddelandet.',
  '319': 'Kontrollera att referensen finns i mottagarens register för objektet.',
  '325': 'Sök referensen bland tidigare meddelanden för samma objekt.',
  '262': 'Kontrollera vem som var balansansvarig före ändringen.',
}
const pageSize = 50

// Only fixed instructions and internal message references leave the server.
// A historical observation never becomes a dispatch or acknowledgement decision.
export async function readProdatValueTasks(input: Request) {
  const allOf = ['communication.read', 'customers.read']
  const { companyId, userId, permissions } = await requireAdminPageAccess({ allOf })
  if (!companyId || !isUuid(companyId) || !allOf.every(p => permissions.includes(p))) throw new Error('prodat_scope')
  const { environment, direction, page } = input
  if (!['production', 'test'].includes(environment) || !['inbound', 'outbound'].includes(direction) ||
    !Number.isSafeInteger(page * pageSize) || !Number.isInteger(page) || page < 1) throw new Error('prodat_filter')
  await assertEdielTenantActor({ companyId, actorUserId: userId, permission: 'communication.read' })
  const inbound = direction === 'inbound'
  let query = tenantSelect(companyId, 'ediel_messages',
    'id,company_id,environment,direction,message_family,message_code,status,raw_payload,message_sent_at,original_message_id')
    .eq('environment', environment).eq('message_standard', 'edifact').eq('message_family', 'PRODAT').eq('direction', direction)
  if (!inbound) query = query.in('status', outboundStates).is('message_sent_at', null)
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
    .range((page - 1) * pageSize, page * pageSize)
  if (error || !Array.isArray(data)) throw new Error('prodat_read')
  const rows = data.slice(0, pageSize) as unknown as Message[]
  const messages = new Map<string, Pick<Task, 'messageId' | 'messageCode' | 'retry'>>()
  const tasks: Task[] = []
  for (const row of rows) {
    if (!isUuid(row.id) || row.company_id !== companyId || row.environment !== environment ||
      row.direction !== direction || row.message_family !== 'PRODAT' ||
      (!inbound && (!outboundStates.includes(row.status) || row.message_sent_at !== null))) {
      throw new Error('prodat_row_scope')
    }
    const identity = {
      messageId: row.id, messageCode: /^Z\d\d[A-Z]{0,2}$/.test(row.message_code) ? row.message_code : 'PRODAT',
      retry: !inbound && Boolean(row.original_message_id),
    }
    messages.set(row.id, identity)
    try {
      if (!row.raw_payload) throw new Error('prodat_missing')
      const findings = reviewProdatValues(row.raw_payload, direction)
      for (const { field, line, severity, description } of findings) {
        tasks.push({ ...identity, field, line, severity: inbound ? 'warning' : severity, description })
      }
    } catch {
      tasks.push({ ...identity, field: '', line: 0, severity: 'warning',
        description: 'Meddelandet kunde inte prövas. Kontrollera om underlaget är tillgängligt.' })
    }
  }

  let historyUnavailable = false
  if (inbound && messages.size) {
    try {
      const result = await reviewRpc('gridex_prodat_received_value_reviews_v1', {
        p_company_id: companyId, p_actor_user_id: userId, p_environment: environment,
        p_message_ids: [...messages.keys()],
      })
      if (result.error || !Array.isArray(result.data)) throw new Error('prodat_history')
      const history = result.data.map((item): Task => {
        const identity = messages.get(item?.messageId)
        if (!identity || item.environment !== environment || !Number.isSafeInteger(item.lineIndex) || item.lineIndex < 0 ||
          typeof item.field !== 'string' || !Object.hasOwn(historyInstructions, item.field)) throw new Error('prodat_history_scope')
        return { ...identity, field: item.field, line: item.lineIndex + 1, severity: 'warning',
          description: historyInstructions[item.field as keyof typeof historyInstructions] }
      })
      tasks.push(...history)
    } catch {
      historyUnavailable = true
    }
  }
  return { tasks, historyUnavailable, hasNext: data.length > pageSize, checked: rows.length }
}
