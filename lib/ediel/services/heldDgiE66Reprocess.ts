// Ägarbeslut M-06 (2026-12-11): en DGI-E66 vars uppdrag väntar på godkännande hålls internt
// (UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL, lib/ediel/utilts/periodicReasonGuide.ts). När
// uppdraget godkänns eller avslås bearbetas hållna E66 för samma bolag, miljö och täckning om
// genom den befintliga motorn (processEdielOperationalMessage, samma väg som "Kör UTILTS engine").
// Databasens projektion (periodic_reason_projection_v1) avgör utfallet: ett aktivt uppdrag ger
// kvalificerad E66, ett avslaget (ended/revoked) ger UTILTS-ERR E50. Ingen ny motor.
// Ombearbetningen kastar aldrig: uppdragsbeslutet är redan sparat när den körs.
// Samtidighet: varje hållen E66 bearbetas bara under ett per-meddelande-claim (befintliga
// automation_locks, nyckel per bolag och meddelande). Under claimet läses meddelandet om och
// bearbetas bara om det fortfarande hålls; så ger två samtidiga beslut, eller ett beslut och en
// manuell motorkörning, aldrig dubbel bearbetning eller dubbel UTILTS-ERR E50.

import { tenantDb } from '@/lib/supabase/tenantDb'
import { processEdielOperationalMessage } from '@/lib/ediel/operationalBridge'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { AutomationAlreadyRunningError, acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { readUtiltsFinalDecision } from '@/lib/ediel/flows/utiltsFinalDecisionResult'

export const DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE = 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL'
/** r4456 25.21: mätvärden som väntar på att en begäran om energidelning avgörs (heldSharingE66Sweep.ts). */
export const DGI_SHARING_PERMISSION_PENDING_ISSUE = 'UTILTS_DGI_SHARING_PERMISSION_PENDING'
const PAGE_SIZE = 200
// Övre gräns för antal sidor per beslut. Nås gränsen rapporteras 'incomplete', aldrig 'done'.
const MAX_PAGES = 50
// Claimets livslängd; en avbruten körning släpper meddelandet senast då.
const CLAIM_TTL_SECONDS = 900

export type HeldDgiAssignment = {
  readonly id: string
  readonly company_id: string
  readonly environment: string
  readonly status: string
  readonly object_ids: readonly string[]
  readonly data_start: string
  readonly data_end: string | null
}

export type HeldMessage = {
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

/** Bolagsbunden claim-nyckel för en hållen DGI-E66. */
export function heldDgiE66ClaimKey(companyId: string, messageId: string): string {
  return `ediel:held-dgi-e66:${companyId}:${messageId}`
}

/**
 * Kör `run` under meddelandets claim. Hålls claimet redan (annat beslut eller motorkörning)
 * returneras { claimed: false } utan att `run` körs. Andra fel vid claim kastas.
 */
export async function withHeldDgiE66Claim<T>(input: { companyId: string; messageId: string; run: () => Promise<T> }): Promise<{ claimed: true; value: T } | { claimed: false }> {
  let lock: { lockKey: string; lockToken: string }
  try {
    lock = await acquireAutomationLock({ lockKey: heldDgiE66ClaimKey(input.companyId, input.messageId), companyId: input.companyId,
      ttlSeconds: CLAIM_TTL_SECONDS, metadata: { kind: 'held_dgi_e66_reprocess', edielMessageId: input.messageId } })
  } catch (cause) {
    if (cause instanceof AutomationAlreadyRunningError) return { claimed: false }
    throw cause
  }
  try {
    return { claimed: true, value: await input.run() }
  } finally {
    await releaseAutomationLock(lock).catch(() => console.error('[held-dgi-e66] claim_release_failed', { companyId: input.companyId }))
  }
}

// Avgränsad dedupe av noteringen: de senaste händelserna för meddelandet (bolagsbundet).
const STILL_PENDING_NOTE_WINDOW = 50
// Händelser som visar att meddelandet lämnat väntläget; en senare notering är då ny.
const STATUS_CHANGE_EVENTS = new Set(['aperak_sent', 'utilts_err_sent', 'failed', 'cancelled'])

/** Om samma väntenotering redan finns sedan senaste statusändring (bolagsbundet, avgränsat). */
async function stillPendingAlreadyNoted(companyId: string, edielMessageId: string): Promise<boolean> {
  try {
    const { data, error } = await (tenantDb(companyId).from('ediel_message_events').select('company_id,event_type,payload,created_at') as Chain)
      .eq('ediel_message_id', edielMessageId).order('created_at', { ascending: false }).limit(STILL_PENDING_NOTE_WINDOW)
    if (error || !Array.isArray(data)) return false
    for (const row of data as { company_id?: unknown; event_type?: unknown; payload?: unknown }[]) {
      if (row.company_id !== undefined && row.company_id !== companyId) continue
      if (STATUS_CHANGE_EVENTS.has(String(row.event_type))) return false
      if (row.event_type !== 'manual_note' || !row.payload || typeof row.payload !== 'object') continue
      const payload = row.payload as { source?: unknown; issue?: unknown; phase?: unknown }
      if (typeof payload.phase === 'string' && payload.phase.endsWith('_already_settled')) return false
      if (payload.source === 'final_decision' && payload.issue === DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE) return true
    }
    return false
  } catch {
    // Kan historiken inte läsas skrivs noteringen hellre en gång för mycket än aldrig.
    return false
  }
}

/**
 * Steg 8 (PR-F): läser slutbeslutet från den färska utvärderingen under claimet (samma anrop)
 * i stället för att utvärdera eller läsa om. Hålls E66 fortfarande i väntan på godkännande
 * skrivs en notering, högst en gång per väntläge (svep/cron upprepar den inte). Beslutet läses
 * bara för samma bolag och meddelande; inget beslut återanvänds mellan anrop (M-06).
 * Noteringen styr inget. Kastar aldrig.
 */
export async function noteHeldDgiE66StillPendingFromFinalDecision(input: { companyId: string; actorUserId: string; edielMessageId: string; result: unknown; phase: string }): Promise<boolean> {
  const decision = readUtiltsFinalDecision(input.result, { companyId: input.companyId, messageId: input.edielMessageId })
  if (!decision?.issues.some((issue) => issue.code === DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE)) return false
  if (await stillPendingAlreadyNoted(input.companyId, input.edielMessageId)) return false
  await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: input.edielMessageId, eventType: 'manual_note', eventStatus: 'info',
    message: 'Den hållna DGI-E66 bearbetades under sitt claim men hålls fortfarande i väntan på uppdragets godkännande (M-06).',
    payload: { phase: input.phase, source: 'final_decision', issue: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE } }).catch(() => null)
  return true
}

