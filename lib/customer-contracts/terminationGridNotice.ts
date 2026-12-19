// Anmälan av uppsägning till nätföretaget samma dag (G2-UPPSAGNING-2027;
// elmarknadslagen 12 kap. 12 §, Svk37). Fristen kommer ur regelregistret
// (UPPSAGNING-ANMALAN-FRIST); här finns ingen egen frist. Uppgiften skapas när
// uppsägningen registreras, kvittot registreras i admin och bevakningen lyfter
// en uppgift som inte är klar efter fristen.
import { evaluateRule } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'

export const GRID_TERMINATION_NOTICE_TASK_TYPE = 'grid_termination_notice'
export const GRID_TERMINATION_NOTICE_RULE = 'UPPSAGNING-ANMALAN-FRIST' as const
export const GRID_TERMINATION_NOTICE_EVENTS = ['termination_notice_received', 'terminated'] as const
export type GridTerminationNoticeEvent = (typeof GRID_TERMINATION_NOTICE_EVENTS)[number]

export type GridTerminationNoticePlan = {
  dueAt: string
  ruleId: typeof GRID_TERMINATION_NOTICE_RULE
  editionHash: string
  periodFrom: string
  lage: 'logg' | 'aktiv' | 'manuell'
}

export function isGridTerminationNoticeEvent(value: unknown): value is GridTerminationNoticeEvent {
  return typeof value === 'string' && (GRID_TERMINATION_NOTICE_EVENTS as readonly string[]).includes(value)
}

function notValid(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith(`ediel_rule_not_valid:${GRID_TERMINATION_NOTICE_RULE}:`)
}

/**
 * Fristen för en uppsägning som registreras vid `registeredAt`. null när
 * lagkravet inte gäller den dagen (före 2027-01-01).
 */
export function planGridTerminationNotice(registeredAt: string | Date): GridTerminationNoticePlan | null {
  let result: ReturnType<typeof evaluateRule>
  try {
    result = evaluateRule(GRID_TERMINATION_NOTICE_RULE, { anmaldAt: null, kontrolleradAt: null }, registeredAt)
  } catch (error) {
    if (notValid(error)) return null
    throw error
  }
  const dueAt = result.utfall.detalj?.fristTill
  if (!dueAt || !result.period.giltigFran) throw new Error('grid_termination_notice_deadline_missing')
  return { dueAt, ruleId: GRID_TERMINATION_NOTICE_RULE, editionHash: result.editionHash, periodFrom: result.period.giltigFran, lage: result.period.lage }
}

/** Bevakningens utfall för en anmälan: pass, fail (för sent eller saknas) eller pending. */
export function evaluateGridTerminationNotice(input: { registeredAt: string; notifiedAt: string | null; checkedAt: string }) {
  return evaluateRule(GRID_TERMINATION_NOTICE_RULE, { anmaldAt: input.notifiedAt, kontrolleradAt: input.checkedAt }, input.registeredAt)
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

/**
 * Skapar uppgiften för en registrerad uppsägning. Idempotent per avtal och bolag.
 * 'not_applicable' när lagkravet inte gäller vid registreringen.
 */
export async function ensureGridTerminationNoticeTask(input: {
  companyId: string
  contractId: string
  sourceEvent: GridTerminationNoticeEvent
  registeredAt: string
}): Promise<'created' | 'existing' | 'not_applicable'> {
  if (!input.companyId) throw new Error('grid_termination_notice_company_required')
  const plan = planGridTerminationNotice(input.registeredAt)
  if (!plan) return 'not_applicable'
  const { data, error } = await rpc('gridex_record_termination_grid_notice_task_v1', {
    p_company_id: input.companyId,
    p_customer_contract_id: input.contractId,
    p_registered_at: input.registeredAt,
    p_due_at: plan.dueAt,
    p_rule_id: plan.ruleId,
    p_edition_hash: plan.editionHash,
    p_period_from: plan.periodFrom,
    p_period_mode: plan.lage,
    p_source_event: input.sourceEvent,
  })
  if (error) throw new Error(`grid_termination_notice_task_failed:${error.message ?? 'okänt fel'}`)
  if (data !== 'created' && data !== 'existing') throw new Error('grid_termination_notice_task_unexpected_result')
  return data
}

/** Registrerar kvittot för anmälan (kanal, referens och tidpunkt). */
export async function completeGridTerminationNotice(input: {
  companyId: string
  taskId: string
  notifiedAt: string
  channel: string
  receiptReference: string
  actorUserId: string | null
  recordedAt: string
}): Promise<{ taskId: string; contractId: string | null; onTime: boolean }> {
  if (!input.companyId) throw new Error('grid_termination_notice_company_required')
  const { data, error } = await rpc('gridex_complete_termination_grid_notice_v1', {
    p_company_id: input.companyId,
    p_task_id: input.taskId,
    p_notified_at: input.notifiedAt,
    p_channel: input.channel,
    p_receipt_reference: input.receiptReference,
    p_actor_user_id: input.actorUserId,
    p_recorded_at: input.recordedAt,
  })
  if (error) throw new Error(`grid_termination_notice_receipt_failed:${error.message ?? 'okänt fel'}`)
  const row = (data ?? {}) as { taskId?: string; contractId?: string | null; onTime?: boolean }
  if (!row.taskId) throw new Error('grid_termination_notice_receipt_unexpected_result')
  return { taskId: row.taskId, contractId: row.contractId ?? null, onTime: row.onTime === true }
}

/**
 * Bevakningen: öppna anmälningar vars frist passerat enligt regeln lyfts till
 * brådskande. Läser bara uppgifter av egen typ; varje uppdatering kräver bolaget.
 */
export async function watchGridTerminationNotices(input: { checkedAt: string; limit?: number }) {
  const counts = { scanned: 0, overdue: 0, failed: 0 }
  const { data, error } = await supabaseService
    .from('customer_operation_tasks')
    .select('id,company_id,status,due_at,metadata')
    .eq('task_type', GRID_TERMINATION_NOTICE_TASK_TYPE)
    .in('status', ['open', 'in_progress'])
    .lt('due_at', input.checkedAt)
    // Eskalerade uppgifter är fortfarande öppna och får inte fylla nästa körnings urval.
    .or('metadata->>overdue.is.null,metadata->>overdue.eq.false')
    .order('due_at', { ascending: true })
    .limit(input.limit ?? 200)
  if (error) throw new Error(`grid_termination_notice_watch_failed:${error.message}`)
  for (const row of (data ?? []) as Array<{ id: string; company_id: string | null; metadata: Record<string, unknown> | null }>) {
    counts.scanned += 1
    const registeredAt = typeof row.metadata?.registeredAt === 'string' ? row.metadata.registeredAt : null
    if (!row.company_id || !registeredAt) {
      counts.failed += 1
      continue
    }
    const result = evaluateGridTerminationNotice({ registeredAt, notifiedAt: null, checkedAt: input.checkedAt })
    if (result.utfall.status !== 'fail') continue
    const marked = await rpc('gridex_mark_termination_grid_notice_overdue_v1', {
      p_company_id: row.company_id, p_task_id: row.id, p_checked_at: input.checkedAt, p_edition_hash: result.editionHash,
    })
    if (marked.error) counts.failed += 1
    else if (marked.data === true) counts.overdue += 1
  }
  return counts
}
