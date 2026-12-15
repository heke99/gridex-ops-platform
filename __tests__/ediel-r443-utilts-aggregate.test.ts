// ediel-rule: UTILTS-MOTT-E98-AGGREGAT
// U25 pp36,132 and TSP20260928 column 38, energy rows only.
import { expect, it } from 'vitest'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { periodAt } from '@/lib/ediel/rules/registry'
const at = '2026-09-30T22:00:00Z'
const id = 'UTILTS-MOTT-E98-AGGREGAT'
const signRows = {
  E31: {
    positive: [33, 34, 35, 36, 37, 38, 41, 42, 43, 44],
    negative: [39, 40, 45, 46, 52, 55, 56, 57, 60, 61, 119, 122],
  },
  S03: { positive: [], negative: [48, 51, 59, 115, 118] },
  S05: { positive: [], negative: [58] },
}
function pia(row: number) {
  const item = UTILTS_TIME_SERIES_PRODUCTS.find((p) => p.row === row)!
  const kinds = ['PC', 'PT', 'OT', 'LOD', 'BAP']
  return 'PIA+1+' + item.tuple.map((v, i) => [v, kinds[i], 'SVK', '260'].join(':')).join('+')
}
function check(code: string, body: string[], time = at, custom = false) {
  const segments = [
    'UNH+1+UTILTS:D:02B:UN:E5SE5A',
    'BGM+' + code + '::260+DOC+9+AB',
    ...body,
    'UNT+' + (body.length + 3) + '+1',
  ]
  const rawPayload = custom
    ? 'UNA*;,! ~' + segments.map((s) => s.replaceAll('+', ';').replaceAll(':', '*')).join('~') + '~'
    : segments.join("'") + "'"
  const reg = utiltsRegisterKontroll({ at: time, messageCode: code, rawPayload })
  expect(reg.aktivaTransaktion.some((i) => i.code.includes(id))).toBe(false)
  return reg.loggade.filter((m) => m.ruleId === id)
}
function group(row: number, ref: string, qty: string, qualifier = '136') {
  return ['IDE+24+' + ref, pia(row), 'SEQ++1', 'QTY+' + qualifier + ':' + qty]
}
for (const [code, rows] of Object.entries(signRows)) {
  for (const [sign, numbers] of Object.entries(rows)) {
    for (const row of numbers) {
      const field = code === 'S03' ? '515' : '516'
      const qualifier = code === 'S03' ? '135' : '136'
      const good = sign === 'positive' ? '3' : '-3',
        bad = sign === 'positive' ? '-3' : '3'
      it(code + ' energy sign according to row ' + row, ({ task }) => {
        const actual = check(code, [...group(row, 'VALID', good, qualifier), ...group(row, 'INVALID', bad, qualifier)])
        expect(actual).toEqual([
          expect.objectContaining({
            falt: field,
            transaktion: 'INVALID',
            varde: bad === '3' ? 'POSITIV' : 'NEGATIV',
            vidFel: '531 E98',
          }),
        ])
        Object.assign(task.meta, { code, row, field, good, bad, actual })
      })
    }
  }
}
it('binds sign to each IDE and tests subsequent observations with the declared UNA', () => {
  const actual = check(
    'E31',
    [...group(52, 'A', '-1204'), ...group(33, 'B', '1,5'), 'SEQ++2', 'QTY+136:-0,001', ...group(52, 'C', '-1,5')],
    at,
    true,
  )
  expect(actual).toEqual([expect.objectContaining({ transaktion: 'B', varde: 'NEGATIV' })])
})
it('skips products without a fixed energy sign, price rows and unqualified S05 combinations', () => {
  for (const r of [7, 9]) expect(check('E31', group(r, 'EXCHANGE', '-1'))).toEqual([])
  for (const r of [2, 52, 60]) expect(check('S05', group(r, 'OTHER', '-1'))).toEqual([])
  expect(check('S05', group(60, 'OTHER', '1'))).toEqual([])
})
it('ignores malformed and ambiguous PIA, late PIA and QTY outside the applicable observation', () => {
  const q = 'QTY+136:-2'
  for (const tx of [
    [pia(33), pia(52), 'SEQ++1', q],
    [pia(33).replace(':PC:', ':OT:'), 'SEQ++1', q],
    ['SEQ++1', pia(33), q],
    [pia(33), q, 'SEQ++1', 'QTY+136:2'],
    [pia(33), 'SEQ++1', 'QTY+135:-1', 'QTY+42:-2'],
  ]) {
    expect(check('E31', ['IDE+24+TEST', ...tx])).toEqual([])
  }
})
it('makes no wrong-sign claim for NULL, malformed values or zero magnitude', () => {
  for (const v of ['NULL', '-0', '0', '0.000', '-0.00', '-1.0.2', '-XXX', '']) {
    for (const row of [33, 52]) expect(check('E31', group(row, 'ZERO', v))).toEqual([])
  }
})
it('preserves the prior period up to Stockholm midnight and stays log only', () => {
  const previous = '2026-09-30T21:59:59.999Z'
  expect(check('E31', group(60, 'A', '-3'), previous)).toHaveLength(1)
  expect(check('E31', group(60, 'A', '-3'))).toEqual([])
  expect(periodAt(id, at).lage).toBe('logg')
  expect(periodAt(id, at).giltigFran).toBe('2026-10-01')
})
