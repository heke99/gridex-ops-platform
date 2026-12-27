// r4456 25.21: mätvärden (E66) som kom innan en begäran om energidelning (Z13S) var avgjord hålls
// (UTILTS_DGI_SHARING_PERMISSION_PENDING, lib/ediel/utilts/periodicReasonGuide.ts). Svepet i Ediel-driftcronen
// frågar databasen om beslutet finns och bearbetar då meddelandet om genom den befintliga motorn: godkänt ger
// mätvärdena, nekat ger det vanliga felsvaret. Det per-meddelande-claim som M-06 använder skyddar mot dubbel
// bearbetning. Före den 1 april 2027 körs ingenting. Svepet läser bara bolagsbundet.
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { listActiveCompanies } from '@/lib/tenant/activeCompanies'
import { resolveConfiguredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import { processEdielOperationalMessage } from '@/lib/ediel/operationalBridge'
import { sModeEffectiveAt } from '@/lib/ediel/energySharing/sMode'
import { DGI_SHARING_PERMISSION_PENDING_ISSUE, isHeldForSharingPermission, withHeldDgiE66Claim, type HeldMessage } from './heldDgiE66Reprocess'
import type { HeldDgiE66SweepIssue, HeldDgiE66SweepIssueReason } from './heldDgiE66Sweep'

const PENDING_REASON = 'ediel_periodic_reason_sharing_permission_pending'
/** Högst så många hållna meddelanden prövas per bolag och körning, äldst först. */
export const HELD_SHARING_E66_MESSAGE_LIMIT = 200

type Chain = {
  eq: (column: string, value: unknown) => Chain
  contains: (column: string, value: unknown) => Chain
  order: (column: string, options: { ascending: boolean }) => Chain
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>
  maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>
}
type ReasonRpc = (name: 'gridex_read_periodic_dgi_e66_reason_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

export type HeldSharingE66SweepResult = {
  readonly environment: 'test' | 'production'
  readonly heldFound: number
  readonly reprocessed: readonly string[]
  readonly companyIssues: readonly HeldDgiE66SweepIssue[]
  /** Sant när bolagen inte kunde läsas: inget prövades. */
  readonly unavailable?: true
}

/** Kastar aldrig. Fel i ett bolag eller meddelande stoppar inte de andra och larmas av cronen. */
export async function sweepHeldSharingE66(input: { environment: 'test' | 'production'; deadlineMs?: number; now?: () => number }): Promise<HeldSharingE66SweepResult> {
  const now = input.now ?? Date.now, { environment } = input
  const reprocessed: string[] = [], companyIssues: HeldDgiE66SweepIssue[] = []
  const issue = (companyId: string, reason: HeldDgiE66SweepIssueReason, messageIds?: string[]) => { companyIssues.push({ companyId, reason, ...(messageIds ? { messageIds } : {}) }) }
  let heldFound = 0
  if (!sModeEffectiveAt(new Date(now()))) return { environment, heldFound, reprocessed, companyIssues }
  const readReason = supabaseService.rpc.bind(supabaseService) as unknown as ReasonRpc
  let actorUserId: string | null = null
  let companies: Awaited<ReturnType<typeof listActiveCompanies>>
  try { companies = await listActiveCompanies() } catch { return { environment, heldFound, reprocessed, companyIssues, unavailable: true } }
  for (const { id: companyId } of companies) {
    const failed: string[] = []
    try {
      const db = tenantDb(companyId)
      const { data, error } = await (db.from('ediel_messages').select('id,company_id,environment,validation_report') as unknown as Chain)
        .eq('environment', environment).eq('direction', 'inbound').eq('message_family', 'UTILTS').eq('message_code', 'E66')
        .contains('validation_report', { utiltsRuntime: { validation: { issues: [{ code: DGI_SHARING_PERMISSION_PENDING_ISSUE }] } } })
        .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(HELD_SHARING_E66_MESSAGE_LIMIT)
      if (error || !Array.isArray(data)) { issue(companyId, 'held_dgi_e66_discovery_failed'); continue }
      const held = (data as HeldMessage[]).filter(row => row.company_id === companyId && row.environment === environment && isHeldForSharingPermission(row))
      heldFound += held.length
      if (data.length >= HELD_SHARING_E66_MESSAGE_LIMIT) issue(companyId, 'held_dgi_e66_sweep_budget_exhausted')
      for (const message of held) {
        if (input.deadlineMs !== undefined && now() >= input.deadlineMs) { issue(companyId, 'held_dgi_e66_sweep_budget_exhausted'); break }
        try {
          const answer = await readReason('gridex_read_periodic_dgi_e66_reason_v1', { p_company_id: companyId, p_message_id: message.id })
          const holdReason = (answer.data as { holdReason?: unknown } | null)?.holdReason
          if (answer.error || !answer.data) throw new Error('held_sharing_e66_reason_unavailable')
          if (holdReason === PENDING_REASON) continue
          try { actorUserId ??= await resolveConfiguredEdielAutomationActorId() } catch { issue(companyId, 'ediel_automation_actor_unavailable'); break }
          const actor = actorUserId
          const claim = await withHeldDgiE66Claim({ companyId, messageId: message.id, run: async () => {
            // Läs om under claimet: en manuell körning kan redan ha bearbetat meddelandet.
            const { data: current, error: currentError } = await (db.from('ediel_messages').select('id,company_id,environment,validation_report') as unknown as Chain).eq('id', message.id).maybeSingle()
            if (currentError) throw new Error('held_sharing_e66_reread_failed')
            if (!current || !isHeldForSharingPermission(current as HeldMessage)) return false
            await processEdielOperationalMessage({ actorUserId: actor, edielMessageId: message.id })
            return true
          } })
          if (claim.claimed && claim.value) reprocessed.push(message.id)
        } catch { failed.push(message.id) }
      }
    } catch { issue(companyId, 'held_dgi_e66_discovery_failed') }
    if (failed.length) issue(companyId, 'held_dgi_e66_reprocess_failed', failed)
  }
  return { environment, heldFound, reprocessed, companyIssues }
}