/** Om meddelandet hålls i väntan på uppdragets godkännande (M-06) eller energidelningens beslut: bearbetas då bara under claim. */
export function isHeldDgiE66PendingApproval(message: { readonly validation_report?: unknown }): boolean {
  return heldForPendingApproval(message as HeldMessage) || isHeldForSharingPermission(message)
}

/** Om meddelandet hålls i väntan på att en begäran om energidelning avgörs. */
export function isHeldForSharingPermission(message: { readonly validation_report?: unknown }): boolean {
  return heldWithIssue(message, DGI_SHARING_PERMISSION_PENDING_ISSUE)
}

function heldForPendingApproval(message: HeldMessage): boolean {
  return heldWithIssue(message, DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE)
}

function heldWithIssue(message: { readonly validation_report?: unknown }, code: string): boolean {
  const issues = (message.validation_report as { utiltsRuntime?: { validation?: { issues?: unknown } } } | null)?.utiltsRuntime?.validation?.issues
  return Array.isArray(issues) && issues.some((i) => (i as { code?: unknown } | null)?.code === code)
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

export type HeldDgiReprocessResult = {
  readonly status: 'done' | 'incomplete' | 'skipped' | 'failed'
  readonly reprocessed: readonly string[]
  readonly failed: readonly string[]
  /** Claimet hölls av en annan samtidig körning, som bearbetar meddelandet. */
  readonly claimedElsewhere: readonly string[]
  /** Under claimet visade sig meddelandet redan vara bearbetat (inte längre hållet). */
  readonly alreadySettled: readonly string[]
}

/**
 * Bearbetar om hållna DGI-E66 efter godkännande eller avslag av uppdraget. Kastar aldrig.
 * Status: done bara när alla täckta meddelanden är genomgångna och inget hölls av en annan
 * körning; incomplete när sidgränsen, tidsgränsen (deadlineMs) eller maxMessages nåddes eller
 * när ett claim hölls av en annan körning (som kan ha dött); failed vid fel.
 */
export async function reprocessHeldDgiE66AfterAssignmentDecision(input: {
  companyId: string; actorUserId: string; assignmentId: string; decision: 'approved' | 'rejected'
  /** Inget nytt meddelande påbörjas efter denna tidpunkt (ms sedan epoch). */
  deadlineMs?: number
  /** Högst så många meddelanden påbörjas (bearbetas, avgörs eller hoppas på grund av claim). */
  maxMessages?: number
  /** Meddelanden som inte ska röras (t.ex. även täckta av ett uppdrag som fortfarande väntar). */
  skipMessage?: (message: HeldMessage) => boolean
  now?: () => number
}): Promise<HeldDgiReprocessResult> {
  const now = input.now ?? Date.now
  let attempted = 0, budgetReached = false
  const reprocessed: string[] = [], failed: string[] = [], claimedElsewhere: string[] = [], alreadySettled: string[] = []
  const result = (status: HeldDgiReprocessResult['status']): HeldDgiReprocessResult => ({ status, reprocessed, failed, claimedElsewhere, alreadySettled })
  try {
    const db = tenantDb(input.companyId)
    const { data: row, error } = await (db.from('ediel_service_assignments')
      .select('id,company_id,environment,status,object_ids,data_start,data_end') as Chain)
      .eq('id', input.assignmentId).maybeSingle()
    const assignment = row as HeldDgiAssignment | null
    if (error || !assignment || assignment.company_id !== input.companyId) return result('failed')
    // Ett godkännande kräver aktivt uppdrag; ett avslag ett uppdrag som inte längre väntar eller gäller.
    if (input.decision === 'approved' ? assignment.status !== 'active' : !['ended', 'revoked'].includes(assignment.status)) return result('skipped')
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
      if (readError || !Array.isArray(data)) return result('failed')
      const rows = data as HeldMessage[]
      for (const message of rows.filter((m) => heldDgiE66CoveredByAssignment(m, assignment) && !input.skipMessage?.(m))) {
        if ((input.deadlineMs !== undefined && now() >= input.deadlineMs) || (input.maxMessages !== undefined && attempted >= input.maxMessages)) {
          budgetReached = true
          break
        }
        attempted += 1
        try {
          const claim = await withHeldDgiE66Claim({ companyId: input.companyId, messageId: message.id, run: async () => {
            // Läs om under claimet: en tidigare körning kan redan ha bearbetat meddelandet.
            const { data: current, error: currentError } = await (db.from('ediel_messages')
              .select('id,company_id,environment,created_at,parsed_payload,validation_report') as Chain)
              .eq('id', message.id).maybeSingle()
            if (currentError) throw new Error('held_dgi_e66_reread_failed')
            if (!current || !heldDgiE66CoveredByAssignment(current as HeldMessage, assignment)) return 'settled' as const
            const processed = await processEdielOperationalMessage({ actorUserId: input.actorUserId, edielMessageId: message.id })
            await noteHeldDgiE66StillPendingFromFinalDecision({ companyId: input.companyId, actorUserId: input.actorUserId, edielMessageId: message.id, result: processed,
              phase: 'dgi_e66_assignment_decision_reprocess_still_pending' })
            return 'processed' as const
          } })
          if (!claim.claimed) claimedElsewhere.push(message.id)
          else if (claim.value === 'processed') reprocessed.push(message.id)
          else alreadySettled.push(message.id)
        } catch (cause) {
          failed.push(message.id)
          await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'warning',
            message: 'Hållen DGI-E66 kunde inte bearbetas om efter beslut om uppdraget (M-06). Kör UTILTS-motorn manuellt.',
            payload: { phase: 'dgi_e66_assignment_decision_reprocess', assignmentId: assignment.id, decision: input.decision, error: cause instanceof Error ? cause.message : String(cause) } }).catch(() => null)
        }
      }
      if (budgetReached) break
      if (rows.length < PAGE_SIZE) { exhausted = true; break }
      const last = rows[rows.length - 1]
      if (typeof last.created_at !== 'string' || !last.created_at) return result('failed')
      cursor = { created_at: last.created_at, id: last.id }
    }
    if (failed.length) return result('failed')
    if (!exhausted || budgetReached || claimedElsewhere.length) return result('incomplete')
    return result('done')
  } catch {
    return result('failed')
  }
}
