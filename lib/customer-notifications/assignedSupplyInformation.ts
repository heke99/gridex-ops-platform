// Information till kund med anvisat avtal (G2-ANVISAD-INFO; Elmarknadshandboken
// 26B s. 75-76, Z04A-SUPPLIER-INFO). Notisen köas direkt när anvisningen
// registreras; därefter schemaläggs kvartalsinformation som uppgifter. Frist och
// intervall kommer ur regelregistret (ANVISAD-INFO-FRIST). Efter 2027-06-30 finns
// inga anvisade avtal, och inga nya påminnelser schemaläggs. F260 berörs inte.
import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { editionHash, evaluateRule, param } from '@/lib/ediel/rules/registry'
import { enqueueCustomerLifecycleNotification } from '@/lib/customer-notifications/notificationOrchestrator'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

export const ASSIGNED_SUPPLY_INFO_TASK_TYPE = 'assigned_supply_quarterly_info'
export const ASSIGNED_SUPPLY_INFO_RULE = 'ANVISAD-INFO-FRIST' as const

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

function notValid(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith(`ediel_rule_not_valid:${ASSIGNED_SUPPLY_INFO_RULE}:`)
}

const STOCKHOLM_CLOCK = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

/** Lägger till hela månader i svensk kalender, behåller svenskt klockslag och stannar på månadens sista dag vid behov. */
export function addMonths(at: string | Date, months: number): Date {
  const from = new Date(at)
  if (!Number.isFinite(from.getTime()) || !Number.isInteger(months) || months < 1) throw new Error('assigned_supply_info_invalid_interval')
  const [year, month, day] = addMonthsIso(stockholmDateForInstant(from), months).split('-').map(Number)
  const [hour, minute, second] = STOCKHOLM_CLOCK.format(from).split(':').map(Number)
  let target: Date
  try {
    target = stockholmLocalToUtc({ year, month, day, hour, minute, second })
  } catch {
    // Klockslaget saknas eller finns två gånger när klockan ställs om. En timme senare är entydigt.
    target = stockholmLocalToUtc({ year, month, day, hour: hour + 1, minute, second })
  }
  target.setUTCMilliseconds(from.getUTCMilliseconds())
  return target
}

export type AssignedSupplyInformationPlan = {
  /** Senaste tidpunkt för den första notisen (utan dröjsmål). */
  initialDueAt: string
  /** Nästa kvartalsinformation, eller null när inga anvisade avtal finns då. */
  nextDueAt: string | null
  editionHash: string
  lage: 'logg' | 'aktiv' | 'manuell'
}

/**
 * Planen för en anvisning eller ett utskick vid `at`. null när regeln inte
 * gäller vid `at` (inga anvisade avtal efter 2027-06-30).
 */
export function planAssignedSupplyInformation(at: string | Date): AssignedSupplyInformationPlan | null {
  let result: ReturnType<typeof evaluateRule>
  try {
    result = evaluateRule(ASSIGNED_SUPPLY_INFO_RULE, { informeradAt: null, kontrolleradAt: null }, at)
  } catch (error) {
    if (notValid(error)) return null
    throw error
  }
  const initialDueAt = result.utfall.detalj?.fristTill
  if (!initialDueAt) throw new Error('assigned_supply_info_deadline_missing')
  const next = addMonths(at, param(ASSIGNED_SUPPLY_INFO_RULE, 'upprepningManader', at))
  let nextDueAt: string | null = next.toISOString()
  try {
    param(ASSIGNED_SUPPLY_INFO_RULE, 'upprepningManader', next)
  } catch (error) {
    if (!notValid(error)) throw error
    nextDueAt = null
  }
  return { initialDueAt, nextDueAt, editionHash: result.editionHash, lage: result.period.lage }
}

/**
 * Anvisningen är registrerad: köa kundnotisen direkt och schemalägg den första
 * kvartalsinformationen. Båda stegen är idempotenta per anvisningsmeddelande.
 */
export async function startAssignedSupplyInformation(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  sourceMessageId: string
  assignedAt: string
  startDate?: string | null
}): Promise<{ notice: 'queued' | 'skipped'; schedule: 'created' | 'existing' | 'not_applicable'; skippedReason?: string }> {
  if (!input.companyId) throw new Error('assigned_supply_info_company_required')
  const plan = planAssignedSupplyInformation(input.assignedAt)
  if (!plan) return { notice: 'skipped', schedule: 'not_applicable', skippedReason: 'rule_not_valid' }
  const notice = await enqueueCustomerLifecycleNotification({
    companyId: input.companyId,
    customerId: input.customerId,
    eventType: 'supply_period.assigned',
    sourceEventId: `assigned_supply:${input.sourceMessageId}`,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    payload: { ediel_message_id: input.sourceMessageId, start_date: input.startDate ?? null, initial_due_at: plan.initialDueAt },
  })
  let schedule: 'created' | 'existing' | 'not_applicable' = 'not_applicable'
  if (plan.nextDueAt) {
    const { data, error } = await rpc('gridex_schedule_assigned_supply_info_v1', {
      p_company_id: input.companyId,
      p_customer_id: input.customerId,
      p_site_id: input.siteId ?? null,
      p_metering_point_id: input.meteringPointId ?? null,
      p_source_ref: `ediel:${input.sourceMessageId}`,
      p_assigned_at: input.assignedAt,
      p_due_at: plan.nextDueAt,
      p_sequence: 1,
      p_rule_id: ASSIGNED_SUPPLY_INFO_RULE,
      p_edition_hash: plan.editionHash,
      p_period_mode: plan.lage,
    })
    if (error) throw new Error(`assigned_supply_info_schedule_failed:${error.message ?? 'okänt fel'}`)
    if (data !== 'created' && data !== 'existing') throw new Error('assigned_supply_info_schedule_unexpected_result')
    schedule = data
  }
  return { notice: notice.queued ? 'queued' : 'skipped', schedule, ...(notice.skippedReason ? { skippedReason: notice.skippedReason } : {}) }
}

