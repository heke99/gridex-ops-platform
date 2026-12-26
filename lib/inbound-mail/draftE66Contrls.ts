import { prepareDurableE66TechnicalRejection } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import { getEdielMessageById } from '@/lib/ediel/db'
import { draftDurableE66Contrl } from '@/lib/ediel/flows/durableE66Contrl'
import { E66_FILE_TURN_MS } from '@/lib/inbound-mail/continueE66PointDelivery'
import { mapWithConcurrency } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { failureReason } from '@/lib/inbound-mail/recordE66Failure'
import { supabaseService } from '@/lib/supabase/service'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Drafts the one CONTRL of every received E66 in the run that read the file:
 * positive, or negative for a syntax error or a reused interchange reference.
 * The qualification finds the same draft later and never makes a second one.
 * A file that fails here is tried again there, where the failure is counted.
 */
export async function draftE66Contrls(input: {
  environment: 'test' | 'production'; mailboxIds: string[]; companyId: string | null; actorUserId: string
}, deadline: number): Promise<string[]> {
  const until = Math.min(deadline, Date.now() + E66_FILE_TURN_MS)
  if (Date.now() >= until) return []
  const checkTime = () => {
    if (Date.now() >= until) throw SAME_MAIL_DEADLINE
  }
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_e66_without_contrl_v1', args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_e66_without_contrl_v1', {
    p_environment: input.environment, p_mailboxes: input.mailboxIds, p_company: input.companyId,
    p_actor: input.actorUserId, p_limit: 100,
  })
  if (error) throw new Error(`e66_contrl_read_failed:${error.message}`)
  if (!Array.isArray(data)) throw new Error('e66_contrl_read_invalid')
  const { actorUserId, environment } = input
  const results = await mapWithConcurrency(data as { sourceId: unknown; companyId: unknown }[], 4, async ({ sourceId, companyId }) => {
    if (Date.now() >= until) return null
    if (typeof sourceId !== 'string' || !uuid.test(sourceId) || typeof companyId !== 'string' || !uuid.test(companyId) ||
        (input.companyId && companyId !== input.companyId)) return 'e66-contrl: e66_contrl_read_invalid'
    try {
      const message = await getEdielMessageById(sourceId, { companyId })
      if (!message) throw new Error('e66_contrl_source_missing')
      if (Date.now() >= until) return null
      const scope = { message, actorUserId, companyId, environment, sourceId, checkTime }
      if (await prepareDurableE66TechnicalRejection(scope)) return null
      if (Date.now() >= until) return null
      const { reuse } = await draftDurableE66Contrl(message, actorUserId, checkTime)
      if (reuse && Date.now() < until) await prepareDurableE66TechnicalRejection({ ...scope, reuse })
      return null
    } catch (cause) {
      if (cause === SAME_MAIL_DEADLINE) return null
      return `e66-contrl ${sourceId}: ${failureReason(cause)}`
    }
  })
  return results.filter((item): item is string => item !== null)
}
