import { singleMessage } from '@/lib/ediel/utilts/receivedStructuralSources'
import { createHash } from 'node:crypto'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsTransactionDisposition } from '@/lib/ediel/utiltsEngine'
import { storedS02Forecast, storedUtiltsConsumption, storedUtiltsConsumptionVersionState,
  type UtiltsTransactionPersistenceResult } from '@/lib/ediel/utilts/transactionPersistence'

// R11. Receipt is not an AV11 agreement or evidence of F254. Refer the
// accepted IDE for dated review without changing the source or its ACK.
// Only ordinals are reported. Do not copy point or party IDs into the report.
export function s02ReceiptReview(message: EdielMessageRow, dispositions: readonly UtiltsTransactionDisposition[],
  results: readonly UtiltsTransactionPersistenceResult[]) {
  if (message.message_family !== 'UTILTS' || message.message_code !== 'S02' || message.direction !== 'inbound'
    || !message.company_id || !message.raw_payload) return
  if (!dispositions.some(row => row.disposition === 'accepted')) return
  // Reconcile ordinals against the original once. An unreadable envelope
  // cannot supply a review index and must not interrupt ACK processing.
  let original
  try {
    original = singleMessage(message.raw_payload, 'UTILTS')?.messages[0]
  } catch { return }
  const physical = original?.utiltsTransactions
  if (original?.messageCode !== 'S02' || !physical || physical.length !== dispositions.length) return
  const hash = createHash('sha256').update(message.raw_payload).digest('hex')
  const rows = new Map<string, UtiltsTransactionPersistenceResult | null>()
  for (const row of results) rows.set(row.transactionId, rows.has(row.transactionId) ? null : row)
  const transactions = dispositions.flatMap(({ transactionId, disposition }, transactionIndex) => {
    if (!transactionId || disposition !== 'accepted' || physical[transactionIndex]?.transactionId !== transactionId) return []
    const row = rows.get(transactionId)
    if (!row || row.persistenceStatus !== 'persisted' || row.disposition !== 'accepted'
      || row.sourceBinding?.sourceMessageId !== message.id || row.sourceBinding.rawHash !== hash
      || !storedS02Forecast(row, message.id, hash, transactionIndex)
      || storedUtiltsConsumptionVersionState(row, message.id) === 'late_older_history') return []
    const contract = storedUtiltsConsumption(row, message.id)
    if (!contract || contract.messageCode !== 'S02' || contract.seriesKind !== 'forecast'
      || contract.transactionId !== transactionId || contract.companyId !== message.company_id
      || contract.environment !== message.environment || contract.metering.capability !== 'skip'
      || contract.billing.capability !== 'skip') return []
    return [{ transactionIndex, internalReviewRequired: true, reason: 'AV11', importAllowed: false }]
  })
  return transactions.length ? { transactions } : undefined
}

// A missing match needs operator review even when the technical ACK succeeded.
// Keep this event separate from the import decision and the original referrals.
export function s02AgreementWarning(referrals: readonly { transactionIndex: number }[] | undefined,
  matched: readonly number[]) {
  if (!referrals?.length) return null
  const confirmed = new Set(matched)
  const unmatchedAgreementIndices = referrals.map(row => row.transactionIndex).filter(index => !confirmed.has(index))
  return unmatchedAgreementIndices.length ? { eventStatus: 'warning' as const, unmatchedAgreementIndices } : null
}