export type AssignedSupplyDelivery = {
  state: 'queued' | 'failed'
  jobId: string
  sourceEventId: string
  attempt: number
  stillAssigned: boolean
  actorUserId: string | null
  queuedAt: string
  failure?: string
}

export const ASSIGNED_SUPPLY_ALREADY_QUEUED = 'Informationen är redan köad. Uppgiften stängs när mejlet har skickats.'

/**
 * Kvartalsinformationen köas. Uppgiften är öppen tills mejlet har skickats
 * (reconcileAssignedSupplyDeliveries), och ett nytt försök får ett eget nummer.
 */
export async function sendAssignedSupplyQuarterlyInformation(input: {
  companyId: string
  taskId: string
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  sentAt: string
  stillAssigned: boolean
  actorUserId: string | null
}): Promise<{ taskId: string; jobId: string }> {
  if (!input.companyId) throw new Error('assigned_supply_info_company_required')
  const found = await tenantSelect(input.companyId, 'customer_operation_tasks', 'id,status,metadata')
    .eq('id', input.taskId).eq('customer_id', input.customerId).eq('task_type', ASSIGNED_SUPPLY_INFO_TASK_TYPE).maybeSingle()
  if (found.error) throw found.error
  const task = found.data as unknown as { status: string; metadata: Record<string, unknown> | null } | null
  if (!task) throw new Error('assigned_supply_info_task_not_in_company')
  if (['completed', 'done', 'cancelled'].includes(task.status)) throw new Error('assigned_supply_info_task_closed')
  const previous = task.metadata?.delivery as AssignedSupplyDelivery | undefined
  if (previous?.state === 'queued') throw new Error(ASSIGNED_SUPPLY_ALREADY_QUEUED)
  const attempt = (previous?.attempt ?? 0) + 1
  const sourceEventId = `assigned_supply_quarterly:${input.taskId}${attempt > 1 ? `:${attempt}` : ''}`
  const notice = await enqueueCustomerLifecycleNotification({
    companyId: input.companyId,
    customerId: input.customerId,
    eventType: 'supply_period.assigned_quarterly',
    sourceEventId,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    payload: { task_id: input.taskId },
  })
  if (!notice.queued || !notice.jobId) throw new Error(`assigned_supply_info_notice_not_queued:${notice.skippedReason ?? 'okänt skäl'}`)
  const delivery: AssignedSupplyDelivery = { state: 'queued', jobId: notice.jobId, sourceEventId, attempt, stillAssigned: input.stillAssigned,
    actorUserId: input.actorUserId, queuedAt: input.sentAt }
  const marked = await tenantUpdate(input.companyId, 'customer_operation_tasks', {
    status: 'in_progress', metadata: { ...task.metadata, delivery }, updated_at: input.sentAt, updated_by: input.actorUserId,
  }).eq('id', input.taskId).eq('status', task.status).select('id').maybeSingle()
  if (marked.error) throw marked.error
  if (!marked.data) throw new Error('assigned_supply_info_task_changed')
  return { taskId: input.taskId, jobId: notice.jobId }
}

/** Mejlet har skickats: stäng uppgiften och schemalägg nästa utskick när kunden fortfarande har anvisat avtal. */
export async function completeAssignedSupplyQuarterlyInformation(input: {
  companyId: string
  taskId: string
  jobId: string
  sentAt: string
  stillAssigned: boolean
  actorUserId: string | null
}): Promise<{ taskId: string; nextTaskId: string | null; onTime: boolean }> {
  const plan = planAssignedSupplyInformation(input.sentAt)
  const { data, error } = await rpc('gridex_complete_assigned_supply_info_v1', {
    p_company_id: input.companyId,
    p_task_id: input.taskId,
    p_sent_at: input.sentAt,
    p_notification_job_id: input.jobId,
    p_next_due_at: input.stillAssigned && plan ? plan.nextDueAt : null,
    p_edition_hash: plan?.editionHash ?? editionHash(),
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(`assigned_supply_info_complete_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? {}) as { taskId?: string; nextTaskId?: string | null; onTime?: boolean }
  if (!row.taskId) throw new Error('assigned_supply_info_complete_unexpected_result')
  return { taskId: row.taskId, nextTaskId: row.nextTaskId ?? null, onTime: row.onTime === true }
}
