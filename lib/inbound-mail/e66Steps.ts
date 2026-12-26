import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

/**
 * Stepwise E66 processing is on in every environment. '0' is an emergency
 * stop: files are still received, get their CONTRL and a case, and continue by
 * themselves when the stop is removed. Nothing else is answered or stored.
 */
export const e66StepsStopped = (): boolean => process.env.GRIDEX_EDIEL_DURABLE_E66?.trim() === '0'
export const e66RequestRetryEnabled = (): boolean =>
  !e66StepsStopped() && process.env.GRIDEX_EDIEL_DURABLE_E66_REQUEST_RETRY?.trim() !== '0'
export const e66Sg11ReviewEnabled = (): boolean => process.env.GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW?.trim() !== '0'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

/** Opens one case for each waiting file while the stop is on, and closes them when it is off. */
export async function reportE66Stop(input: {
  environment: 'test' | 'production'; mailboxIds: string[]; companyId: string | null; actorUserId: string
}): Promise<void> {
  const { error } = await rpc('gridex_set_e66_stop_v1', {
    p_environment: input.environment, p_mailboxes: input.mailboxIds, p_company: input.companyId,
    p_actor: input.actorUserId, p_stopped: e66StepsStopped(),
  })
  if (error) throw new Error(`e66_stop_report_failed:${error.message}`)
}

/**
 * Only the stepwise processing may decide a production E66 with several series:
 * the direct path can answer a series without storing it. True means that the
 * file is held with a case and must not be processed further here.
 */
export async function holdE66WithSeveralSeries(message: EdielMessageRow, actorUserId: string): Promise<boolean> {
  if (message.direction !== 'inbound' || message.environment !== 'production' || message.message_family !== 'UTILTS' ||
      message.message_code !== 'E66' || !message.company_id || !message.raw_payload) return false
  return outsideSteps('gridex_hold_e66_outside_steps_v1', message.company_id, message.id, actorUserId)
}

/** Opens a case when the direct path has accepted a series but not stored it. False when no case is open. */
export const openE66NotStoredCase = (companyId: string, sourceId: string, actorUserId: string): Promise<boolean> =>
  outsideSteps('gridex_open_e66_not_stored_case_v1', companyId, sourceId, actorUserId)

async function outsideSteps(name: string, companyId: string, sourceId: string, actorUserId: string): Promise<boolean> {
  const { data, error } = await rpc(name, { p_company: companyId, p_source: sourceId, p_actor: actorUserId })
  if (error) throw new Error(`e66_outside_steps_failed:${error.message}`)
  if (typeof data !== 'boolean') throw new Error('e66_outside_steps_invalid')
  return data
}
