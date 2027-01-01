import { e66BillingReads } from '@/lib/billing/e66BillingReads'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import type { MeterValueBillingGateCommand } from '@/lib/billing/meterValueBillingMatcher'
import type { DurableE66Scope } from '@/lib/inbound-mail/qualifyDurableE66'
import { evaluateGatesTogether, samePeriodRuns, type GateDecision } from '@/lib/inbound-mail/e66GateBatch'
import type { E66Claimed } from '@/lib/inbound-mail/recordE66Failure'
import { finishReplacedE66 } from '@/lib/inbound-mail/finishReplacedE66'
import { supabaseService } from '@/lib/supabase/service'

type Scope = { p_company: string; p_environment: DurableE66Scope['environment']; p_mailbox: string; p_actor: string }
type Lease = Scope & { p_source: string; p_lease: string }
type Commit = Lease & { p_next: number; p_metering_id: string; p_normalized_id: string; p_gate: MeterValueBillingGateCommand['p_gate'] }
type CommitGroup = Lease & { p_next: number; p_values: Array<{ meteringId: string; normalizedId: string; gate: MeterValueBillingGateCommand['p_gate'] }> }
type Response = PromiseLike<{ data: unknown; error: { message: string } | null }>
type ReadyResult =
  | { state: 'idle' }
  | { state: 'replaced' | 'waiting'; sourceId: string }
  | { state: 'retry_required'; sourceId: string; nextOrdinal: number; observationCount: number; reason: 'database_lock_contended' }
  | { state: 'progress' | 'sealed'; sourceId: string; nextOrdinal: number; observationCount: number }

// The ordinary REST path allows 8 seconds. Reserve a separate network margin.
const SEAL_HEADROOM_MS = 8_500
// Values that are read, evaluated and saved together. The database takes the same number at most.
const E66_READY_GROUP = 64
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('e66_readiness_receipt_invalid')
  }
  return value as Record<string, unknown>
}

