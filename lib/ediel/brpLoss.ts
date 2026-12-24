// BRP-bortfall (rättningsplanen 2026-12-07, steg 3; fel-ID G2-BRP-BORTFALL).
// Fristen för att återställa balansansvaret räknas av regelregistret
// (BRP-BORTFALL-FRIST: tio vardagar, dock högst femton kalenderdagar, med
// helgflytt enligt lag 1930:173). Databasen tar emot fristens slut och räknar
// ingen egen frist. En underrättelse före 2027-01-01 har ingen period i
// registret och avvisas (fail closed).
import { evaluateRule } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'

const RULE_ID = 'BRP-BORTFALL-FRIST'

export const BRP_LOSS_REASONS = {
  liquidation: 'Likvidation',
  payments_suspended: 'Inställda betalningar',
  bankruptcy: 'Konkurs',
  waiver: 'Bolaget har meddelat att det inte kommer att återställa balansansvaret',
} as const

export type BrpLossObstacle = {
  reason: keyof typeof BRP_LOSS_REASONS
  occurredAt: string
  evidenceReference: string
}

const registrationCodes = new Set([
  'brp_loss_actor_forbidden', 'brp_loss_invalid_input', 'brp_loss_metering_point_not_in_company',
  'brp_loss_not_open', 'brp_loss_obstacle_conflict', 'brp_loss_obstacle_invalid',
])

async function readBrpResult<T>(request: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const result = await Promise.resolve(request).catch(() => null)
  if (!result || result.error) {
    const code = result?.error?.message
    throw new Error(code && registrationCodes.has(code) ? code : 'Bortfallet kunde inte behandlas.')
  }
  return result.data
}

function obstacleArgs(obstacle: BrpLossObstacle) {
  return {
    p_reason: obstacle.reason,
    p_occurred_at: obstacle.occurredAt,
    p_evidence_reference: obstacle.evidenceReference,
  }
}

export async function interruptBrpLoss(input: {
  companyId: string; actorUserId: string; lossId: string; obstacle: BrpLossObstacle
}) {
  const data = await readBrpResult(supabaseService.rpc('ediel_interrupt_brp_loss_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_loss_id: input.lossId,
    ...obstacleArgs(input.obstacle),
  }))
  if (!data || !['interrupted', 'existing'].includes(data.status) || data.lossId !== input.lossId ||
      data.obstacleReason !== input.obstacle.reason || data.dueAt !== null) throw new Error('brp_loss_interrupt_result_invalid')
}

export type BrpLossRegistration = {
  obstacle?: BrpLossObstacle
  companyId: string
  actorUserId: string
  environment: 'test' | 'production'
  meteringPointId: string
  /** När elhandlaren tog del av, eller kunde ta del av, den första underrättelsen (zonad ISO 8601). */
  notifiedAt: string
  sourceReference: string
  sourceSha256: string
}

/** Fristens slut för ett bortfall, ur regelregistret. */
export function brpLossRestoreDeadline(notifiedAt: string) {
  const result = evaluateRule(RULE_ID, { kontrolleradAt: notifiedAt }, notifiedAt)
  const dueAt = result.utfall.detalj?.fristTill
  if (typeof dueAt !== 'string') throw new Error('brp_loss_deadline_unavailable')
  return { dueAt, editionHash: result.editionHash, lage: result.period.lage }
}

export async function registerBrpLoss(input: BrpLossRegistration): Promise<{ status: 'registered' | 'existing'; lossId: string; dueAt: string | null; obstacleReason?: BrpLossObstacle['reason'] }> {
  const { dueAt, editionHash, lage } = brpLossRestoreDeadline(input.notifiedAt)
  const data = await readBrpResult(supabaseService.rpc(input.obstacle ? 'ediel_register_brp_loss_v2' : 'ediel_register_brp_loss_v1', {
    ...(input.obstacle ? obstacleArgs(input.obstacle) : {}),
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_environment: input.environment,
    p_metering_point_id: input.meteringPointId,
    p_notified_at: input.notifiedAt,
    p_source_reference: input.sourceReference,
    p_source_sha256: input.sourceSha256,
    p_due_at: dueAt,
    p_rule_id: RULE_ID,
    p_edition_hash: editionHash,
    p_period_mode: lage,
  }))
  if (!data || !['registered', 'existing'].includes(data.status)) throw new Error('brp_loss_register_result_invalid')
  if (input.obstacle && (data.obstacleReason !== input.obstacle.reason || data.dueAt !== null)) {
    throw new Error('brp_loss_interrupt_result_invalid')
  }
  return data
}

type Candidate = {
  id: string
  company_id: string
  notified_at: string
  restore_due_at: string
  restored_at: string | null
  restored_event_id: string | null
}

/**
 * Bevakningen: ett öppet bortfall med återställande Z09B stängs, och ett
 * bortfall vars frist passerat utan återställning får en överskriden uppgift.
 * Fristen räknas om ur registret från underrättelsen.
 */
export async function watchBrpLossDeadlines(input: { checkedAt?: string; limit?: number } = {}) {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const data = await readBrpResult(supabaseService.rpc('gridex_brp_loss_watch_candidates_v1', { p_limit: input.limit ?? 200 }))
  let restored = 0
  let overdue = 0
  let failed = 0
  for (const row of (data ?? []) as Candidate[]) {
    try {
      const result = evaluateRule(RULE_ID, { aterstalldAt: row.restored_at, kontrolleradAt: checkedAt }, row.notified_at)
      const outcome = result.utfall.status === 'pass' ? 'restored' : result.utfall.status === 'fail' ? 'overdue' : null
      if (!outcome) continue
      const { data: written, error: writeError } = await supabaseService.rpc('gridex_record_brp_loss_outcome_v1', {
        p_company_id: row.company_id,
        p_loss_id: row.id,
        p_outcome: outcome,
        p_checked_at: checkedAt,
        p_restored_at: outcome === 'restored' ? row.restored_at : null,
        p_restored_event_id: outcome === 'restored' ? row.restored_event_id : null,
        p_edition_hash: result.editionHash,
      })
      if (writeError) throw new Error(writeError.message)
      if (written !== 'updated') continue
      if (outcome === 'restored') restored += 1
      else overdue += 1
    } catch {
      failed += 1
      console.warn('[brp-loss-watch] Kunde inte bevaka BRP-bortfall', row.id)
    }
  }
  return { restored, overdue, failed }
}
