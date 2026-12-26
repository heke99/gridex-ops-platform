import { createUtiltsRuntimeAcks } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { getEdielMessageById } from '@/lib/ediel/db'
import { E66_FILE_TURN_MS } from '@/lib/inbound-mail/continueE66PointDelivery'
import { mapWithConcurrency } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { failureReason } from '@/lib/inbound-mail/recordE66Failure'
import { supabaseService } from '@/lib/supabase/service'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const codes = new Set(['E10', 'E14', 'E50', 'E55'])
type Waiting = { sourceId: string; companyId: string; transactionId: string; code: string | null }

const waitingReply = (value: unknown): value is Waiting => {
  const row = value as Partial<Waiting> | null
  return typeof row?.sourceId === 'string' && uuid.test(row.sourceId) && typeof row.companyId === 'string' && uuid.test(row.companyId) &&
    typeof row.transactionId === 'string' && row.transactionId.trim() !== '' && (row.code === null || codes.has(row.code ?? ''))
}

/**
 * Drafts the one reply of a series that the steps have set aside: a positive
 * APERAK when the series is received and only its use waits for a person, or
 * UTILTS-ERR when a person has decided that the values cannot be stored. The
 * transport step queues the drafts. A failed draft is tried again next run.
 */
export async function draftWaitingE66Replies(input: {
  environment: 'test' | 'production'; mailboxIds: string[]; companyId: string | null; actorUserId: string
}, deadline: number): Promise<string[]> {
  const until = Math.min(deadline, Date.now() + E66_FILE_TURN_MS)
  if (Date.now() >= until) return []
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_e66_waiting_replies_v1', args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_e66_waiting_replies_v1', {
    p_environment: input.environment, p_mailboxes: input.mailboxIds, p_company: input.companyId,
    p_actor: input.actorUserId, p_limit: 100,
  })
  if (error) throw new Error(`e66_waiting_replies_read_failed:${error.message}`)
  if (!Array.isArray(data)) throw new Error('e66_waiting_replies_read_invalid')
  const files = Map.groupBy(data as unknown[], row => waitingReply(row) ? row.sourceId : '')
  const results = await mapWithConcurrency([...files.values()], 4, async rows => {
    if (Date.now() >= until) return null
    const waiting = rows.filter(waitingReply)
    const { sourceId, companyId } = waiting[0] ?? {}
    if (!sourceId || !companyId || waiting.length !== rows.length || (input.companyId && companyId !== input.companyId)) {
      return 'e66-waiting: e66_waiting_replies_read_invalid'
    }
    try {
      const message = await getEdielMessageById(sourceId, { companyId })
      if (!message || message.environment !== input.environment) throw new Error('e66_waiting_source_missing')
      if (Date.now() >= until) return null
      const errors = waiting.flatMap(({ transactionId, code }) => code ? [{ code, referenceQualifier: 'TN', referenceNumber: transactionId }] : [])
      await createUtiltsRuntimeAcks({
        actorUserId: input.actorUserId, sourceMessage: message, waitingReplyDeadline: until,
        ackPlan: {
          shouldSendContrl: true, contrlOutcome: 'positive', shouldSendAperak: false, aperakOutcome: null,
          shouldSendUtiltsErr: errors.length > 0, utiltsErrCodes: [...new Set(errors.map(row => row.code))], utiltsErrDetails: errors,
          aperakApplicationErrors: [], reason: 'Svar enligt det sparade beslutet.',
        },
        transactionDispositions: waiting.map(({ transactionId, code }) => code
          ? { transactionId, disposition: 'processability_rejected', issueCodes: [], responseType: 'utilts_err' }
          : { transactionId, disposition: 'accepted', issueCodes: [], responseType: 'positive_aperak' }),
      })
      return null
    } catch (cause) {
      return `e66-waiting ${sourceId}: ${failureReason(cause)}`
    }
  })
  return results.filter((item): item is string => item !== null)
}
