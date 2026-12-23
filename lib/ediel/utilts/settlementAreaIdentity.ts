import { segmentComposite, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes } from './fieldMatrixOccurrences'
import { listedS05Product } from './receivedProductReview'
import { resolveUtiltsTransactionId } from './transactionIdentity'

// SV.05, SV.06 and R5.16. S05 and E31 are series for a grid area, without a metering
// point. The database stores only the exact identity in settlement_area_identity_v1
// and otherwise rolls back the whole message. This is the same rule, asked first, so
// that one odd series goes to a handler and the other series still get their answer.

const RESOLUTION: Record<string, { value: string[]; reason: string; method: string; minutes: number | null }> = {
  Z58: { value: ['354', '1', '802'], reason: 'E43', method: 'E01', minutes: null },
  Z54: { value: ['354', '15', '806'], reason: 'E44', method: 'E02', minutes: 15 },
  Z55: { value: ['354', '60', '806'], reason: 'E44', method: 'E02', minutes: 60 },
}
// The final monthly shares that are sent to a supplier.
const E31_SHARES: Record<string, { product: string; process: null; line: string } | undefined> = {
  'Z04+U85+Z06+Z58+Z04': { product: 'L917', process: null, line: '8716867000030' },
  'Z04+Z86+Z05+Z58+Z04': { product: 'L918', process: null, line: '8716867000030' },
}
const AFTER_SEQUENCE = new Set(['LOC', 'PIA', 'LIN', 'NAD'])

/** Local time in the message as a timestamp. The offset cancels out in every comparison here. */
function instant(value: string | undefined): number | null {
  if (!value || !/^\d{12}$/.test(value) || value.startsWith('0000')) return null
  const time = Date.parse(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 12) === value ? time : null
}

