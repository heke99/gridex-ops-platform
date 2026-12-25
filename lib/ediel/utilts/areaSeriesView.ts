import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_PRODUCT_NAMES } from '@/lib/ediel/rulebook/utiltsProductNames'
import type { AreaSeriesState } from './areaSeries'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { explainAreaSeries, isReceivedProductReason, listedProduct, receivedProductText } from './receivedProductReview'
import { resolveUtiltsTransactionId } from './transactionIdentity'

export type SeriesAnswer = { source_transaction_id: string; disposition: string; persistence_status: string; issue_codes: string[] | null }
export type SeriesView = {
  transactionId: string; code: string | null; name: string; status: string; reason: string | null; note: string | null
  area: string | null; period: string | null; unit: string | null; values: string[]; canApprove: boolean; held: boolean
}
const NOT_FOR_SUPPLIERS = 'Skickas normalt inte till leverantörer. Används aldrig till faktura, kundens mätvärden eller andelstal.'
const time = (value: string) => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)} ${value.slice(8, 10)}:${value.slice(10, 12)}`
const status = (own: SeriesAnswer | undefined) => !own ? 'Inte behandlad' : own.disposition === 'accepted' ? own.persistence_status === 'persisted' ? 'Mottagen och sparad' : 'Godkänd, sparas'
  : own.disposition === 'internal_review' ? 'Väntar på handläggare' : 'Avvisad'

/** What a received UTILTS says, one row for each transaction that names a product. Nothing is left out without a text. */
export function describeReceivedSeries(message: { message_code: string | null; raw_payload: string | null }, answers: readonly SeriesAnswer[],
  states: ReadonlyMap<string, AreaSeriesState> = new Map()): SeriesView[] {
  const code = message.message_code ?? '', { headers, transactions, una } = observeUtiltsFieldScopes(message.raw_payload ?? '')
  const findings = ['S05', 'E31', 'S03', 'S04'].includes(code) ? explainAreaSeries(message.raw_payload ?? '', code as 'S05', states) : []
  return transactions.flatMap((scope, index) => {
    const parsed = parseUtiltsTimeSeriesProduct(scope, una), tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    // A series for a metering point needs no product code.
    if (!tuple && !['S01', 'S03', 'S04', 'S05', 'S08', 'E31'].includes(code)) return []
    const transactionId = resolveUtiltsTransactionId(scope.referenceNumber, index), own = answers.find(item => item.source_transaction_id === transactionId)
    const product = tuple ? listedProduct(code, tuple.join('+'))?.productCode ?? null : null, held = own?.disposition === 'internal_review'
    const read = (tag: string, element: number, qualifier?: string) => scope.segments.filter(segment => segment.tag === tag)
      .map(segment => qualifier === undefined || segmentComposite(segment, 1, una)[0] === qualifier ? segmentComposite(segment, element, una) : null).filter(value => value !== null)
    const period = read('DTM', 1, '324')[0]?.[1] ?? '', areas = ['239', '232', '233'].flatMap(type => read('LOC', 2, type).map(value => value[0]))
    const app = segmentComposite(headers[0]?.segments.find(segment => segment.tag === 'UNB'), 7, una)[0] ?? ''
    const why = held ? findings.find(item => item.transactionId === transactionId)?.reason ?? own.issue_codes?.find(isReceivedProductReason) : undefined
    return [{
      transactionId, code: product, name: product ? UTILTS_PRODUCT_NAMES[product] : tuple ? `Okänd serie ${tuple.join('+')}` : 'Produktkod saknas',
      status: code === 'S08' ? 'Väntar på handläggare' : status(own), reason: code === 'S08' ? receivedProductText.S08_RETIRED : why ? receivedProductText[why] : null,
      note: code === 'E31' && ((tuple && tuple[3] !== 'Z58') || app.toUpperCase().endsWith('-T')) ? NOT_FOR_SUPPLIERS : null,
      area: areas.join(' → ') || null, period: /^\d{24}$/.test(period) ? `${time(period)} – ${time(period.slice(12))}` : null, unit: read('MEA', 3)[0]?.[0] || null,
      values: scope.observations.flatMap(item => {
        const currency = item.segments.map((segment, at) => segment.tag === 'PRI' && item.segments[at + 1]?.tag === 'CUX' ? segmentComposite(item.segments[at + 1], 1, una)[1] : null)
        return item.segments.flatMap((segment, at) => ['QTY', 'PRI', 'MOA'].includes(segment.tag) ? [[segmentComposite(segment, 1, una)[1], currency[at]].filter(Boolean).join(' ')] : [])
      }),
      canApprove: held && states.get(transactionId) === 'not_listed', held,
    }]
  })
}
