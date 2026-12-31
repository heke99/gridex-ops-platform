import { utiltsSeriesReplyErrors } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import type { UtiltsRuntimeAckPlan, UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import { prepareMixedDurableE66 } from './prepareMixedDurableE66'

type Transactions = ReturnType<typeof prepareUtiltsPersistenceRpcArguments>['p_transactions']
type ApplicationError = { ercCode: string; fieldCode: string | null; text: string }

/** Why a series, or with scope message the whole file, is rejected. Saved with the decision. */
export type PointRejection =
  | { scope: 'transaction'; codes: string[] }
  | { scope: 'transaction' | 'message'; applicationErrors: ApplicationError[] }

const savedErrors = (errors: readonly { ercCode: string; fieldCode?: string | null; text: string }[]): ApplicationError[] =>
  errors.map(({ ercCode, fieldCode, text }) => ({ ercCode, fieldCode: fieldCode ?? null, text }))

/**
 * One decision for each physical series, or null when a series has no decision
 * of its own. An error in the header rejects every series of the file.
 */
export function preparePointDeliveryMembers(
  runtime: UtiltsRuntimeResult, ackPlan: UtiltsRuntimeAckPlan, structuralDecisionRequired: boolean,
): { disposition: 'accepted' | 'guide_rejected' | 'processability_rejected' }[] | null {
  if (!ackPlan.utiltsHeaderRejection) return prepareMixedDurableE66(runtime, structuralDecisionRequired)
  const { facts, transactionDispositions: rows } = runtime
  const ids = rows.map(row => row.transactionId)
  if (structuralDecisionRequired || ackPlan.contrlOutcome !== 'positive' || rows.length < 2 ||
      !ackPlan.utiltsHeaderRejection.applicationErrors.length || ids.some(id => !id) || new Set(ids).size !== ids.length ||
      facts.utiltsObservedTransactions?.length !== rows.length ||
      facts.utiltsObservedTransactions.some((physical, index) => physical.transactionId !== ids[index]) ||
      rows.some(row => row.disposition !== 'guide_rejected' || row.responseType !== 'negative_aperak')) return null
  return rows.map(() => ({ disposition: 'guide_rejected' }))
}

/** Adds the exact reply errors to each rejected series, and the request that a rejected series was meant to answer. */
export function withPointRejections(
  transactions: Transactions, ackPlan: UtiltsRuntimeAckPlan, dataRequestId: string | null, requestedTransactions: readonly string[],
): Transactions {
  return transactions.map(row => {
    if (row.disposition === 'accepted') return row
    if (!row.transactionId) throw new Error('e66_point_delivery_reference_required')
    const own = utiltsSeriesReplyErrors(ackPlan, row.transactionId)
    const header = ackPlan.utiltsHeaderRejection
    const rejection: PointRejection = header ? { scope: 'message', applicationErrors: savedErrors(header.applicationErrors) }
      : row.disposition === 'processability_rejected' ? { scope: 'transaction', codes: own.codes }
        : { scope: 'transaction', applicationErrors: savedErrors(own.applicationErrors) }
    return { ...row, rejection, ...(dataRequestId && requestedTransactions.includes(row.transactionId) ? { dataRequestId } : {}) }
  })
}

/** The one series of a file is rejected with a reply of its own, or by the header of the file. */
export function isSingleSeriesRejection(
  ackPlan: UtiltsRuntimeAckPlan, rows: UtiltsRuntimeResult['transactionDispositions'],
): boolean {
  if (rows.length !== 1 || !rows[0].transactionId || ackPlan.contrlOutcome !== 'positive') return false
  const [{ transactionId, disposition, responseType }] = rows
  const own = utiltsSeriesReplyErrors(ackPlan, transactionId)
  if (disposition === 'processability_rejected') return responseType === 'utilts_err' && ackPlan.shouldSendUtiltsErr && own.codes.length > 0
  return disposition === 'guide_rejected' && responseType === 'negative_aperak' && !ackPlan.shouldSendUtiltsErr &&
    ackPlan.shouldSendAperak && ackPlan.aperakOutcome === 'negative' &&
    (ackPlan.utiltsHeaderRejection?.applicationErrors ?? own.applicationErrors).length > 0
}
