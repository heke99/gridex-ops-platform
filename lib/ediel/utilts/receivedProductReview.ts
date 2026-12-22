import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeResult, UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { avtaladeS05Produkter } from './bilateralaAvtal'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { matchesS05Product } from './registerKontroll'
import { resolveUtiltsTransactionId } from './transactionIdentity'

// SV.05, SV.06 and R5.16. A person decides on a series that the rules do not
// expect. The sender gets CONTRL only: this is not a proven fault in the message.
export type ReceivedProductReason = 'S05_PRODUCT' | 'E31_RESOLUTION'
/** `product` is null when the product list has no single code for the five values. */
export type ReceivedProductFinding = {
  transactionIndex: number; transactionId: string; product: string | null; applicationReference: string | null
}

export const receivedProductText = {
  S05_PRODUCT: 'Okänd produkt i S05. Jämför med avtalet med balansansvarig. Bevaka kvittensfristen.',
  E31_RESOLUTION: 'E31 per kvart eller dygn ska inte skickas till oss för el. Kontrollera upplösningen och bevaka kvittensfristen.',
} as const satisfies Record<ReceivedProductReason, string>

const productCodes = new Map(UTILTS_TIME_SERIES_PRODUCTS.map(row => [row.tuple.join('+'), row.productCode]))

/** The unexpected series in the original. S05 still has to be compared with the agreement. */
export function unexpectedReceivedProducts(raw: string, code: 'S05' | 'E31'): ReceivedProductFinding[] {
  const { headers, transactions, una } = observeUtiltsFieldScopes(raw)
  return transactions.flatMap((scope, index) => {
    if (scope.messageCode !== code) return []
    const header = headers.find(item => item.messageIndex === scope.messageIndex)
    const app = segmentComposite(header?.segments.find(segment => segment.tag === 'UNB'), 7, una)[0]?.trim().toUpperCase() ?? ''
    const parsed = parseUtiltsTimeSeriesProduct(scope, una)
    const tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    const product = tuple ? productCodes.get(tuple.join('+')) ?? null : null
    if (code === 'S05') {
      if ((product === '5031' || product === 'M346Q') && matchesS05Product(app, product)) return []
    } else {
      // Only a supplier or a balance responsible party receives shares per month.
      // The settlement party's quarter and day series are not affected.
      const roles = [app.split('-')[1], ...(header?.segments ?? []).filter(segment => segment.tag === 'NAD')
        .map(segment => segmentComposite(segment, 1, una)[0]?.trim().toUpperCase())]
      if (!roles.includes('DDQ') && !roles.includes('DDK')) return []
      const resolutions = scope.segments.filter(segment => segment.tag === 'DTM').map(segment => segmentComposite(segment, 1, una))
        .filter(value => value[0] === '354')
      if (tuple?.[3] === 'Z58' && resolutions.length === 1 && resolutions[0][1] === '1' && resolutions[0][2] === '802') return []
    }
    return [{ transactionIndex: index, transactionId: resolveUtiltsTransactionId(scope.referenceNumber, index), product,
      applicationReference: app || null }]
  })
}

/** Transactions that this company already accepted from the same message keep their answer. */
async function alreadyAccepted(message: EdielMessageRow): Promise<Set<string>> {
  try {
    const { data, error } = await tenantSelect(message.company_id!, 'ediel_ack_transaction_results', 'source_transaction_id')
      .eq('environment', message.environment).eq('source_message_id', message.id).eq('disposition', 'accepted')
    // The database still refuses to replace a saved answer.
    return new Set(error ? [] : ((data ?? []) as unknown as { source_transaction_id: string }[]).map(row => row.source_transaction_id))
  } catch { return new Set() }
}

/** Hold only the accepted transactions a person must look at. Rejections and other series stay. */
export async function reviewReceivedProducts(message: EdielMessageRow, code: string, runtime: UtiltsRuntimeResult): Promise<{
  reason: ReceivedProductReason; transactions: ReceivedProductFinding[]; runtime: UtiltsRuntimeResult
} | undefined> {
  if ((code !== 'S05' && code !== 'E31') || !runtime.validation.syntaxOk || !message.company_id) return
  let found = unexpectedReceivedProducts(message.raw_payload ?? '', code).filter(item => {
    const own = runtime.transactionDispositions[item.transactionIndex]
    return own?.disposition === 'accepted' && own.transactionId === item.transactionId
  })
  if (!found.length) return
  // An agreement can add a product to the ordinary process, but cannot move 5031 or M346Q to another one.
  const mayBeAgreed = (item: ReceivedProductFinding) => code === 'S05' && item.product !== null && item.applicationReference === '23-DDQ-S05-S'
  if (found.some(mayBeAgreed)) {
    // An agreement that cannot be read is not an agreement.
    const agreed = await avtaladeS05Produkter(message).catch(() => new Set<string>())
    found = found.filter(item => !mayBeAgreed(item) || !agreed.has(item.product!))
  }
  if (found.length) {
    const accepted = await alreadyAccepted(message)
    found = found.filter(item => !accepted.has(item.transactionId))
  }
  if (!found.length) return
  const reason: ReceivedProductReason = code === 'S05' ? 'S05_PRODUCT' : 'E31_RESOLUTION'
  const held = new Set(found.map(item => item.transactionIndex))
  const transactionDispositions = runtime.transactionDispositions.map((item, index) => held.has(index)
    ? { ...item, disposition: 'internal_review' as const, responseType: 'none' as const, issueCodes: [...item.issueCodes, reason] } : item)
  const text = receivedProductText[reason]
  const issues = found.map((item): UtiltsValidationIssue => ({
    severity: 'warning', kind: 'functional', code: reason,
    title: code === 'S05' ? 'Okänd produkt i S05' : 'E31 har fel upplösning', description: text,
    referenceNumber: item.transactionId, lineItemReference: item.transactionId,
  }))
  return { reason, transactions: found, runtime: {
    ...runtime, transactionDispositions,
    validation: { ...runtime.validation, ok: false, issues: [...runtime.validation.issues, ...issues],
      classification: runtime.validation.classification === 'accepted' ? 'internal_review' : runtime.validation.classification },
    ackPlan: { ...runtime.ackPlan, reason: `${text} Transaktion: ${found.map(item => item.transactionId).join(', ')}.`,
      ...(transactionDispositions.every(item => item.disposition === 'internal_review') ? { shouldSendAperak: false, aperakOutcome: null } : {}) },
  } }
}
