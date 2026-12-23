import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'

// Synthetic S05 and E31 for a grid area. No real parties, areas or values.
const PIA = {
  '5031': ['Z58', 'Z51', 'Z88', 'Z55', 'Z01'], M346Q: ['Z04', 'Z51', 'Z02', 'Z54', 'Z05'], L359: ['Z04', 'U46', 'Z02', 'Z58', 'Z05'],
  L562Q: ['Z04', 'U90', 'Z04', 'Z54', 'Z05'], L917: ['Z04', 'U85', 'Z06', 'Z58', 'Z04'], L918: ['Z04', 'Z86', 'Z05', 'Z58', 'Z04'],
  U917: ['Z04', 'U85', 'Z04', 'Z58', 'Z04'],
  // Not in the product list at all.
  OKAND: ['Z04', 'X99', 'Z02', 'Z58', 'Z05'],
} as const
export type AreaProduct = keyof typeof PIA
const pia = (product: AreaProduct) => 'PIA+1+' + PIA[product].map((code, i) => `${code}:${['PC', 'PT', 'OT', 'LOD', 'BAP'][i]}:SVK:260`).join('+')

export function s05Area(id: string, product: AreaProduct, quantity = '2', latest = '202611010130') {
  const [period, resolution] = product === '5031' ? ['202610010000202610010200', '60:806'] : product.endsWith('Q')
    ? ['202610010000202610010030', '15:806'] : ['202610010000202611010000', '1:802']
  const month = resolution === '1:802', values = month ? [quantity] : [quantity, '3']
  return ['IDE+24+' + id, 'LOC+239+TES:SVK:260', 'LIN+++8716867000030:::9', pia(product), `DTM+324:${period}:719`, `DTM+368:${latest}:203`,
    `DTM+354:${resolution}`, `STS+7++${month ? 'E43' : 'E44'}::260`, 'MEA+AAZ++KWH', 'CCI+++E02::260', `CAV+${month ? 'E01' : 'E02'}::260`,
    ...values.flatMap((value, i) => ['SEQ++' + (i + 1), ...(product === '5031' ? [`PRI+CAL:${value}`, 'CUX+2:SEK'] : [`QTY+136:${value}`])])]
}
export function e31Area(id: string, options: { product?: AreaProduct; balance?: string; supplier?: string; quantity?: string; latest?: string } = {}) {
  return ['IDE+24+' + id, 'LOC+239+TES:SVK:260', ...(options.product === 'L918' ? [] : [`NAD+DDK+${options.balance ?? '77777'}:SVK:260`]), `NAD+DDQ+${options.supplier ?? '21660'}:SVK:260`,
    'LIN+++8716867000030:::9', pia(options.product ?? 'L917'), 'DTM+324:202610010000202611010000:719', 'DTM+354:1:802', `DTM+368:${options.latest ?? '202611010000'}:203`,
    'STS+7++E43::260', 'MEA+AAZ++KWH', 'CCI+++E02::260', 'CAV+E01::260', 'CCI+++E12::260', 'CAV+E17::260', 'SEQ++1', `QTY+136:${options.quantity ?? '-12'}`]
}
export function areaMessage(code: 'S05' | 'E31', reference: string, transactions: string[][],
  options: { app?: string; sender?: string; receiver?: string; environment?: 'test' | 'production' } = {}) {
  const sender = options.sender ?? '91100', receiver = options.receiver ?? '21660'
  return EdifactEnvelopeCodec.encode({
    sender, receiver, interchangeReference: reference, applicationReference: options.app ?? `23-DDQ-${code}-S`,
    acknowledgementRequest: false, environment: options.environment ?? 'test', createdAt: new Date('2026-11-07T15:07:00Z'),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      `BGM+${code}:${code === 'S05' ? 'SVK' : ''}:260+DOC${reference}+9+AB`, 'DTM+137:202611071603:203', 'DTM+735:?+0100:406',
      `MKS+23+${code === 'S05' ? 'E03' : 'E02'}::260`, `NAD+MS+${sender}:SVK:260`, `NAD+MR+${receiver}:SVK:260`, 'NAD+DDQ', ...transactions.flat(),
    ] }],
  })
}