/** The transactions in a received S05 or E31 whose area identity the database can store. */
export function storableAreaTransactions(raw: string, code: 'S05' | 'E31'): ReadonlySet<string> {
  const { headers, transactions, una } = observeUtiltsFieldScopes(raw)
  const own = (segment: EdifactTokenizedSegment, element: number) => segmentComposite(segment, element, una)
  const same = (value: readonly string[], expected: readonly string[]) => JSON.stringify(value) === JSON.stringify(expected)
  const of = (segments: readonly EdifactTokenizedSegment[], tag: string, qualifier?: string) =>
    segments.filter(segment => segment.tag === tag && (qualifier === undefined || own(segment, 1)[0] === qualifier))
  const one = (segments: readonly EdifactTokenizedSegment[], tag: string, qualifier?: string) => {
    const found = of(segments, tag, qualifier)
    return found.length === 1 ? found[0] : null
  }
  const exact = (segments: readonly EdifactTokenizedSegment[], tag: string, element: number, expected: readonly string[], qualifier?: string) => {
    const segment = one(segments, tag, qualifier)
    return !!segment && same(own(segment, element), expected)
  }
  const found = new Set<string>()
  transactions.forEach((scope, index) => {
    const envelope = headers.find(item => item.messageIndex === scope.messageIndex)?.segments ?? []
    const header = scope.segments, values = scope.observations.map(item => item.segments), all = [...header, ...values.flat()]
    const legal = own(one(envelope, 'NAD', 'MR') ?? envelope[0], 2)[0]?.trim(), receivers = [own(one(envelope, 'UNB') ?? envelope[0], 3)[0]?.trim(), legal]
    const app = segmentComposite(one(envelope, 'UNB') ?? undefined, 7, una)[0]?.trim().toUpperCase() ?? ''
    if (scope.messageCode !== code || transactions.filter(item => item.referenceNumber === scope.referenceNumber).length !== 1
      || !exact(header, 'IDE', 1, ['24']) || !one(envelope, 'NAD', 'MR') || !legal
      || !exact(envelope, 'MKS', 1, ['23']) || !exact(envelope, 'MKS', 2, [code === 'S05' ? 'E03' : 'E02', '', '260'])
      || !exact(envelope, 'DTM', 1, ['735', '+0100', '406'], '735')
      || values.flat().some(segment => AFTER_SEQUENCE.has(segment.tag)) || of(all, 'DTM', '597').length) return
    const area = one(header, 'LOC')
    if (!area || !same(own(area, 1), ['239']) || !/^[A-Z0-9]{1,3}$/.test(own(area, 2)[0] ?? '')
      || !same(own(area, 2).slice(1), ['SVK', '260'])) return
    const parsed = parseUtiltsTimeSeriesProduct(scope, una)
    const tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    if (!tuple || !exact(header, 'PIA', 1, ['1'])) return
    const series = tuple.join('+'), listed = code === 'S05' ? listedS05Product(series) : E31_SHARES[series]
    if (code === 'E31' ? app !== '23-DDQ-E31-S' || !listed
      : app !== '23-DDQ-S05-S' && (!listed?.process || app !== `23-DDQ-S05-${listed.process}`)) return
    // L917 can carry its own number of points after the value. Nothing else is described there.
    const counted = (segment: EdifactTokenizedSegment | undefined) => listed?.product === 'L917' && segment?.tag === 'CCI' && same(own(segment, 3), ['Z01', 'SVK', '260'])
    if (values.some(segments => segments.some((segment, at) => segment.tag === 'CCI' ? !counted(segment) || segments[at + 1]?.tag !== 'CAV'
      : segment.tag === 'CAV' && !counted(segments[at - 1])))) return
    const line = code === 'E31' || !listed ? '8716867000030' : listed.line
    const agreement = code === 'S05' && listed?.product !== '5031' && listed?.product !== 'M346Q'
    if (!line || !exact(header, 'LIN', 3, [line, '', '', '9'])) return
    const detail = RESOLUTION[tuple[3]]
    if (!detail || !exact(header, 'DTM', 1, detail.value, '354') || !exact(header, 'STS', 1, ['7'])
      || !exact(header, 'STS', 3, [detail.reason, '', '260']) || of(all, 'MEA').length !== 1
      || !exact(header, 'MEA', 1, ['AAZ']) || !exact(header, 'MEA', 3, ['KWH'])) return
    const methods = header.flatMap((segment, at) => segment.tag === 'CCI' && same(own(segment, 3), ['E02', '', '260']) ? [header[at + 1]] : [])
    if (methods.length !== 1 || methods[0]?.tag !== 'CAV' || !same(own(methods[0], 1), [detail.method, '', '260'])) return
    const period = own(one(header, 'DTM', '324') ?? header[0], 1), latest = own(one(header, 'DTM', '368') ?? header[0], 1)
    if (period[2] !== '719' || !/^\d{24}$/.test(period[1] ?? '') || latest[2] !== '203') return
    const start = instant(period[1].slice(0, 12)), end = instant(period[1].slice(12))
    if (start === null || end === null || instant(latest[1]) === null || end <= start) return
    let steps = 1
    if (detail.minutes === null) {
      const next = new Date(start)
      next.setUTCMonth(next.getUTCMonth() + 1)
      if (period[1].slice(6, 12) !== '010000' || period[1].slice(18) !== '010000' || end !== next.getTime()) return
      if (values.flat().some(segment => segment.tag === 'STS')) return
    } else {
      const step = detail.minutes * 60_000
      if (start % step || (end - start) % step) return
      steps = (end - start) / step
    }
    const valued = values.filter(segments => agreement
      ? of(segments, 'PRI').length || of(segments, 'MOA').length || of(segments, 'QTY', '136').length
      : (listed?.product === '5031' ? of(segments, 'PRI') : of(segments, 'QTY', '136')).length === 1)
    if (values.length !== steps || valued.length !== steps) return
    const parties = of(header, 'NAD').map(segment => [own(segment, 1)[0], own(segment, 2)] as const)
    if (new Set(parties.map(([role]) => role)).size !== parties.length
      || parties.some(([role, id]) => !role || !/^[A-Z0-9]{1,17}$/.test(id[0] ?? '') || !same(id.slice(1), ['SVK', '260']))) return
    if (code === 'E31' && (parties.some(([role]) => role === 'DDK') !== (listed?.product === 'L917') || parties.some(([role]) => role !== 'DDK' && role !== 'DDQ')
      || !receivers.includes(parties.find(([role]) => role === 'DDQ')?.[1][0] ?? ''))) return
    found.add(resolveUtiltsTransactionId(scope.referenceNumber, index))
  })
  return found
}
