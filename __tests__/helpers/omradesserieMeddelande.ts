import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'

// Synthetic series for a grid area. No real parties, areas or values.
/** Five codes that are not in the product list. */
const UNKNOWN = ['Z04', 'X99', 'Z02', 'Z58', 'Z05'] as const
const LIN: Record<string, string> = { KWH: '8716867000030', MWH: '8716867000030', KWT: '8716867000016', MAW: '8716867000016', HTZ: '7331507000051' }
const POWER = new Set('S195 S196 S197 S427 S428 S429 S430 S437 S444 S445 S446 S447'.split(' '))
const unitOf = (product: string) => POWER.has(product) ? 'KWT' : product === 'S307' ? 'HTZ' : 'KWH'
type Series = { balance?: string; supplier?: string; quantity?: string; latest?: string; unit?: string; tuple?: readonly string[]; values?: number }

/** One transaction for any product in the list, built from its row, or for five free PIA codes. */
export function listedArea(code: string, id: string, product: string, options: Series = {}) {
  const listed = UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === (code === 'S05' ? 'S01' : code) && row.productCode === product)
  const tuple = options.tuple ?? listed[0].tuple, fields = listed[0]?.identityFields ?? [], price = listed[0]?.valueField === '523'
  const unit = options.unit ?? unitOf(product), month = tuple[3] === 'Z58'
  const [period, resolution] = month ? ['202610010000202611010000', '1:802'] : tuple[3] === 'Z55' ? ['202610010000202610010200', '60:806'] : ['202610010000202610010030', '15:806']
  const value = options.quantity ?? '2', count = options.values ?? (month ? 1 : 2), reason = code === 'S03' ? 'Z01' : month ? 'E43' : 'E44'
  const party = { '262': `DDK+${options.balance ?? '77777'}`, '510': `DDQ+${options.supplier ?? '21660'}`, '524': 'BY+33333', '525': 'SE+44444' } as Record<string, string | undefined>
  return ['IDE+24+' + id, ...(fields.includes('260b') ? ['LOC+232+TES:SVK:260', 'LOC+233+ABC:SVK:260'] : ['LOC+239+TES:SVK:260']),
    ...fields.flatMap(field => party[field] ? [`NAD+${party[field]}:SVK:260`] : []), `LIN+++${LIN[unit]}:::9`,
    'PIA+1+' + tuple.map((item, i) => `${item}:${['PC', 'PT', 'OT', 'LOD', 'BAP'][i]}:SVK:260`).join('+'),
    `DTM+324:${period}:719`, `DTM+354:${resolution}`, `DTM+368:${options.latest ?? (month ? '202611010000' : '202611010130')}:203`,
    `STS+7++${reason}:${code === 'S03' ? 'SVK' : ''}:260`, `MEA+AAZ++${unit}`, 'CCI+++E02::260', `CAV+${month ? 'E01' : 'E02'}::260`,
    ...(code === 'E31' || code === 'S03' ? ['CCI+++E12::260', 'CAV+E17::260'] : []),
    ...Array.from({ length: count }, (_, i) => i ? '3' : value).flatMap((amount, i) => ['SEQ++' + (i + 1),
      ...(price ? listed.flatMap((_row, at) => [`PRI+CAL:${amount}`, `CUX+2:${at ? 'EUR' : 'SEK'}`]) : [`QTY+${code === 'S03' ? '135' : '136'}:${amount}`])])]
}
export const s05Area = (id: string, product: string, quantity = '2', latest = '202611010130') =>
  listedArea('S05', id, product, { quantity, latest, ...(product === 'OKAND' ? { tuple: UNKNOWN } : {}) })
export const e31Area = (id: string, options: Series & { product?: string } = {}) =>
  listedArea('E31', id, options.product ?? 'L917', { ...options, quantity: options.quantity ?? '-12' })

export function areaMessage(code: string, reference: string, transactions: string[][],
  options: { app?: string; sender?: string; receiver?: string; phase?: string; environment?: 'test' | 'production' } = {}) {
  const sender = options.sender ?? '91100', receiver = options.receiver ?? '21660'
  return EdifactEnvelopeCodec.encode({
    sender, receiver, interchangeReference: reference, applicationReference: options.app ?? `23-${code === 'S04' || code === 'S01' ? 'DDK' : 'DDQ'}-${code}-S`,
    acknowledgementRequest: false, environment: options.environment ?? 'test', createdAt: new Date('2026-11-07T15:07:00Z'),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      `BGM+${code}:${code.startsWith('S') ? 'SVK' : ''}:260+DOC${reference}+9+AB`, 'DTM+137:202611071603:203', 'DTM+735:?+0100:406',
      `MKS+23+${options.phase ?? ({ E31: 'E02', S03: 'E04', S04: 'E04' } as Record<string, string>)[code] ?? 'E03'}::260`, `NAD+MS+${sender}:SVK:260`, `NAD+MR+${receiver}:SVK:260`, `NAD+${code === 'S04' || code === 'S01' ? 'DDK' : 'DDQ'}`, ...transactions.flat(),
    ] }],
  })
}
