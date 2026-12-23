import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsRuntimeResult, UtiltsValidationIssue } from '@/lib/ediel/utiltsEngine'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { avtaladeS05Produkter } from './bilateralaAvtal'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { hasS05ProductIdentity, matchesS05Product } from './registerKontroll'
import { resolveUtiltsTransactionId } from './transactionIdentity'

// SV.05, SV.06 and R5.16. A person decides on a series that the rules do not
// expect. The sender gets CONTRL only: this is not a proven fault in the message.
export type ReceivedProductReason = 'S05_PRODUCT' | 'E31_RESOLUTION' | 'ANSWERS_UNREAD'
/**
 * `product` is null when LIN and PIA do not name a product in the product list.
 * `series` is then the five PIA codes of a series outside the list, for example `Z04+X99+Z02+Z58+Z05`.
 */
export type ReceivedProductFinding = {
  transactionIndex: number; transactionId: string; product: string | null; series: string | null; applicationReference: string | null
  /** LIN is the reason why the series is not identified, although PIA is readable. */
  line?: 'mismatch' | 'not_in_list'
}

export const receivedProductText = {
  S05_PRODUCT: 'Okänd produkt i S05. Jämför med avtalet med balansansvarig. Bevaka kvittensfristen.',
  E31_RESOLUTION: 'E31 per kvart eller dygn ska inte skickas till oss för el. Kontrollera upplösningen och bevaka kvittensfristen.',
  ANSWERS_UNREAD: 'Tidigare svar på meddelandet kunde inte läsas. Inget är ändrat och inget nytt svar är skickat. Kör meddelandet igen.',
} as const satisfies Record<ReceivedProductReason, string>

const lineText = {
  mismatch: 'LIN saknas eller stämmer inte med produkten i PIA:',
  not_in_list: 'Produktlistan har inget värde i LIN för serien, så LIN kan inte bekräfta den:',
} as const

const productCodes = new Map(UTILTS_TIME_SERIES_PRODUCTS.map(row => [row.tuple.join('+'), row.productCode]))
// The list names the settlement series under S01, and they are sent in S05 as well.
const s05Codes = new Map(UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === 'S01').map(row => [row.tuple.join('+'), row.productCode]))

// The product list of 2026-09-28 (TSP20260928), ProcessType for the settlement series above. The rest of them have none.
// Products for other messages also have one there (A52 for S419, S420, S423, S424, S431 and S432, A17 for U108Q). They are never S05.
const processTypes = new Map(Object.entries({
  A01: 'S1027_5', A05: 'M346Q', A06: '5031', A08: 'L420Q L562Q L563Q', A40: 'S1027_6', A47: '5032 5033 S444 S445 S446 S447',
  A51: 'S398 S399 S427 S428 S429 S430', A52: 'S195 S197 S307 S402 S403 S437', Z05: 'L768 S337_1 S338_1 S342_2',
}).flatMap(([process, codes]) => codes.split(' ').map(code => [code, process] as const)))
// The same list, UTILTSProductIdentification. All other products use 8716867000030.
// S398, S399, S402 and S403 have no value there, so nothing in LIN can confirm them.
const productLines = new Map<string, string | null>([
  ...['S195', 'S196', 'S197', 'S427', 'S428', 'S429', 'S430', 'S437', 'S444', 'S445', 'S446', 'S447'].map(code => [code, '8716867000016'] as const),
  ['S307', '7331507000051'], ...['S398', 'S399', 'S402', 'S403'].map(code => [code, null] as const),
])

/** The product a series names in the list, with its own process type and its identity in LIN. */
export function listedS05Product(series: string): { product: string; process: string | null; line: string | null } | null {
  const product = s05Codes.get(series)
  return product ? { product, process: processTypes.get(product) ?? null,
    line: productLines.has(product) ? productLines.get(product)! : '8716867000030' } : null
}

/** The unexpected series in the original. S05 still has to be compared with the agreement. */
export function unexpectedReceivedProducts(raw: string, code: 'S05' | 'E31'): ReceivedProductFinding[] {
  const { headers, transactions, una } = observeUtiltsFieldScopes(raw)
  return transactions.flatMap((scope, index) => {
    if (scope.messageCode !== code) return []
    const header = headers.find(item => item.messageIndex === scope.messageIndex)
    const app = segmentComposite(header?.segments.find(segment => segment.tag === 'UNB'), 7, una)[0]?.trim().toUpperCase() ?? ''
    const parsed = parseUtiltsTimeSeriesProduct(scope, una)
    const tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    // LIN and PIA together name the S05 product. One of them alone proves nothing.
    const listed = tuple ? (code === 'S05' ? s05Codes : productCodes).get(tuple.join('+')) ?? null : null
    const line = listed && productLines.has(listed) ? productLines.get(listed)! : undefined
    const own = [...scope.segments, ...scope.observations.flatMap(item => item.segments)]
    const identified = code !== 'S05' || (line !== null && hasS05ProductIdentity(own, una, line))
    const sent = own.filter(segment => segment.tag === 'LIN')
    const lineReason = identified || !tuple ? undefined : line === null ? 'not_in_list' as const
      : sent.length !== 1 || segmentComposite(sent[0], 3, una)[0] !== (line ?? '8716867000030') ? 'mismatch' as const : undefined
    const product = identified ? listed : null
    const series = identified && !listed && tuple ? tuple.join('+') : null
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
    return [{ transactionIndex: index, transactionId: resolveUtiltsTransactionId(scope.referenceNumber, index), product, series,
      applicationReference: app || null, ...(lineReason ? { line: lineReason } : {}) }]
  })
}

