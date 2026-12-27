import { openEdielOutboxBatch } from '@/lib/ediel/outbox/batchJournal'
import { EDIEL_OUTBOX_MAX_LANES, processEdielOutbox, type EdielOutboxRun } from '@/lib/ediel/outbox/processEdielOutbox'

// Admission budget: an already-started send finishes under its transport's
// existing timeout and reconciliation rules. This does not cancel SMTP.
export const EDIEL_OUTBOX_DRAIN_BUDGET_MS = 45_000
export const EDIEL_OUTBOX_DRAIN_MAX_BATCHES = 40
/** The scheduled run starts every other minute and starts no new send in the last twenty seconds before the next one. */
export const EDIEL_OUTBOX_SCHEDULED_BUDGET_MS = 100_000

/** Simultaneous sends in the scheduled run. Every send opens its own connection to the shared mail account. */
export function edielOutboxLanes(value = process.env.EDIEL_OUTBOX_LANES): number {
  const lanes = Number(value ?? 4)
  return Number.isInteger(lanes) && lanes >= 1 ? Math.min(lanes, EDIEL_OUTBOX_MAX_LANES) : 4
}

export async function drainEdielOutbox(params: {
  actorUserId: string
  environment?: 'test' | 'production' | string | null
  limit?: number
  budgetMs?: number
  maxBatches?: number
  lanes?: number
  now?: () => number
}): Promise<Omit<EdielOutboxRun, 'stoppedBy'> & { batches: number; stoppedBy: 'queue_empty' | 'budget' | 'max_batches' | 'repeated_rows' | 'dependency_failure' | 'smtp_unavailable' }> {
  const now = params.now ?? Date.now
  const deadlineMs = now() + Math.max(0, params.budgetMs ?? EDIEL_OUTBOX_DRAIN_BUDGET_MS)
  const limit = Math.max(1, Math.min(params.limit ?? 25, 100))
  const maxBatches = Math.max(1, Math.min(params.maxBatches ?? EDIEL_OUTBOX_DRAIN_MAX_BATCHES, EDIEL_OUTBOX_DRAIN_MAX_BATCHES))
  const seen = new Set<string>()
  const journal=await openEdielOutboxBatch(params)
  const total: EdielOutboxRun = { runId:journal.runId,remainingReady:null,claimed: 0, processed: 0, sent: 0, repaired: 0, failed: 0, blocked: 0, deliveryUncertain: 0, staleDeliveryUncertain: 0, results: [], stoppedBy: null }
  let batches = 0
  async function finish(reason:'queue_empty'|'budget'|'max_batches'|'repeated_rows'|'dependency_failure'|'smtp_unavailable') {
    try {
      const receipt=await journal.note({kind:'finish',reason})
      total.remainingReady=typeof receipt.remainingReady==='number'?receipt.remainingReady:null
    } catch { reason='dependency_failure' }
    return {...total,batches,stoppedBy:reason}
  }
  for (;;) {
    if (now() >= deadlineMs) return finish('budget')
    const run = await processEdielOutbox({ actorUserId: params.actorUserId, allCompanies: true,
      environment: params.environment ?? null, limit, deadlineMs, now, seenIds: seen, journal, lanes: params.lanes })
    batches += 1
    for (const result of run.results) seen.add(String(result.id))
    total.claimed += run.claimed
    total.processed += run.processed
    total.sent += run.sent
    total.repaired += run.repaired
    total.failed += run.failed
    total.blocked += run.blocked
    total.deliveryUncertain += run.deliveryUncertain
    total.staleDeliveryUncertain += run.staleDeliveryUncertain
    total.results.push(...run.results)
    if (run.stoppedBy) return finish(run.stoppedBy)
    if (run.claimed < limit) return finish('queue_empty')
    if (batches >= maxBatches) return finish('max_batches')
  }
}
