// Ägarbeslut M-06, hållbarhet: ombearbetningen efter ett uppdragsbeslut schemaläggs med
// next/server after(), som inte är beständig. Svepet i Ediel-driftcronen läker en avbruten
// körning: per bolag hittas hållna DGI-E66 som täcks av ett uppdrag som inte längre väntar på
// godkännande (active, ended, revoked) och ombearbetningen körs för det uppdraget. Det
// per-meddelande-claim som ombearbetningen tar skyddar mot samtidiga körningar. Svepet är
// avgränsat per körning och läser bara bolagsbundet (tenantDb) för aktiva bolag.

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
}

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
  let heldFound = 0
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
      if (error || !Array.isArray(data)) return { environment, status: 'failed', reason: 'held_dgi_e66_discovery_failed', heldFound, runs }
      const held = (data as HeldRow[]).filter((row) => row.company_id === company.id && row.environment === environment)
      if (held.length) byCompany.set(company.id, held)
      heldFound += held.length
    }
    if (!heldFound) return { environment, status: 'nothing_held', heldFound, runs }

    let actorUserId: string
    try { actorUserId = await resolveConfiguredEdielAutomationActorId() } catch {
      return { environment, status: 'failed', reason: 'ediel_automation_actor_unavailable', heldFound, runs }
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
      if (assignmentError || !Array.isArray(rows)) return { environment, status: 'failed', reason: 'held_dgi_e66_assignment_read_failed', heldFound, runs }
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
    return { environment, status: complete ? 'done' : 'partial', heldFound, runs }
  } catch {
    return { environment, status: 'failed', reason: 'held_dgi_e66_sweep_failed', heldFound, runs }
  }
}
