import { createUtiltsRuntimeAcks, sourceRequestsApplicationAcknowledgement } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { noteUtiltsNotSaved } from '@/lib/ediel/flows/utiltsNotSaved'
import { getEdielMessageById } from '@/lib/ediel/db'
import type { PointRejection } from './preparePointDelivery'
import { readyE66PointDelivery } from './readyE66PointDelivery'

type Claim = {
  p_company: string
  p_environment: 'test' | 'production'
  p_mailbox: string
  p_actor: string
  p_source: string
  p_lease: string
}
export type E66PointDeliveryRpc = (
  name: 'gridex_read_e66_point_delivery_v1' | 'gridex_step_e66_point_delivery_v1' | 'gridex_finish_e66_point_delivery_v1' | 'gridex_yield_e66_point_delivery_v1',
  args: Claim,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>

/** A file with more work than this gives the next file a turn, and continues where it stopped. */
export const E66_FILE_TURN_MS = 20_000
const REPLIES_PER_BATCH = 10
/** Every reply proves all values of its series. A series with a whole month gets a smaller batch, so the time is checked often. */
const VALUES_PER_BATCH = 2_000

/** finished: every series is answered. set_aside: a series waits. paused: the time was up and the file is free for its next turn. */
type E66TurnEnd = 'finished' | 'set_aside' | 'paused'

type SavedTransaction = {
  transactionId: string; disposition: 'accepted' | 'guide_rejected' | 'processability_rejected'
  finalized: boolean; stored: boolean; rejection?: PointRejection
}
type SavedDelivery = { observations: number; transactions: SavedTransaction[] }

/** The decision saved with the delivery, or null when this source has no open delivery. */
async function readE66PointDelivery(rpc: E66PointDeliveryRpc, claim: Claim): Promise<SavedDelivery | null> {
  const { data, error } = await rpc('gridex_read_e66_point_delivery_v1', claim)
  if (error) throw new Error(`e66_point_delivery_read_failed:${error.message}`)
  if (data === null) return null
  const saved = data as Partial<SavedDelivery> & { sourceId?: unknown }
  if (saved.sourceId !== claim.p_source || !Number.isSafeInteger(saved.observations) ||
      !Array.isArray(saved.transactions) || saved.transactions.length < 2 ||
      saved.transactions.some(row => typeof row?.transactionId !== 'string' || !row.transactionId ||
        (row.disposition === 'accepted' ? row.rejection !== undefined
          : row.disposition === 'guide_rejected' ? !row.rejection || !('applicationErrors' in row.rejection)
            : row.disposition !== 'processability_rejected' || !row.rejection || !('codes' in row.rejection)) ||
        typeof row.finalized !== 'boolean' || typeof row.stored !== 'boolean')) {
    throw new Error('e66_point_delivery_read_invalid')
  }
  return saved as SavedDelivery
}

/**
 * Store and evaluate everything that the saved decision allows. An IDE that
 * cannot be stored now is set aside by the database and is not answered.
 * Each step is saved, so the work can stop after any of them when the time is up.
 */
export async function storeE66PointDelivery(rpc: E66PointDeliveryRpc, claim: Claim, until: number, positiveRequested: boolean | ((decision: SavedDelivery) => boolean)) {
  const step = async () => {
    const { data, error } = await rpc('gridex_step_e66_point_delivery_v1', claim)
    if (error) throw new Error(`e66_point_delivery_step_failed:${error.message}`)
    if (typeof data !== 'boolean') throw new Error('e66_point_delivery_step_invalid')
    return data
  }
  const checkpoint = async () => {
    if (Date.now() < until && !await step()) throw new Error('e66_point_delivery_checkpoint_invalid')
  }
  const pause = async (): Promise<E66TurnEnd> => {
    const { data, error } = await rpc('gridex_yield_e66_point_delivery_v1', claim)
    if (error) throw new Error(`e66_point_yield_failed:${error.message}`)
    if (data !== true) throw new Error('e66_point_yield_receipt_invalid')
    return 'paused'
  }
  const paused = { checkpoint, batches: [] as SavedTransaction[][], finish: pause }
  // The initial decision is already durable. Its commit may have taken
  // the entire turn, so do not start a second storage operation then.
  if (Date.now() >= until) return paused
  const before = await readE66PointDelivery(rpc, claim)
  if (!before) throw new Error('e66_point_delivery_receipt_invalid')
  // Each step stores or replaces at least one observation, sets one IDE
  // aside, or reports that this claim has nothing more to store.
  let remaining = before.observations + before.transactions.length + 1
  while (Date.now() < until && !await step()) {
    if (--remaining <= 0) throw new Error('e66_point_delivery_step_limit')
  }
  if (Date.now() >= until) return paused
  const saved = await readE66PointDelivery(rpc, claim)
  if (!saved) throw new Error('e66_point_delivery_receipt_invalid')
  const evaluated = await readyE66PointDelivery(claim.p_company, claim.p_source,
    saved.transactions.filter(row => row.stored).map(row => row.transactionId), checkpoint, until, saved.observations / saved.transactions.length)
  if (!evaluated || Date.now() >= until) return paused
  // Accepted IDEs without a requested reply stay unfinalized. They must
  // still be evaluated above, but must never take a rejected IDE's turn.
  const positive = typeof positiveRequested === 'function' ? positiveRequested(saved) : positiveRequested
  const unanswered = saved.transactions.filter(row => !row.finalized && (row.disposition !== 'accepted' || (row.stored && positive)))
  // A single APERAK covers a header error. Its individual confirmations
  // can stop between IDEs and resume with the same APERAK in a later turn.
  const whole = saved.transactions.some(row => row.rejection?.scope === 'message')
  const size = whole ? Math.max(1, unanswered.length)
    : Math.max(1, Math.min(REPLIES_PER_BATCH, Math.floor(VALUES_PER_BATCH * saved.transactions.length / Math.max(1, saved.observations))))
  const batches = Array.from({ length: Math.ceil(unanswered.length / size) }, (_, index) => unanswered.slice(index * size, (index + 1) * size))
  return {
    checkpoint,
    /** Transactions that can be answered now and have no final answer yet, a few at a time. */
    batches,
    /** Call when the first `answered` batches have their replies. */
    async finish(answered: number): Promise<E66TurnEnd> {
      if (Date.now() >= until || answered < batches.length) return pause()
      const { data, error } = await rpc('gridex_finish_e66_point_delivery_v1', claim)
      if (error) throw new Error(`e66_point_finish_failed:${error.message}`)
      if (data !== null && data !== claim.p_source) throw new Error('e66_point_finish_receipt_invalid')
      return data !== null ? 'finished' : 'set_aside'
    },
  }
}

/** Resume an open delivery from its saved decision. The file is never qualified again. */
export async function resumeE66PointDelivery(rpc: E66PointDeliveryRpc, claim: Claim, until: number): Promise<E66TurnEnd> {
  try {
    const message = await getEdielMessageById(claim.p_source, { companyId: claim.p_company })
    if (!message || message.company_id !== claim.p_company || message.environment !== claim.p_environment) {
      throw new Error('e66_point_delivery_scope_invalid')
    }
    // A fully accepted test file has a positive APERAK plan even without AB.
    // Reconstruct that plan from the entire saved verdict, never just the remaining IDEs.
    const { checkpoint, finish, batches } = await storeE66PointDelivery(rpc, claim, until, saved =>
      (message.environment === 'test' && saved.transactions.every(row => row.disposition === 'accepted')) ||
      sourceRequestsApplicationAcknowledgement(message))
    let answered = 0
    // With every IDE set aside only CONTRL is due.
    for (const replies of batches.length ? batches : [[]]) {
      if (Date.now() >= until) break
      const rejected = replies.flatMap(row => row.rejection ? [{ ...row, rejection: row.rejection }] : [])
      const errors = rejected.flatMap(({ transactionId, rejection }) => 'codes' in rejection ? []
        : rejection.applicationErrors.map(error => ({ ...error, referenceQualifier: 'ACW', referenceNumber: transactionId })))
      const codes = rejected.flatMap(({ transactionId, rejection }) => 'codes' in rejection
        ? rejection.codes.map(code => ({ code, referenceQualifier: 'TN', referenceNumber: transactionId })) : [])
      const header = rejected.find(row => row.rejection.scope === 'message')?.rejection
      const positive = replies.some(row => row.disposition === 'accepted')
      await createUtiltsRuntimeAcks({
        actorUserId: claim.p_actor, sourceMessage: message, pointCheckpoint: checkpoint, waitingReplyDeadline: until,
        ackPlan: {
          shouldSendContrl: true, contrlOutcome: 'positive',
          shouldSendAperak: Boolean(header) || positive, aperakOutcome: header ? 'negative' : positive ? 'positive' : null,
          shouldSendUtiltsErr: codes.length > 0, utiltsErrCodes: [...new Set(codes.map(row => row.code))], utiltsErrDetails: codes,
          aperakApplicationErrors: errors, reason: 'Svar enligt det sparade beslutet.',
          ...(header && 'applicationErrors' in header ? { utiltsHeaderRejection: { applicationErrors: header.applicationErrors } } : {}),
        },
        transactionDispositions: replies.map(({ transactionId, disposition }) => ({
          transactionId, disposition, issueCodes: [],
          responseType: disposition === 'accepted' ? 'positive_aperak' : disposition === 'guide_rejected' ? 'negative_aperak' : 'utilts_err',
        })),
      })
      answered += 1
    }
    return await finish(answered)
  } catch (error) {
    await noteUtiltsNotSaved({ actorUserId: claim.p_actor, edielMessageId: claim.p_source, error, retried: true })
    throw error
  }
}
