import 'server-only'

import { supabaseService } from '@/lib/supabase/service'
import type { EdielEnvironment } from '@/lib/ediel/types'

// R44.5.6. S05, E31 and S03 are series for a grid area. The database owns the rule for
// what can be stored, who may send it and what a person has approved. The app asks before
// it answers the sender, so that one odd series does not stop the rest of the message.
const STATES = ['saved', 'ready', 'unstorable', 'sender_unknown', 'area_unknown', 'not_listed'] as const
export type AreaSeriesState = typeof STATES[number]
export type AreaSeriesSource = { companyId: string; environment: EdielEnvironment; sourceId: string }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
async function call(name: string, own: AreaSeriesSource, args: Record<string, unknown> = {}): Promise<unknown> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc(name, { p_company_id: own.companyId, p_environment: own.environment, p_source_id: own.sourceId, ...args })
  if (error) throw new Error(error.message)
  return data
}

/** The state of every transaction in one received message, by transaction id. Null when it cannot be read. */
export async function readAreaSeriesStates(own: AreaSeriesSource): Promise<ReadonlyMap<string, AreaSeriesState> | null> {
  try {
    const data = await call('gridex_read_utilts_area_series_v1', own)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const rows = Object.entries(data)
    return rows.every(([, state]) => STATES.includes(state as AreaSeriesState)) ? new Map(rows as [string, AreaSeriesState][]) : null
  } catch { return null }
}

/** A person takes responsibility for one S05 series outside the product list. The message is then run again. */
export async function approveAreaSeries(own: AreaSeriesSource, input: { actorUserId: string; transactionId: string; reason: string }): Promise<void> {
  await call('gridex_approve_utilts_area_series_v1', own, {
    p_actor_user_id: input.actorUserId, p_transaction_id: input.transactionId, p_reason: input.reason.trim(),
  })
}
