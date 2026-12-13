// Ägarbeslut M-06, hållbarhet: ombearbetningen efter ett uppdragsbeslut schemaläggs med
// next/server after(), som inte är beständig. Svepet i Ediel-driftcronen läker en avbruten
// körning: per bolag hittas hållna DGI-E66 som täcks av ett uppdrag som inte längre väntar på
// godkännande (active, ended, revoked) och ombearbetningen körs för det uppdraget. Det
// per-meddelande-claim som ombearbetningen tar skyddar mot samtidiga körningar. Svepet är
// avgränsat per körning och läser bara bolagsbundet (tenantDb) för aktiva bolag.

import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { listActiveCompanies } from '@/lib/tenant/activeCompanies'
import { resolveConfiguredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import {
  DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE,
  heldDgiE66CoveredByAssignment,
  reprocessHeldDgiE66AfterAssignmentDecision,
  type HeldDgiAssignment,
  type HeldDgiReprocessResult,
  type HeldMessage,
} from './heldDgiE66Reprocess'

/** Högst så många hållna E66 läses per bolag och körning (äldst först). */
export const HELD_DGI_E66_SWEEP_MESSAGE_LIMIT = 200
/** Högst så många uppdrag ombearbetas per körning. */
export const HELD_DGI_E66_SWEEP_REPROCESS_LIMIT = 20
/** Högst så många meddelanden påbörjas totalt per körning. */
export const HELD_DGI_E66_SWEEP_PROCESS_LIMIT = 100
const ASSIGNMENT_LIMIT = 200
const DISCOVERY_PAGE_SIZE = 200
const DISCOVERY_MAX_PAGES = 10
const DECIDED_STATUSES = ['active', 'ended', 'revoked'] as const
const PENDING_STATUSES = ['held'] as const

type Chain = {
  eq: (column: string, value: unknown) => Chain
  in: (column: string, values: readonly unknown[]) => Chain
  contains: (column: string, value: unknown) => Chain
  or: (filters: string) => Chain
  order: (column: string, options: { ascending: boolean }) => Chain
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>
}

export type HeldDgiE66SweepRun = {
  readonly companyId: string
  readonly assignmentId: string
  readonly decision: 'approved' | 'rejected'
  readonly result: HeldDgiReprocessResult
}

export type HeldDgiE66SweepResult = {
  readonly environment: 'test' | 'production'
  /** nothing_held: inga hållna E66; done: alla valda körningar klara; partial: gränsen nåddes eller något misslyckades; failed: läsning eller aktör saknas. */
  readonly status: 'nothing_held' | 'done' | 'partial' | 'failed'
  readonly reason?: string
  readonly heldFound: number
  readonly runs: readonly HeldDgiE66SweepRun[]
  /** Bolagsbundna problem som larmas (driftlarmet held_dgi_e66_sweep). */
  readonly companyIssues: readonly HeldDgiE66SweepIssue[]
}

export type HeldDgiE66SweepIssueReason =
  | 'held_dgi_e66_discovery_failed'
  | 'ediel_automation_actor_unavailable'
  | 'held_dgi_e66_assignment_read_failed'
  /** Ombearbetningen misslyckades för minst ett meddelande, t.ex. aktören saknar metering.write i bolaget. */
  | 'held_dgi_e66_reprocess_failed'
  /** Körningens gräns (meddelanden, uppdrag, tid eller fönster) nåddes; resten tas nästa körning. */
  | 'held_dgi_e66_sweep_budget_exhausted'
export type HeldDgiE66SweepIssue = { readonly companyId: string; readonly reason: HeldDgiE66SweepIssueReason; readonly messageIds?: readonly string[] }

/** Kastar aldrig. Läsfel i ett bolag registreras för bolaget och svepet fortsätter med övriga. */
export async function sweepHeldDgiE66(input: {
  environment: 'test' | 'production'
  messageLimit?: number
  reprocessLimit?: number
  /** Högst så många meddelanden påbörjas totalt per körning (över alla ombearbetningar). */
  processLimit?: number
  /** Inget nytt meddelande eller uppdrag påbörjas efter denna tidpunkt (ms sedan epoch). */
  deadlineMs?: number
  now?: () => number
}): Promise<HeldDgiE66SweepResult> {
  const now = input.now ?? Date.now
  const environment = input.environment
  const messageLimit = Math.max(1, Math.min(input.messageLimit ?? HELD_DGI_E66_SWEEP_MESSAGE_LIMIT, HELD_DGI_E66_SWEEP_MESSAGE_LIMIT))
  const reprocessLimit = Math.max(1, Math.min(input.reprocessLimit ?? HELD_DGI_E66_SWEEP_REPROCESS_LIMIT, HELD_DGI_E66_SWEEP_REPROCESS_LIMIT))
  const processLimit = Math.max(1, Math.min(input.processLimit ?? HELD_DGI_E66_SWEEP_PROCESS_LIMIT, HELD_DGI_E66_SWEEP_PROCESS_LIMIT))
  const pastDeadline = () => input.deadlineMs !== undefined && now() >= input.deadlineMs
  const runs: HeldDgiE66SweepRun[] = []
  const companyIssues: HeldDgiE66SweepIssue[] = []
  let heldFound = 0
  let readFailed = false
  let budgetExhausted = false
  const budget = (companyId: string) => {
    budgetExhausted = true
    if (!companyIssues.some((issue) => issue.companyId === companyId && issue.reason === 'held_dgi_e66_sweep_budget_exhausted'))
      companyIssues.push({ companyId, reason: 'held_dgi_e66_sweep_budget_exhausted' })
  }
  try {
    // Per aktivt bolag, bolagsbundet genom tenantDb: uppdrag och kandidater (hållna E66 som täcks av ett
    // beslutat uppdrag men inte av ett uppdrag som fortfarande väntar). Väntande-täckta fyller aldrig fönstret.
    const plans: CompanyPlan[] = []
    for (const company of await listActiveCompanies()) {
      const plan = await planCompany(company.id, environment, messageLimit)
      if ('issue' in plan) { readFailed = true; companyIssues.push({ companyId: company.id, reason: plan.issue }); heldFound += plan.heldSeen; continue }
      heldFound += plan.heldSeen
      if (plan.truncated) budget(company.id)
      if (plan.candidates.length) plans.push(plan)
    }
    if (!heldFound && !readFailed) return { environment, status: 'nothing_held', heldFound, runs, companyIssues }

    if (plans.length) {
      let actorUserId: string | null = null
      try { actorUserId = await resolveConfiguredEdielAutomationActorId() } catch {
        for (const plan of plans) companyIssues.push({ companyId: plan.companyId, reason: 'ediel_automation_actor_unavailable' })
        return { environment, status: 'failed', reason: 'ediel_automation_actor_unavailable', heldFound, runs, companyIssues }
      }
      let attempted = 0
      outer: for (const plan of plans) {
        for (const assignment of plan.decided) {
          if (!plan.candidates.some((message) => heldDgiE66CoveredByAssignment(message, assignment))) continue
          if (runs.length >= reprocessLimit || attempted >= processLimit || pastDeadline()) { budget(plan.companyId); break outer }
          const decision = assignment.status === 'active' ? 'approved' : 'rejected'
          const result = await reprocessHeldDgiE66AfterAssignmentDecision({ companyId: plan.companyId, actorUserId, assignmentId: assignment.id, decision,
            deadlineMs: input.deadlineMs, now, maxMessages: processLimit - attempted, skipMessage: plan.coveredByPending })
          attempted += result.reprocessed.length + result.failed.length + result.claimedElsewhere.length + result.alreadySettled.length
          runs.push({ companyId: plan.companyId, assignmentId: assignment.id, decision, result })
          if (result.status === 'incomplete') budget(plan.companyId)
        }
      }
    }
    companyIssues.push(...reprocessIssues(runs))
    const failedFirst = companyIssues.find((issue) => issue.reason !== 'held_dgi_e66_sweep_budget_exhausted' && issue.reason !== 'held_dgi_e66_reprocess_failed')
    if (readFailed) return { environment, status: 'failed', reason: failedFirst?.reason, heldFound, runs, companyIssues }
    const complete = !budgetExhausted && runs.every((run) => run.result.status === 'done' || run.result.status === 'skipped')
    return { environment, status: complete ? 'done' : 'partial', ...(budgetExhausted ? { reason: 'held_dgi_e66_sweep_budget_exhausted' } : {}), heldFound, runs, companyIssues }
  } catch {
    return { environment, status: 'failed', reason: 'held_dgi_e66_sweep_failed', heldFound, runs, companyIssues: [...companyIssues, ...reprocessIssues(runs)] }
  }
}

type CompanyPlan = {
  readonly companyId: string
  readonly heldSeen: number
  readonly decided: readonly HeldDgiAssignment[]
  readonly candidates: readonly HeldMessage[]
  readonly coveredByPending: (message: HeldMessage) => boolean
  /** Uppdrags- eller meddelandeläsningen nådde sin gräns: genomsökningen är inte fullständig. */
  readonly truncated: boolean
}

async function planCompany(companyId: string, environment: string, messageLimit: number): Promise<CompanyPlan | { issue: HeldDgiE66SweepIssueReason; heldSeen: number }> {
  const db = tenantDb(companyId)
  const { data: rows, error: assignmentError } = await (db.from('ediel_service_assignments')
    .select('id,company_id,environment,status,object_ids,data_start,data_end') as unknown as Chain)
    .eq('environment', environment)
    .in('status', [...DECIDED_STATUSES, ...PENDING_STATUSES])
    .order('id', { ascending: true })
    .limit(ASSIGNMENT_LIMIT)
  if (assignmentError || !Array.isArray(rows)) return { issue: 'held_dgi_e66_assignment_read_failed', heldSeen: 0 }
  const assignments = (rows as HeldDgiAssignment[]).filter((row) => row.company_id === companyId && row.environment === environment)
  const decided = assignments.filter((row) => (DECIDED_STATUSES as readonly string[]).includes(row.status))
  const pending = assignments.filter((row) => (PENDING_STATUSES as readonly string[]).includes(row.status))
  const coveredByPending = (message: HeldMessage) => pending.some((assignment) => heldDgiE66CoveredByAssignment(message, assignment))
  let truncated = rows.length >= ASSIGNMENT_LIMIT
  // Nyckelmängdssidor på (created_at, id); bara kandidater räknas mot fönstret.
  const candidates: HeldMessage[] = []
  let heldSeen = 0
  let cursor: { created_at: string; id: string } | null = null
  let exhausted = false
  for (let page = 0; page < DISCOVERY_MAX_PAGES && candidates.length < messageLimit; page++) {
    let query = (db.from('ediel_messages')
      .select('id,company_id,environment,created_at,parsed_payload,validation_report') as unknown as Chain)
      .eq('environment', environment)
      .eq('direction', 'inbound').eq('message_family', 'UTILTS').eq('message_code', 'E66')
      .contains('validation_report', { utiltsRuntime: { validation: { issues: [{ code: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE }] } } })
    if (cursor) query = query.or(`created_at.gt."${cursor.created_at}",and(created_at.eq."${cursor.created_at}",id.gt.${cursor.id})`)
    const { data, error } = await query.order('created_at', { ascending: true }).order('id', { ascending: true }).limit(DISCOVERY_PAGE_SIZE)
    if (error || !Array.isArray(data)) return { issue: 'held_dgi_e66_discovery_failed', heldSeen }
    const page_ = (data as HeldMessage[]).filter((row) => row.company_id === companyId && row.environment === environment)
    heldSeen += page_.length
    for (const message of page_) {
      if (coveredByPending(message) || !decided.some((assignment) => heldDgiE66CoveredByAssignment(message, assignment))) continue
      if (candidates.length >= messageLimit) { truncated = true; break }
      candidates.push(message)
    }
    if (data.length < DISCOVERY_PAGE_SIZE) { exhausted = true; break }
    const last = (data as HeldMessage[])[data.length - 1]
    if (typeof last.created_at !== 'string' || !last.created_at) return { issue: 'held_dgi_e66_discovery_failed', heldSeen }
    cursor = { created_at: last.created_at, id: last.id }
  }
  if (!exhausted) truncated = true
  return { companyId, heldSeen, decided, candidates, coveredByPending, truncated }
}

function reprocessIssues(runs: readonly HeldDgiE66SweepRun[]): HeldDgiE66SweepIssue[] {
  const byCompany = new Map<string, string[]>()
  for (const run of runs) if (run.result.failed.length) byCompany.set(run.companyId, [...(byCompany.get(run.companyId) ?? []), ...run.result.failed])
  return [...byCompany].map(([companyId, messageIds]) => ({ companyId, reason: 'held_dgi_e66_reprocess_failed' as const, messageIds }))
}

const ISSUE_SUMMARY: Record<HeldDgiE66SweepIssueReason, string> = {
  held_dgi_e66_discovery_failed: 'Svepet för hållna DGI-E66 kunde inte läsa bolagets hållna meddelanden.',
  ediel_automation_actor_unavailable: 'Hållna DGI-E66 kan inte bearbetas om automatiskt: Ediels automationsaktör är inte konfigurerad.',
  held_dgi_e66_assignment_read_failed: 'Svepet för hållna DGI-E66 kunde inte läsa bolagets uppdrag.',
  held_dgi_e66_sweep_budget_exhausted: 'Svepet för hållna DGI-E66 nådde körningens gräns; återstående meddelanden tas vid nästa körning.',
  held_dgi_e66_reprocess_failed: 'Hållna DGI-E66 kunde inte bearbetas om (kontrollera automationsaktörens metering.write i bolaget). Kör UTILTS-motorn manuellt.',
}

type AlarmRpc = (name: 'gridex_raise_ediel_drift_alarm_v1' | 'gridex_resolve_ediel_drift_alarms_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

/**
 * Larmar svepets problem genom driftcronens befintliga larm (ediel_drift_alarms, slaget
 * held_dgi_e66_sweep, alltid bolagsbundet). Öppna larm stängs bara efter ett fullständigt svep
 * utan problem (done eller nothing_held), så ett avbrutet eller avgränsat svep aldrig döljer ett.
 * Kastar aldrig; misslyckade skrivningar räknas.
 */
export async function raiseHeldDgiE66SweepAlarms(sweep: HeldDgiE66SweepResult, raisedAt: string = new Date().toISOString()): Promise<{ raised: number; resolved: number; failedWrites: number }> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as AlarmRpc
  let raised = 0, resolved = 0, failedWrites = 0
  for (const issue of sweep.companyIssues) {
    try {
      const { error } = await call('gridex_raise_ediel_drift_alarm_v1', {
        p_company_id: issue.companyId, p_environment: sweep.environment, p_alarm_kind: 'held_dgi_e66_sweep',
        p_alarm_key: issue.reason, p_severity: issue.reason === 'ediel_automation_actor_unavailable' ? 'critical' : 'warning',
        p_summary: ISSUE_SUMMARY[issue.reason], p_details: { reason: issue.reason, messageIds: issue.messageIds ?? [] }, p_raised_at: raisedAt,
      })
      if (error) failedWrites += 1
      else raised += 1
    } catch { failedWrites += 1 }
  }
  if (sweep.status === 'done' || sweep.status === 'nothing_held') {
    try {
      const { data, error } = await call('gridex_resolve_ediel_drift_alarms_v1', {
        p_environment: sweep.environment, p_alarm_kind: 'held_dgi_e66_sweep', p_active_keys: [], p_resolved_at: raisedAt,
      })
      if (error) failedWrites += 1
      else if (typeof data === 'number') resolved += data
    } catch { failedWrites += 1 }
  }
  return { raised, resolved, failedWrites }
}