export async function readyNextDurableE66(
  scope: DurableE66Scope,
  limits: { maxValues: number; budgetMs: number },
  onClaim?: E66Claimed,
): Promise<ReadyResult> {
  if (!Number.isInteger(limits.maxValues) || limits.maxValues < 1 || limits.maxValues > 1024 ||
      !Number.isInteger(limits.budgetMs) || limits.budgetMs < 1 || limits.budgetMs > 30_000) {
    throw new Error('e66_readiness_limits_invalid')
  }
  const started = performance.now()
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as {
    (name: 'gridex_claim_e66_readiness_v1', args: Scope): Response
    (name: 'gridex_read_e66_readiness_batch_v1', args: Lease & { p_limit: number }): Response
    (name: 'gridex_commit_e66_readiness_v1', args: Commit): Response
    (name: 'gridex_commit_e66_readiness_batch_v1', args: CommitGroup): Response
    (name: 'gridex_yield_e66_readiness_v1', args: Lease & { p_next: number }): Response
    (name: 'gridex_seal_e66_with_request_handoff_v1', args: Lease): Response
  }
  const nativeScope: Scope = {
    p_company: scope.companyId, p_environment: scope.environment, p_mailbox: scope.mailboxId, p_actor: scope.actorUserId,
  }
  const claimed = await rpc('gridex_claim_e66_readiness_v1', nativeScope)
  if (claimed.error) throw new Error(`e66_readiness_claim_failed:${claimed.error.message}`)
  const claim = asRecord(claimed.data)
  if (claim.kind === 'idle') return { state: 'idle' }
  if (claim.kind !== 'claimed' || claim.phase !== 'readiness' ||
      typeof claim.sourceId !== 'string' || !uuid.test(claim.sourceId) ||
      typeof claim.leaseToken !== 'string' || !uuid.test(claim.leaseToken)) {
    throw new Error('e66_readiness_claim_invalid')
  }
  const leaseUntil = typeof claim.leaseUntil === 'string' ? Date.parse(claim.leaseUntil) : NaN
  if (!Number.isFinite(leaseUntil)) throw new Error('e66_readiness_lease_deadline_invalid')
  // Convert the server wall-clock cutoff once to a local monotonic deadline.
  // Native still rechecks the actual deadline and token under the row lock.
  const leaseDeadline = performance.now() + leaseUntil - Date.now()
  const phaseDeadline = started + limits.budgetMs
  const sourceId = claim.sourceId
  onClaim?.(sourceId, claim.leaseToken)
  const lease = { ...nativeScope, p_source: sourceId, p_lease: claim.leaseToken }
  if (claim.replaced === true) return { state: await finishReplacedE66(lease, Date.now() + limits.budgetMs - (performance.now() - started)), sourceId }
  let next = typeof claim.nextOrdinal === 'number' ? claim.nextOrdinal : -1
  let observationCount = 0
  let handled = 0
  // Every group is saved before the next one is read, so a stop loses nothing.
  do {
    const limit = Math.min(E66_READY_GROUP, limits.maxValues - handled)
    const loaded = await rpc('gridex_read_e66_readiness_batch_v1', { ...lease, p_limit: limit })
    if (loaded.error) throw new Error(`e66_readiness_batch_failed:${loaded.error.message}`)
    const batch = asRecord(loaded.data)
    const { observationCount: count, nextOrdinal, values } = batch
    if (batch.sourceId !== sourceId || typeof count !== 'number' || !Number.isSafeInteger(count) ||
        typeof nextOrdinal !== 'number' || !Number.isSafeInteger(nextOrdinal) || nextOrdinal < 0 ||
        count < 1 || nextOrdinal > count || nextOrdinal !== next || (handled > 0 && count !== observationCount) ||
        !Array.isArray(values) || values.length !== Math.min(limit, count - nextOrdinal)) {
      throw new Error('e66_readiness_batch_invalid')
    }
    observationCount = count
    if (values.length === 0) break
    const meters = values.map((value, index) => {
      const entry = asRecord(value)
      const meter = asRecord(entry.meter)
      const id = meter.id
      const point = meter.metering_point_id
      const periodStart = meter.period_start
      const periodEnd = meter.period_end
      const normalizedId = entry.normalizedId
      const primarySourceId = meter.source_ediel_message_id
      if (entry.ordinal !== nextOrdinal + index || typeof normalizedId !== 'string' || !uuid.test(normalizedId) ||
          typeof id !== 'string' || !uuid.test(id) || meter.company_id !== scope.companyId ||
          typeof point !== 'string' || !uuid.test(point) || typeof periodStart !== 'string' ||
          typeof periodEnd !== 'string' || typeof primarySourceId !== 'string' || !uuid.test(primarySourceId)) {
        throw new Error('e66_readiness_meter_scope_invalid')
      }
      return { id, point, periodStart, periodEnd, normalizedId, primarySourceId }
    })
    const qualifiedValues = await loadQualifiedBillingValues(scope.companyId, meters.map((row) => row.normalizedId))

    const saveOne = async ({ index, command, done, refused }: GateDecision<MeterValueBillingGateCommand>) => {
      const result = await rpc('gridex_commit_e66_readiness_v1', {
        ...lease, p_next: next, p_metering_id: command.p_metering_value_id, p_normalized_id: command.p_normalized_value_id, p_gate: command.p_gate,
      })
      if (result.error) return refused(new Error(result.error.message))
      if (asRecord(result.data).nextOrdinal !== nextOrdinal + index + 1) throw new Error('e66_readiness_checkpoint_invalid')
      next += 1
      done()
    }
    const batchReads = e66BillingReads(scope.companyId, meters)
    const statuses = await evaluateGatesTogether(meters, ({ id, point, periodStart, periodEnd, normalizedId, primarySourceId }, commit: (command: MeterValueBillingGateCommand) => Promise<unknown>) =>
      updateMeterValueBillingReadiness({
        meterValue: {
          id, company_id: scope.companyId, metering_point_id: point,
          period_start: periodStart, period_end: periodEnd, source_ediel_message_id: primarySourceId,
        },
        sourceMessageId: primarySourceId,
        qualifiedValues, batchReads,
        async commitBillingGate(command) {
          if (command.p_company_id !== scope.companyId || command.p_gate.source_message_id !== primarySourceId ||
              command.p_metering_value_id !== id || command.p_normalized_value_id !== normalizedId) {
            throw new Error('e66_readiness_command_scope_invalid')
          }
          await commit(command)
        },
      }), async (decisions) => {
      for (const group of samePeriodRuns(decisions)) {
        // The saved position is one number. A value after one that failed waits for it.
        if (nextOrdinal + group[0].index !== next) {
          group.forEach(decision => decision.refused(new Error('e66_readiness_unavailable')))
          continue
        }
        if (group.length > 1) {
          const result = await rpc('gridex_commit_e66_readiness_batch_v1', {
            ...lease, p_next: next, p_values: group.map(({ command }) => ({
              meteringId: command.p_metering_value_id, normalizedId: command.p_normalized_value_id, gate: command.p_gate,
            })),
          })
          if (!result.error) {
            if (asRecord(result.data).nextOrdinal !== next + group.length) throw new Error('e66_readiness_checkpoint_invalid')
            next += group.length
            group.forEach(decision => decision.done())
            continue
          }
        }
        // Nothing of a refused group was saved. One at a time, the values
        // before the one with a hindrance are saved and that one gives the reason.
        for (const decision of group) {
          if (nextOrdinal + decision.index === next) await saveOne(decision)
          else decision.refused(new Error('e66_readiness_unavailable'))
        }
      }
    }, () => performance.now() - started >= limits.budgetMs)
    if (statuses.some(status => status !== 'billable')) throw new Error('e66_readiness_unavailable')
    handled += statuses.length
  } while (next < observationCount && handled < limits.maxValues && performance.now() - started < limits.budgetMs)
  if (next === observationCount &&
      Math.min(phaseDeadline, leaseDeadline) - performance.now() >= SEAL_HEADROOM_MS) {
    const sealed = await rpc('gridex_seal_e66_with_request_handoff_v1', lease)
    if (sealed.error) throw new Error(`e66_readiness_seal_failed:${sealed.error.message}`)
    const receipt = asRecord(sealed.data)
    if (receipt.state === 'retry_required') {
      if (receipt.sourceId !== sourceId || receipt.phase !== 'readiness' || receipt.checkpoint !== next ||
          receipt.reason !== 'database_lock_contended') throw new Error('e66_readiness_retry_receipt_invalid')
      return { state: 'retry_required', sourceId, observationCount, nextOrdinal: next, reason: receipt.reason }
    }
    if (receipt.state !== 'complete' || receipt.observationCount !== observationCount) throw new Error('e66_readiness_seal_invalid')
    return { state: 'sealed', sourceId, observationCount, nextOrdinal: next }
  }
  const yielded = await rpc('gridex_yield_e66_readiness_v1', { ...lease, p_next: next })
  if (yielded.error) throw new Error(`e66_readiness_yield_failed:${yielded.error.message}`)
  if (yielded.data !== true) throw new Error('e66_readiness_yield_invalid')
  return { state: 'progress', sourceId, observationCount, nextOrdinal: next }
}
