import { readyE66PointDelivery } from '@/lib/inbound-mail/readyE66PointDelivery'
import { supabaseService } from '@/lib/supabase/service'

type Claim = {
  p_company: string
  p_environment: 'test' | 'production'
  p_mailbox: string
  p_actor: string
  p_source: string
  p_lease: string
}

/**
 * A newer file has replaced this one before it was finished. The values that
 * the newer file kept from this file are evaluated for billing first. Hours
 * that no newer file has are stored in turns. Then the database proves the owner
 * of every hour and the older file can be answered. When the time is up the
 * claim runs out by itself, and the next run evaluates only what remains.
 */
export async function finishReplacedE66(claim: Claim, until: number): Promise<'replaced' | 'waiting'> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_finish_replaced_e66_v1', args: Claim,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const finish = async () => {
    const { data, error } = await rpc('gridex_finish_replaced_e66_v1', claim)
    if (error) throw new Error(`e66_replaced_finish_failed:${error.message}`)
    const receipt = data as { sourceId?: unknown; state?: unknown; transactionId?: unknown } | null
    if (receipt?.sourceId !== claim.p_source || typeof receipt.transactionId !== 'string') {
      throw new Error('e66_replaced_receipt_invalid')
    }
    return { state: receipt.state, transactionId: receipt.transactionId }
  }
  let result = await finish()
  if (result.state === 'evaluate') {
    // Each batch renews the claim, and may already be the last one.
    const evaluated = await readyE66PointDelivery(claim.p_company, claim.p_source, [result.transactionId], async () => {
      if (result.state === 'evaluate') result = await finish()
    }, until)
    if (!evaluated && result.state === 'evaluate') return 'waiting'
  }
  if (result.state === 'complete') return 'replaced'
  if (result.state === 'held') throw new Error('metering_ownership_changed')
  // More hours remain to be stored, or a newer file is still being processed.
  if (result.state === 'waiting' || result.state === 'progress') return 'waiting'
  throw new Error(result.state === 'evaluate' ? 'e66_replaced_values_unavailable' : 'e66_replaced_receipt_invalid')
}
