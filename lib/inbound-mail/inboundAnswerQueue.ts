import { supabaseService } from '@/lib/supabase/service'

type Outcome = PromiseLike<{ data: unknown; error: { message: string } | null }>
type Rpc = {
  (name: 'gridex_claim_inbound_answers_v1', args: { p_environment: string; p_sources: string[]; p_limit: number }): Outcome
  (name: 'gridex_finish_inbound_answers_v1', args: { p_token: string; p_done: string[] }): Outcome
}
const rpc = () => supabaseService.rpc.bind(supabaseService) as unknown as Rpc

/** Messages that a run may answer. What it does not reach is first in line for the next run. */
const MESSAGES_PER_RUN = 400

export type AnswerWarning = {
  reason: 'large_queue' | 'waiting_ten_minutes' | 'deadline_reached' | 'unavailable'
  waiting: number | null
  oldestSeconds: number | null
}

function queueWarning(waiting: unknown, oldestSeconds: unknown): AnswerWarning | undefined {
  if (typeof waiting !== 'number' || !Number.isSafeInteger(waiting) || waiting < 0 ||
      typeof oldestSeconds !== 'number' || !Number.isSafeInteger(oldestSeconds) || oldestSeconds < 0) {
    return { reason: 'unavailable', waiting: null, oldestSeconds: null }
  }
  if (!waiting || (waiting <= MESSAGES_PER_RUN && oldestSeconds < 600)) return
  const reason = oldestSeconds >= 1800 ? 'deadline_reached' : oldestSeconds >= 600 ? 'waiting_ten_minutes' : 'large_queue'
  return { reason, waiting, oldestSeconds }
}

type AnswerClaim = { warning?: AnswerWarning; sources: string[]; token: string | null; retryEnvironment?: string }

/**
 * Adds the fetched messages to the waiting list and takes the ones to answer
 * now, one company at a time in turn. Without the list the fetched messages
 * are answered as before, so a read failure never holds up an answer.
 */
export async function claimInboundAnswers(environment: string, sources: string[]): Promise<AnswerClaim> {
  try {
    const { data, error } = await rpc()('gridex_claim_inbound_answers_v1', { p_environment: environment, p_sources: sources, p_limit: MESSAGES_PER_RUN })
    if (error) throw new Error(error.message)
    const claim = data as { token?: unknown; sources?: unknown; waiting?: unknown; oldestSeconds?: unknown } | null
    if (typeof claim?.token !== 'string' || !Array.isArray(claim.sources) || claim.sources.some(id => typeof id !== 'string')) {
      throw new Error('inbound_answers_receipt_invalid')
    }
    const warning = queueWarning(claim.waiting, claim.oldestSeconds)
    if (warning) console.warn('[inbound-mail] Kontrollera svarskön och utkorgen', { environment, ...warning })
    return { token: claim.token, sources: claim.sources as string[], warning }
  } catch (error) {
    console.warn('[inbound-mail] Väntelistan kunde inte läsas', error instanceof Error ? error.message : 'failed')
    return { token: null, sources, retryEnvironment: environment, warning: queueWarning(null, null) }
  }
}

/** `done` leaves the list. The rest of the claim waits for the next run, and that is not counted as an attempt. */
export async function finishInboundAnswers(claim: AnswerClaim, done: string[]): Promise<void> {
  if (!claim.token) {
    // When the list was unavailable the fetched messages ran without a claim.
    // Save only the unfinished ones. Release any other work picked up in the same call.
    if (!claim.retryEnvironment) return
    const completed = new Set(done)
    const pending = claim.sources.filter(id => !completed.has(id))
    if (!pending.length) return
    const retry = await claimInboundAnswers(claim.retryEnvironment, pending)
    if (!retry.token) throw new Error('inbound_answers_pending_not_saved')
    return finishInboundAnswers(retry, [])
  }
  const { error } = await rpc()('gridex_finish_inbound_answers_v1', { p_token: claim.token, p_done: done })
  // The claim lapses by itself, and the messages are then answered again without effect.
  if (error) console.warn('[inbound-mail] Väntelistan kunde inte uppdateras', error.message)
}