/** Transactions that this company already accepted from the same message keep their answer. Null when they cannot be read. */
export async function alreadyAccepted(message: EdielMessageRow): Promise<Set<string> | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await tenantSelect(message.company_id!, 'ediel_ack_transaction_results', 'source_transaction_id')
        .eq('environment', message.environment).eq('source_message_id', message.id).eq('disposition', 'accepted')
      if (!error) return new Set(((data ?? []) as unknown as { source_transaction_id: string }[]).map(row => row.source_transaction_id))
    } catch { /* Read once more. */ }
  }
  return null
}

/**
 * The agreement names a product by its code, or a series outside the product list by its five PIA codes.
 * The process in field 311 is the ordinary one or the product's own process type in the list.
 */
function agreedCode(item: ReceivedProductFinding): string | null {
  const process = item.product ? processTypes.get(item.product) : undefined
  return item.applicationReference === '23-DDQ-S05-S' || (process && item.applicationReference === `23-DDQ-S05-${process}`)
    ? item.product ?? item.series : null
}

/** Hold only the accepted transactions a person must look at. Rejections and other series stay. */
export async function reviewReceivedProducts(message: EdielMessageRow, code: string, runtime: UtiltsRuntimeResult): Promise<{
  reason: ReceivedProductReason; transactions: ReceivedProductFinding[]; runtime: UtiltsRuntimeResult; answersUnread: boolean
} | undefined> {
  if ((code !== 'S05' && code !== 'E31') || !runtime.validation.syntaxOk || !message.company_id) return
  let found = unexpectedReceivedProducts(message.raw_payload ?? '', code).filter(item => {
    const own = runtime.transactionDispositions[item.transactionIndex]
    return own?.disposition === 'accepted' && own.transactionId === item.transactionId
  })
  if (!found.length) return
  if (code === 'S05' && found.some(agreedCode)) {
    // An agreement that cannot be read is not an agreement.
    const agreed = await avtaladeS05Produkter(message).catch(() => new Set<string>())
    found = found.filter(item => !agreed.has(agreedCode(item) ?? ''))
  }
  const accepted = found.length ? await alreadyAccepted(message) : null
  // Without the earlier answers the series is held. The database refuses to replace a saved answer.
  const answersUnread = accepted === null
  found = found.filter(item => !accepted?.has(item.transactionId))
  if (!found.length) return
  const reason: ReceivedProductReason = code === 'S05' ? 'S05_PRODUCT' : 'E31_RESOLUTION'
  const held = new Set(found.map(item => item.transactionIndex))
  const transactionDispositions = runtime.transactionDispositions.map((item, index) => held.has(index)
    ? { ...item, disposition: 'internal_review' as const, responseType: 'none' as const, issueCodes: [...item.issueCodes, reason] } : item)
  const text = receivedProductText[reason]
  const lines = (['mismatch', 'not_in_list'] as const).flatMap(line => {
    const own = found.filter(item => item.line === line).map(item => item.transactionId)
    return own.length ? [` ${lineText[line]} ${own.join(', ')}.`] : []
  }).join('')
  const issues = found.map((item): UtiltsValidationIssue => ({
    severity: 'warning', kind: 'functional', code: reason,
    title: code === 'S05' ? 'Okänd produkt i S05' : 'E31 har fel upplösning', description: item.line ? `${text} ${lineText[item.line]} ${item.transactionId}.` : text,
    referenceNumber: item.transactionId, lineItemReference: item.transactionId,
  }))
  return { reason, transactions: found, answersUnread, runtime: {
    ...runtime, transactionDispositions,
    validation: { ...runtime.validation, ok: false, issues: [...runtime.validation.issues, ...issues],
      classification: runtime.validation.classification === 'accepted' ? 'internal_review' : runtime.validation.classification },
    ackPlan: { ...runtime.ackPlan, reason: `${text} Transaktion: ${found.map(item => item.transactionId).join(', ')}.${lines}`,
      ...(transactionDispositions.every(item => item.disposition === 'internal_review') ? { shouldSendAperak: false, aperakOutcome: null } : {}) },
  } }
}
