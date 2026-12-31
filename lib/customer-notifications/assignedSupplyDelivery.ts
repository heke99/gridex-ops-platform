// Uppföljning av information till kunder med anvisat avtal. FL-03: kvartalsuppgiften stängs först när mejlet har skickats.
// PROD-03: kunde informationen inte startas vid anvisningen görs ett nytt försök tills det lyckas.
import { closeStaffTask, openStaffTaskOnce } from '@/lib/operations/staffTask'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import {
  ASSIGNED_SUPPLY_INFO_TASK_TYPE, completeAssignedSupplyQuarterlyInformation, startAssignedSupplyInformation, type AssignedSupplyDelivery,
} from './assignedSupplyInformation'

const START_FAILED = 'assigned_supply_info_not_started'
const BOUNCED = 'assigned_supply_info_bounced'
type StartInput = Parameters<typeof startAssignedSupplyInformation>[0]
type Task = { id: string; company_id: string; customer_id: string; task_type: string; status: string; metadata: Record<string, unknown> }

/** Startar informationen. Misslyckas det sparas en uppgift med allt som behövs för nästa försök. */
export async function startAssignedSupplyInformationDurably(input: StartInput): Promise<void> {
  try {
    await startAssignedSupplyInformation(input)
  } catch (error) {
    console.warn('[assigned-supply] information vid anvisning kunde inte startas', error)
    await openStaffTaskOnce({
      companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, meteringPointId: input.meteringPointId,
      taskType: START_FAILED, eventKey: input.sourceMessageId, title: 'Kunden har inte fått information om sitt anvisade avtal',
      description: 'Informationen kunde inte köas. Systemet försöker igen automatiskt. Finns uppgiften kvar i morgon: kontakta kunden och meddela driften.',
      priority: 'urgent', metadata: { start: input },
    })
  }
}

type Outcome = { state: 'sent'; sentAt: string } | { state: 'failed'; reason: string } | { state: 'waiting' }
const NOT_SENT = new Set(['failed', 'cancelled', 'blocked', 'skipped', 'bounced', 'complained'])

async function deliveryOutcome(companyId: string, delivery: AssignedSupplyDelivery): Promise<Outcome> {
  const log = await tenantSelect(companyId, 'communication_logs', 'status,sent_at,created_at').eq('metadata->>source_event_id', delivery.sourceEventId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (log.error) throw log.error
  const mail = log.data as unknown as { status: string; sent_at: string | null; created_at: string } | null
  if (mail && ['sent', 'delivered'].includes(mail.status)) return { state: 'sent', sentAt: mail.sent_at ?? mail.created_at }
  if (mail && NOT_SENT.has(mail.status)) return { state: 'failed', reason: mail.status === 'bounced' ? 'Mejlet kom i retur.' : 'Mejlet kunde inte skickas.' }
  if (mail) return { state: 'waiting' }
  const job = await tenantSelect(companyId, 'customer_operation_jobs', 'status').eq('id', delivery.jobId).maybeSingle()
  if (job.error) throw job.error
  const status = (job.data as unknown as { status: string } | null)?.status
  return status && ['queued', 'running', 'waiting_response', 'delivery_uncertain'].includes(status)
    ? { state: 'waiting' } : { state: 'failed', reason: 'Inget mejl skickades. Kontrollera kundens e-postadress.' }
}

async function settleQuarterly(task: Task): Promise<'completed' | 'reopened' | 'waiting'> {
  const delivery = task.metadata.delivery as AssignedSupplyDelivery
  const outcome = await deliveryOutcome(task.company_id, delivery)
  if (outcome.state === 'sent') {
    await completeAssignedSupplyQuarterlyInformation({ companyId: task.company_id, taskId: task.id, jobId: delivery.jobId, sentAt: outcome.sentAt,
      stillAssigned: delivery.stillAssigned, actorUserId: delivery.actorUserId })
    return 'completed'
  }
  // Väntande rader läggs sist, så att de inte skymmer nyare.
  const failed = outcome.state === 'failed'
  const { error } = await tenantUpdate(task.company_id, 'customer_operation_tasks', {
    ...(failed ? { status: 'open', metadata: { ...task.metadata, delivery: { ...delivery, state: 'failed', failure: outcome.reason } } } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', task.id).eq('status', 'in_progress')
  if (error) throw error
  return failed ? 'reopened' : 'waiting'
}

/** Mejl som kommer i retur efter att uppgiften stängts ger personalen en ny uppgift. */
async function reportBounce(task: Task): Promise<'bounced' | 'delivered'> {
  const outcome = await deliveryOutcome(task.company_id, task.metadata.delivery as AssignedSupplyDelivery)
  if (outcome.state !== 'failed') return 'delivered'
  await openStaffTaskOnce({ companyId: task.company_id, customerId: task.customer_id, taskType: BOUNCED, eventKey: task.id,
    title: 'Kvartalsinformationen nådde inte kunden', description: `${outcome.reason} Kontrollera adressen och lämna informationen på annat sätt.` })
  return 'bounced'
}

/** Körs av det schemalagda jobbet för alla bolag. Varje rad läses och skrivs i sitt eget bolag. */
export async function reconcileAssignedSupplyDeliveries(limit = 50) {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString()
  const tasks = () => supabaseService.from('customer_operation_tasks').select('id,company_id,customer_id,task_type,status,metadata')
  const reads = await Promise.all([
    tasks().eq('task_type', START_FAILED).eq('status', 'open').order('updated_at', { ascending: true }).limit(limit),
    tasks().eq('task_type', ASSIGNED_SUPPLY_INFO_TASK_TYPE).eq('status', 'in_progress').eq('metadata->delivery->>state', 'queued')
      .order('updated_at', { ascending: true }).limit(limit),
    tasks().eq('task_type', ASSIGNED_SUPPLY_INFO_TASK_TYPE).eq('status', 'completed').eq('metadata->delivery->>state', 'queued')
      .gt('resolved_at', since).order('resolved_at', { ascending: false }).limit(1000),
  ])
  for (const read of reads) if (read.error) throw read.error
  const results: Array<{ taskId: string; state: string }> = []
  for (const task of reads.flatMap((read) => read.data ?? []) as unknown as Task[]) {
    try {
      let state: string
      if (task.status === 'completed') state = await reportBounce(task)
      else if (task.task_type === START_FAILED) {
        await startAssignedSupplyInformation({ ...task.metadata.start as StartInput, companyId: task.company_id, customerId: task.customer_id })
        await closeStaffTask({ companyId: task.company_id, taskType: START_FAILED, eventKey: String(task.metadata.eventKey) })
        state = 'started'
      } else state = await settleQuarterly(task)
      results.push({ taskId: task.id, state })
    } catch (error) {
      console.error('[assigned-supply] uppföljning misslyckades', { taskId: task.id, error })
      // Raden läggs sist, så att den inte skymmer andra.
      await tenantUpdate(task.company_id, 'customer_operation_tasks', { updated_at: new Date().toISOString() }).eq('id', task.id).in('status', ['open', 'in_progress'])
      results.push({ taskId: task.id, state: 'error' })
    }
  }
  return { processed: results.length, results }
}
