import { supabaseService } from '@/lib/supabase/service'

type Outcome = PromiseLike<{ data: unknown; error: { message: string } | null }>
type Rpc = {
  (name: 'gridex_claim_inbound_answers_v1', args: { p_environment: string; p_sources: string[]; p_limit: number }): Outcome
  (name: 'gridex_finish_inbound_answers_v1', args: { p_token: string; p_done: string[] }): Outcome
}
const rpc = () => supabaseService.rpc.bind(supabaseService) as unknown as Rpc

/** Messages that a run may answer. What it does not reach is first in line for the next run. */
const MESSAGES_PER_RUN = 400

/**
 * Adds the fetched messages to the waiting list and takes the ones to answer
 * now, one company at a time in turn. Without the list the fetched messages
 * are answered as before, so a read failure never holds up an answer.
 */
export async function claimInboundAnswers(environment: string, sources: string[]): Promise<{ sources: string[]; token: string | null }> {
  try {
    const { data, error } = await rpc()('gridex_claim_inbound_answers_v1', { p_environment: environment, p_sources: sources, p_limit: MESSAGES_PER_RUN })
    if (error) throw new Error(error.message)
    const claim = data as { token?: unknown; sources?: unknown } | null
    if (typeof claim?.token !== 'string' || !Array.isArray(claim.sources) || claim.sources.some(id => typeof id !== 'string')) {
      throw new Error('inbound_answers_receipt_invalid')
    }
    return { token: claim.token, sources: claim.sources as string[] }
  } catch (error) {
    console.warn('[inbound-mail] Väntelistan kunde inte läsas', error instanceof Error ? error.message : 'failed')
    return { token: null, sources }
  }
}

/** `done` leaves the list. The rest of the claim waits for the next run, and that is not counted as an attempt. */
export async function finishInboundAnswers(token: string | null, done: string[]): Promise<void> {
  if (!token) return
  const { error } = await rpc()('gridex_finish_inbound_answers_v1', { p_token: token, p_done: done })
  // The claim lapses by itself, and the messages are then answered again without effect.
  if (error) console.warn('[inbound-mail] Väntelistan kunde inte uppdateras', error.message)
}
