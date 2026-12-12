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
} from './heldDgiE66Reprocess'

/** Högst så många hållna E66 läses per bolag och körning (äldst först). */
export const HELD_DGI_E66_SWEEP_MESSAGE_LIMIT = 200
/** Högst så många uppdrag ombearbetas per körning. */
export const HELD_DGI_E66_SWEEP_REPROCESS_LIMIT = 20
const ASSIGNMENT_LIMIT = 200
const DECIDED_STATUSES = ['active', 'ended', 'revoked'] as const

type HeldRow = {
  readonly id: string
  readonly company_id: string | null
  readonly environment: string | null
  readonly created_at?: string | null
  readonly parsed_payload?: unknown
  readonly validation_report?: unknown
}

type Chain = {
  eq: (column: string, value: unknown) => Chain
  in: (column: string, values: readonly unknown[]) => Chain
  contains: (column: string, value: unknown) => Chain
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
export type HeldDgiE66SweepIssue = { readonly companyId: string; readonly reason: HeldDgiE66SweepIssueReason; readonly messageIds?: readonly string[] }

/** Kastar aldrig; ett fel rapporteras som status failed. */
export async function sweepHeldDgiE66(input: {
  environment: 'test' | 'production'
  messageLimit?: number
  reprocessLimit?: number
  /** Ingen ny ombearbetning startas efter denna tidpunkt (ms sedan epoch). */
  deadlineMs?: number
  now?: () => number
}): Promise<HeldDgiE66SweepResult> {
  const now = input.now ?? Date.now
  const environment = input.environment
  const messageLimit = Math.max(1, Math.min(input.messageLimit ?? HELD_DGI_E66_SWEEP_MESSAGE_LIMIT, HELD_DGI_E66_SWEEP_MESSAGE_LIMIT))
  const reprocessLimit = Math.max(1, Math.min(input.reprocessLimit ?? HELD_DGI_E66_SWEEP_REPROCESS_LIMIT, HELD_DGI_E66_SWEEP_REPROCESS_LIMIT))
  const runs: HeldDgiE66SweepRun[] = []
  const companyIssues: HeldDgiE66SweepIssue[] = []
  let heldFound = 0
  const failed = (reason: HeldDgiE66SweepIssueReason | 'held_dgi_e66_sweep_failed'): HeldDgiE66SweepResult =>
    ({ environment, status: 'failed', reason, heldFound, runs, companyIssues: [...companyIssues, ...reprocessIssues(runs)] })
  try {
    // Per aktivt bolag: hållna E66 läses bolagsbundet genom tenantDb.
    const byCompany = new Map<string, HeldRow[]>()
    for (const company of await listActiveCompanies()) {
      const { data, error } = await (tenantDb(company.id).from('ediel_messages')
        .select('id,company_id,environment,created_at,parsed_payload,validation_report') as unknown as Chain)
        .eq('environment', environment)
        .eq('direction', 'inbound').eq('message_family', 'UTILTS').eq('message_code', 'E66')
        .contains('validation_report', { utiltsRuntime: { validation: { issues: [{ code: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE }] } } })
        .order('created_at', { ascending: true })
        .limit(messageLimit)
      if (error || !Array.isArray(data)) {
        companyIssues.push({ companyId: company.id, reason: 'held_dgi_e66_discovery_failed' })
        return failed('held_dgi_e66_discovery_failed')
      }
      const held = (data as HeldRow[]).filter((row) => row.company_id === company.id && row.environment === environment)
      if (held.length) byCompany.set(company.id, held)
      heldFound += held.length
    }
    if (!heldFound) return { environment, status: 'nothing_held', heldFound, runs, companyIssues }

    let actorUserId: string
    try { actorUserId = await resolveConfiguredEdielAutomationActorId() } catch {
      for (const companyId of byCompany.keys()) companyIssues.push({ companyId, reason: 'ediel_automation_actor_unavailable' })
      return failed('ediel_automation_actor_unavailable')
    }

    let limited = false
    for (const [companyId, messages] of byCompany) {
      // Varje bolag läses för sig genom tenantDb (bolagsfiltret läggs av tenantDb).
      const { data: rows, error: assignmentError } = await (tenantDb(companyId).from('ediel_service_assignments')
        .select('id,company_id,environment,status,object_ids,data_start,data_end') as unknown as Chain)
        .eq('environment', environment)
        .in('status', DECIDED_STATUSES)
        .order('id', { ascending: true })
        .limit(ASSIGNMENT_LIMIT)
      if (assignmentError || !Array.isArray(rows)) {
        companyIssues.push({ companyId, reason: 'held_dgi_e66_assignment_read_failed' })
        return failed('held_dgi_e66_assignment_read_failed')
      }
      for (const assignment of rows as HeldDgiAssignment[]) {
        if (assignment.company_id !== companyId || !messages.some((message) => heldDgiE66CoveredByAssignment(message, assignment))) continue
        if (runs.length >= reprocessLimit || (input.deadlineMs !== undefined && now() >= input.deadlineMs)) { limited = true; break }
        const decision = assignment.status === 'active' ? 'approved' : 'rejected'
        const result = await reprocessHeldDgiE66AfterAssignmentDecision({ companyId, actorUserId, assignmentId: assignment.id, decision })
        runs.push({ companyId, assignmentId: assignment.id, decision, result })
      }
      if (limited) break
    }
    const complete = !limited && runs.every((run) => run.result.status === 'done' || run.result.status === 'skipped')
    return { environment, status: complete ? 'done' : 'partial', heldFound, runs, companyIssues: reprocessIssues(runs) }
  } catch {
    return failed('held_dgi_e66_sweep_failed')
  }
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
