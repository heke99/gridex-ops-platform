// Ägarbeslut M-06 (2026-12-11): en DGI-E66 vars uppdrag väntar på godkännande hålls internt
// (UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL, lib/ediel/utilts/periodicReasonGuide.ts). När
// uppdraget godkänns eller avslås bearbetas hållna E66 för samma bolag, miljö och täckning om
// genom den befintliga motorn (processEdielOperationalMessage, samma väg som "Kör UTILTS engine").
// Databasens projektion (periodic_reason_projection_v1) avgör utfallet: ett aktivt uppdrag ger
// kvalificerad E66, ett avslaget (ended/revoked) ger UTILTS-ERR E50. Ingen ny motor.
// Ombearbetningen kastar aldrig: uppdragsbeslutet är redan sparat när den körs.

import { tenantDb } from '@/lib/supabase/tenantDb'
import { processEdielOperationalMessage } from '@/lib/ediel/operationalBridge'
import { createEdielMessageEvent } from '@/lib/ediel/db'

export const DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE = 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL'
const PAGE_SIZE = 200
// Övre gräns för antal sidor per beslut. Nås gränsen rapporteras 'incomplete', aldrig 'done'.
const MAX_PAGES = 50

export type HeldDgiAssignment = {
  readonly id: string
  readonly company_id: string
  readonly environment: string
  readonly status: string
  readonly object_ids: readonly string[]
  readonly data_start: string
  readonly data_end: string | null
}

type HeldMessage = {
  readonly id: string
  readonly created_at?: string | null
  readonly company_id: string | null
  readonly environment: string | null
  readonly parsed_payload?: unknown
  readonly validation_report?: unknown
}

type Period = { meterPointId?: unknown; deliveryPeriodStart?: unknown; deliveryPeriodEnd?: unknown }

/** Minimal kedja för tenantDb-select (bolagsfiltret läggs av tenantDb). */
type Chain = {
  eq: (column: string, value: unknown) => Chain
  contains: (column: string, value: unknown) => Chain
  or: (filters: string) => Chain
  order: (column: string, options: { ascending: boolean }) => Chain
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>
  maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>
}

const time = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN)

function heldForPendingApproval(message: HeldMessage): boolean {
  const issues = (message.validation_report as { utiltsRuntime?: { validation?: { issues?: unknown } } } | null)?.utiltsRuntime?.validation?.issues
  return Array.isArray(issues) && issues.some((i) => (i as { code?: unknown } | null)?.code === DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE)
}

/** Samma bolag och miljö, och minst en transaktion med uppdragets objekt inom uppdragets dataperiod. */
export function heldDgiE66CoveredByAssignment(message: HeldMessage, assignment: HeldDgiAssignment): boolean {
  if (!message.company_id || message.company_id !== assignment.company_id) return false
  if (!message.environment || message.environment !== assignment.environment) return false
  if (!heldForPendingApproval(message)) return false
  const facts = (message.parsed_payload as { utiltsRuntimeFacts?: Period & { transactions?: unknown } } | null)?.utiltsRuntimeFacts
  if (!facts) return false
  const transactions: Period[] = Array.isArray(facts.transactions) && facts.transactions.length ? facts.transactions as Period[] : [facts]
  const start = time(assignment.data_start), end = assignment.data_end == null ? Infinity : time(assignment.data_end)
  if (!Number.isFinite(start) || Number.isNaN(end)) return false
  return transactions.some((t) => {
    const s = time(t.deliveryPeriodStart), e = time(t.deliveryPeriodEnd)
    return typeof t.meterPointId === 'string' && assignment.object_ids.includes(t.meterPointId)
      && Number.isFinite(s) && Number.isFinite(e) && s >= start && e <= end
  })
}

export type HeldDgiReprocessResult = { readonly status: 'done' | 'incomplete' | 'skipped' | 'failed'; readonly reprocessed: readonly string[]; readonly failed: readonly string[] }

/** Bearbetar om hållna DGI-E66 efter godkännande eller avslag av uppdraget. Kastar aldrig. */
export async function reprocessHeldDgiE66AfterAssignmentDecision(input: {
  companyId: string; actorUserId: string; assignmentId: string; decision: 'approved' | 'rejected'
}): Promise<HeldDgiReprocessResult> {
  const reprocessed: string[] = [], failed: string[] = []
  try {
    const db = tenantDb(input.companyId)
    const { data: row, error } = await (db.from('ediel_service_assignments')
      .select('id,company_id,environment,status,object_ids,data_start,data_end') as Chain)
      .eq('id', input.assignmentId).maybeSingle()
    const assignment = row as HeldDgiAssignment | null
    if (error || !assignment || assignment.company_id !== input.companyId) return { status: 'failed', reprocessed, failed }
    // Ett godkännande kräver aktivt uppdrag; ett avslag ett uppdrag som inte längre väntar eller gäller.
    if (input.decision === 'approved' ? assignment.status !== 'active' : !['ended', 'revoked'].includes(assignment.status)) return { status: 'skipped', reprocessed, failed }
    // Nyckelmängdssidor på (created_at, id) så att täckta E66 bortom första sidan också bearbetas om.
    let cursor: { created_at: string; id: string } | null = null
    let exhausted = false
    for (let page = 0; page < MAX_PAGES; page++) {
      let query = (db.from('ediel_messages')
        .select('id,company_id,environment,created_at,parsed_payload,validation_report') as Chain)
        .eq('environment', assignment.environment)
        .eq('direction', 'inbound').eq('message_family', 'UTILTS').eq('message_code', 'E66')
        .contains('validation_report', { utiltsRuntime: { validation: { issues: [{ code: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE }] } } })
      if (cursor) query = query.or(`created_at.gt."${cursor.created_at}",and(created_at.eq."${cursor.created_at}",id.gt.${cursor.id})`)
      const { data, error: readError } = await query.order('created_at', { ascending: true }).order('id', { ascending: true }).limit(PAGE_SIZE)
      if (readError || !Array.isArray(data)) return { status: 'failed', reprocessed, failed }
      const rows = data as HeldMessage[]
      for (const message of rows.filter((m) => heldDgiE66CoveredByAssignment(m, assignment))) {
        try {
          await processEdielOperationalMessage({ actorUserId: input.actorUserId, edielMessageId: message.id })
          reprocessed.push(message.id)
        } catch (cause) {
          failed.push(message.id)
          await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'warning',
            message: 'Hållen DGI-E66 kunde inte bearbetas om efter beslut om uppdraget (M-06). Kör UTILTS-motorn manuellt.',
            payload: { phase: 'dgi_e66_assignment_decision_reprocess', assignmentId: assignment.id, decision: input.decision, error: cause instanceof Error ? cause.message : String(cause) } }).catch(() => null)
        }
      }
      if (rows.length < PAGE_SIZE) { exhausted = true; break }
      const last = rows[rows.length - 1]
      if (typeof last.created_at !== 'string' || !last.created_at) return { status: 'failed', reprocessed, failed }
      cursor = { created_at: last.created_at, id: last.id }
    }
    if (failed.length) return { status: 'failed', reprocessed, failed }
    if (!exhausted) return { status: 'incomplete', reprocessed, failed }
    return { status: 'done', reprocessed, failed }
  } catch {
    return { status: 'failed', reprocessed, failed }
  }
}
