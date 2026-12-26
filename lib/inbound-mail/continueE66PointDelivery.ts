import { createUtiltsRuntimeAcks } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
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
  name: 'gridex_read_e66_point_delivery_v1' | 'gridex_step_e66_point_delivery_v1' | 'gridex_finish_e66_point_delivery_v1',
  args: Claim,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>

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
 */
export async function storeE66PointDelivery(rpc: E66PointDeliveryRpc, claim: Claim) {
  const step = async () => {
    const { data, error } = await rpc('gridex_step_e66_point_delivery_v1', claim)
    if (error) throw new Error(`e66_point_delivery_step_failed:${error.message}`)
    if (typeof data !== 'boolean') throw new Error('e66_point_delivery_step_invalid')
    return data
  }
  const checkpoint = async () => {
    if (!await step()) throw new Error('e66_point_delivery_checkpoint_invalid')
  }
  const before = await readE66PointDelivery(rpc, claim)
  if (!before) throw new Error('e66_point_delivery_receipt_invalid')
  // Each step stores or replaces at least one observation, sets one IDE
  // aside, or reports that this claim has nothing more to store.
  let remaining = before.observations + before.transactions.length + 1
  while (!await step()) {
    if (--remaining <= 0) throw new Error('e66_point_delivery_step_limit')
  }
  const saved = await readE66PointDelivery(rpc, claim)
  if (!saved) throw new Error('e66_point_delivery_receipt_invalid')
  await readyE66PointDelivery(claim.p_company, claim.p_source,
    saved.transactions.filter(row => row.stored).map(row => row.transactionId), checkpoint)
  return {
    checkpoint,
    /** Transactions that can be answered now and have no final answer yet. */
    replies: saved.transactions.filter(row => !row.finalized && (row.stored || row.disposition !== 'accepted')),
    /** False when an IDE is set aside and the source comes back later. */
    async finish() {
      const { data, error } = await rpc('gridex_finish_e66_point_delivery_v1', claim)
      if (error) throw new Error(`e66_point_finish_failed:${error.message}`)
      if (data !== null && data !== claim.p_source) throw new Error('e66_point_finish_receipt_invalid')
      return data !== null
    },
  }
}

/** Resume an open delivery from its saved decision. The file is never qualified again. */
export async function resumeE66PointDelivery(rpc: E66PointDeliveryRpc, claim: Claim): Promise<boolean> {
  try {
    const { checkpoint, finish, replies } = await storeE66PointDelivery(rpc, claim)
    const message = await getEdielMessageById(claim.p_source, { companyId: claim.p_company })
    if (!message || message.company_id !== claim.p_company || message.environment !== claim.p_environment) {
      throw new Error('e66_point_delivery_scope_invalid')
    }
    const rejected = replies.flatMap(row => row.rejection ? [{ ...row, rejection: row.rejection }] : [])
    const errors = rejected.flatMap(({ transactionId, rejection }) => 'codes' in rejection ? []
      : rejection.applicationErrors.map(error => ({ ...error, referenceQualifier: 'ACW', referenceNumber: transactionId })))
    const codes = rejected.flatMap(({ transactionId, rejection }) => 'codes' in rejection
      ? rejection.codes.map(code => ({ code, referenceQualifier: 'TN', referenceNumber: transactionId })) : [])
    const header = rejected.find(row => row.rejection.scope === 'message')?.rejection
    await createUtiltsRuntimeAcks({
      actorUserId: claim.p_actor, sourceMessage: message, pointCheckpoint: checkpoint,
      ackPlan: {
        shouldSendContrl: true, contrlOutcome: 'positive',
        shouldSendAperak: Boolean(header), aperakOutcome: header ? 'negative' : null,
        shouldSendUtiltsErr: codes.length > 0, utiltsErrCodes: [...new Set(codes.map(row => row.code))], utiltsErrDetails: codes,
        aperakApplicationErrors: errors, reason: 'Svar enligt det sparade beslutet.',
        ...(header && 'applicationErrors' in header ? { utiltsHeaderRejection: { applicationErrors: header.applicationErrors } } : {}),
      },
      transactionDispositions: replies.map(({ transactionId, disposition }) => ({
        transactionId, disposition, issueCodes: [],
        responseType: disposition === 'accepted' ? 'positive_aperak' : disposition === 'guide_rejected' ? 'negative_aperak' : 'utilts_err',
      })),
    })
    return await finish()
  } catch (error) {
    await noteUtiltsNotSaved({ actorUserId: claim.p_actor, edielMessageId: claim.p_source, error, retried: true })
    throw error
  }
}
