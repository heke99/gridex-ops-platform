import { segmentComposite, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import type { AreaSeriesState } from '@/lib/ediel/utilts/areaSeries'
import { parseUtiltsTimeSeriesProduct } from '@/lib/ediel/utilts/fieldMatrixConditions'
import { observeUtiltsFieldScopes } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { listedProduct, listedS05Product } from '@/lib/ediel/utilts/receivedProductReview'
import { resolveUtiltsTransactionId } from '@/lib/ediel/utilts/transactionIdentity'

// A model of settlement_area_identity_v1 for tests without a database. The SQL test runs
// both on the same messages, so the model cannot drift from the database.
type AreaCode = 'S05' | 'E31' | 'S03'

const RESOLUTION: Record<string, { value: string[]; reason: string; method: string; minutes: number | null }> = {
  Z58: { value: ['354', '1', '802'], reason: 'E43', method: 'E01', minutes: null },
  Z54: { value: ['354', '15', '806'], reason: 'E44', method: 'E02', minutes: 15 },
  Z55: { value: ['354', '60', '806'], reason: 'E44', method: 'E02', minutes: 60 },
}
const UNITS: Record<string, string[] | undefined> = {
  '8716867000030': ['KWH', 'MWH', 'GWH'], '8716867000016': ['KWT', 'MAW'], '7331507000051': ['HTZ'],
}
const AFTER_SEQUENCE = new Set(['LOC', 'PIA', 'LIN', 'NAD'])

/** Local time in the message as a timestamp. The offset cancels out in every comparison here. */
function instant(value: string | undefined): number | null {
  if (!value || !/^\d{12}$/.test(value) || value.startsWith('0000')) return null
  const time = Date.parse(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 12) === value ? time : null
}

/** The transactions whose area identity the database can store, with what the registers must confirm. */
export function storableAreaTransactions(raw: string, code: AreaCode): ReadonlyMap<string, { sender: string; areas: string[]; unlisted: string | null }> {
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
  const found = new Map<string, { sender: string; areas: string[]; unlisted: string | null }>()
  transactions.forEach((scope, index) => {
    const envelope = headers.find(item => item.messageIndex === scope.messageIndex)?.segments ?? []
    const header = scope.segments, values = scope.observations.map(item => item.segments), all = [...header, ...values.flat()]
    const legal = own(one(envelope, 'NAD', 'MR') ?? envelope[0], 2)[0]?.trim(), receivers = [own(one(envelope, 'UNB') ?? envelope[0], 3)[0]?.trim(), legal]
    const sender = own(one(envelope, 'NAD', 'MS') ?? envelope[0], 2)[0]?.trim()
    const app = segmentComposite(one(envelope, 'UNB') ?? undefined, 7, una)[0]?.trim().toUpperCase() ?? ''
    if (scope.messageCode !== code || transactions.filter(item => item.referenceNumber === scope.referenceNumber).length !== 1
      || !exact(header, 'IDE', 1, ['24']) || !one(envelope, 'NAD', 'MR') || !legal || !sender
      || !exact(envelope, 'MKS', 1, ['23'])
      || !exact(envelope, 'DTM', 1, ['735', '+0100', '406'], '735')
      || values.flat().some(segment => AFTER_SEQUENCE.has(segment.tag)) || of(all, 'DTM', '597').length) return
    const parsed = parseUtiltsTimeSeriesProduct(scope, una)
    const tuple = parsed.kind === 'qualified' || parsed.kind === 'unqualified' ? parsed.tuple : null
    if (!tuple || !exact(header, 'PIA', 1, ['1'])) return
    const series = tuple.join('+'), row = listedProduct(code, series), s05 = code === 'S05' ? listedS05Product(series) : null
    if (code !== 'S05' && !row || app !== `23-DDQ-${code}-S` && !(code === 'E31' && app === '23-DDQ-E31-T')
      && !(s05?.process && app === `23-DDQ-S05-${s05.process}`)) return
    const phase = code === 'S03' ? 'E04' : code === 'S05' || row?.productCode === 'L920Q' ? 'E03' : 'E02'
    if (!exact(envelope, 'MKS', 2, [phase, '', '260'])) return
    const fields = row?.identityFields ?? [], exchange = fields.includes('260b')
    const areas = of(header, 'LOC').sort((a, b) => own(a, 1)[0].localeCompare(own(b, 1)[0]))
    if (!same(areas.map(segment => own(segment, 1).join()), exchange ? ['232', '233'] : ['239'])
      || areas.some(segment => !/^[A-Z0-9]{1,3}$/.test(own(segment, 2)[0] ?? '') || !same(own(segment, 2).slice(1), ['SVK', '260']))) return
    const codes = areas.map(segment => own(segment, 2)[0])
    if (codes[0] === codes[1]) return
    const fieldsOfValue = UTILTS_TIME_SERIES_PRODUCTS.filter(item => row && item.productCode === row.productCode).map(item => item.valueField)
    // Shares can carry their own number of points after the value. Nothing else is described there.
    const counted = (segment: EdifactTokenizedSegment | undefined) => fieldsOfValue.includes('507b') && segment?.tag === 'CCI' && same(own(segment, 3), ['Z01', 'SVK', '260'])
    if (values.some(segments => segments.some((segment, at) => segment.tag === 'CCI' ? !counted(segment) || segments[at + 1]?.tag !== 'CAV'
      : segment.tag === 'CAV' && !counted(segments[at - 1])))) return
    const line = s05 ? s05.line : row ? '8716867000030' : own(one(header, 'LIN') ?? header[0], 3)[0]
    if (!UNITS[line] || !exact(header, 'LIN', 3, [line, '', '', '9'])) return
    const detail = RESOLUTION[tuple[3]]
    if (!detail || !exact(header, 'DTM', 1, detail.value, '354') || !exact(header, 'STS', 1, ['7'])
      || !exact(header, 'STS', 3, code === 'S03' ? ['Z01', 'SVK', '260'] : [detail.reason, '', '260']) || of(all, 'MEA').length !== 1
      || !exact(header, 'MEA', 1, ['AAZ']) || !UNITS[line]!.some(unit => exact(header, 'MEA', 3, [unit]))) return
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
    const energy = code === 'S03' ? '135' : '136'
    const valued = values.filter(segments => {
      const sent = segments.filter(segment => ['QTY', 'PRI', 'MOA'].includes(segment.tag)), prices = of(segments, 'PRI').length
      if (!row) return sent.length > 0 && of(segments, 'QTY').every(segment => own(segment, 1)[0] === '136')
      if (fieldsOfValue[0] === '523') return prices > 0 && prices === sent.length && prices <= fieldsOfValue.length
      return of(segments, 'QTY', energy).length === 1 && of(segments, 'QTY').length + of(segments, 'MOA').length === sent.length
        && sent.length <= (fieldsOfValue.includes('522') ? 2 : 1)
    })
    if (values.length !== steps || valued.length !== steps) return
    const parties = of(header, 'NAD').map(segment => [own(segment, 1)[0], own(segment, 2)] as const)
    if (new Set(parties.map(([role]) => role)).size !== parties.length
      || parties.some(([role, id]) => !role || !/^[A-Z0-9]{1,17}$/.test(id[0] ?? '') || !same(id.slice(1), ['SVK', '260']))) return
    const needed = fields.flatMap(field => ({ '262': ['DDK'], '510': ['DDQ'], '524': ['BY'], '525': ['SE'] })[field] ?? [])
    if (needed.some(role => !parties.some(([name]) => name === role))) return
    if (code !== 'S05' && (parties.length !== needed.length || needed.includes('DDQ') && !receivers.includes(parties.find(([role]) => role === 'DDQ')![1][0]))) return
    found.set(resolveUtiltsTransactionId(scope.referenceNumber, index), { sender, areas: codes, unlisted: row ? null : series })
  })
  return found
}

/** The answer of gridex_read_utilts_area_series_v1 for registers given by the test. */
export function areaSeriesStates(raw: string, code: AreaCode, known: {
  balance?: string[]; owners?: Record<string, string[]>; allowed?: string[]; saved?: string[]; linked?: boolean
  /** The registers name the legal sender. */ sender?: 'known'
}): Record<string, AreaSeriesState> {
  const storable = storableAreaTransactions(raw, code)
  return Object.fromEntries(observeUtiltsFieldScopes(raw).transactions.flatMap((scope, index) => {
    const id = resolveUtiltsTransactionId(scope.referenceNumber, index), own = known.linked ? undefined : storable.get(id)
    const named = known.sender === 'known' && own ? [own.sender] : null
    const owners = named ?? (own?.areas ?? []).flatMap(area => known.owners?.[area] ?? [])
    const state = (): AreaSeriesState => {
      if (known.saved?.includes(id)) return 'saved'
      if (!own) return 'unstorable'
      if (code !== 'S05' && !owners.length) return 'area_unknown'
      if (!(code === 'S05' ? named ?? known.balance ?? [] : owners).includes(own.sender)) return 'sender_unknown'
      return own.unlisted && !known.allowed?.includes(own.unlisted) ? 'not_listed' : 'ready'
    }
    return [[id, state()]]
  }))
}
