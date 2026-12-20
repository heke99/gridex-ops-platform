import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { expect, it } from 'vitest'
import { s05ReceiptReview, utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

// U 25.A-5 pp55–58, 61, 85, 92–95, 97, 121, 127. TSP20260928 rows 2 and 58,
// columns 4–8, 17, 25, 31, 35–36 and 44. Source tuples independent of runtime.
const price = 'PIA+1+Z58:PC:SVK:260+Z51:PT:SVK:260+Z88:OT:SVK:260+Z55:LOD:SVK:260+Z01:BAP:SVK:260'
const energy = 'PIA+1+Z04:PC:SVK:260+Z51:PT:SVK:260+Z02:OT:SVK:260+Z54:LOD:SVK:260+Z05:BAP:SVK:260'
const quote = "PRI+CAL:1.123456'CUX+2:SEK"
const area = 'LOC+239+TES:SVK:260'
const unit = 'MEA+AAZ++KWH'
const method = "CCI+++E02::260'CAV+E02::260"
const referenceDate = '2026-10-21'
function group(ref: string, pia: string, party = '', value = pia === price ? quote : 'QTY+136:-2') {
  return [
    'IDE+24+' + ref,
    area,
    party,
    'LIN+++8716867000030:::9',
    pia,
    pia === price ? 'DTM+324:202607010000202607010100:719' : 'DTM+324:202607010000202607010015:719',
    'DTM+368:202607010130:203',
    pia === price ? 'DTM+354:60:806' : 'DTM+354:15:806',
    'STS+7++E44::260',
    unit,
    method,
    'SEQ++1',
    value,
  ]
    .filter(Boolean)
    .join("'")
}
function wire(...tx: string[]) {
  const original = energyHandoffMessage(referenceDate).raw_payload!
  return recountEdifactUnt(
    (original.slice(0, original.indexOf('IDE+24')) + tx.join("'") + "'" + original.slice(original.indexOf('UNT+')))
      .replace('23-DDQ-E66-T', '23-DDQ-S05-S')
      .replace('BGM+E66::260', 'BGM+S05:SVK:260')
      .replace('MKS+23+E02::260', 'MKS+23+E03::260'),
  )
}
function review(rawPayload: string, at = '2026-10-21T11:00:00Z') {
  const result = utiltsRegisterKontroll({ at, rawPayload, messageCode: 'S05' })
  expect(result.aktivaTransaktion.filter((r) => ['524', '525', '526'].includes(r.aperakFieldCode ?? ''))).toEqual([])
  return result.s05Fields
}
const buyer = 'NAD+BY+33333:SVK:260',
  seller = 'NAD+SE+44444:SVK:260',
  operator = 'NAD+EZ+55555:SVK:260'
it.each([
  ['5031', price],
  ['M346Q', energy],
])('D34 FK-U-F-057-1-04/S05 checks the whole SG5 MEA for %s without changing active findings', (product, pia) => {
  const valid = group('GOOD', pia)
  const reviewUnits = (rawPayload: string) => {
    const result = utiltsRegisterKontroll({ at: '2026-10-21T11:00:00Z', rawPayload, messageCode: 'S05' })
    expect(result.aktivaTransaktion.filter((i) => i.aperakFieldCode === '264')).toEqual([])
    return result.s05Fields?.map((row) => [row.product, row.fields['264']])
  }
  for (const invalid of [
    'MEA+AAZ:BAD++KWH',
    'MEA+AAZ+NOTUSED+KWH',
    'MEA+AAZ++KWH:EXTRA',
    'MEA+AAZ++KWH+EXTRA',
    'MEA+AAZ++KWH ',
    'MEA+AAZ++KW?:H',
    'MEA+AAZ++KWHX',
  ]) {
    const bad = group('BAD', pia).replace(unit, invalid)
    expect(reviewUnits(wire(valid, bad)), invalid).toEqual([
      [product, 'present'],
      [product, 'invalid'],
    ])
    expect(reviewUnits(wire(bad, valid)), invalid).toEqual([
      [product, 'invalid'],
      [product, 'present'],
    ])
  }
  const custom =
    'UNA*;,! ~' +
    wire(valid, group('BAD', pia))
      .slice(9)
      .replaceAll('?+', '@')
      .replaceAll("'", '~')
      .replaceAll('+', ';')
      .replaceAll(':', '*')
      .replaceAll('@', '+')
  for (const malformed of ['MEA;AAZ**BAD;;KWH', 'MEA;AAZ;N;KWH', 'MEA;AAZ;;KWH*X', 'MEA;AAZ;;KW!*H']) {
    expect(reviewUnits(custom.replace('MEA;AAZ;;KWH', malformed))).toEqual([
      [product, 'invalid'],
      [product, 'present'],
    ])
  }
})
it('S05 product diagnostics require an eligible edition and an unambiguous transaction', () => {
  const valid = wire(group('GOOD', price))
  expect(review(valid, '2026-09-27T11:00:00Z')).toBeUndefined()
  expect(review(valid.replace('E5SE5A', 'E5SE4A'))).toBeUndefined()
  expect(review(valid.replace('BGM+S05', 'BGM+S01'))).toBeUndefined()
  expect(review(valid.replace('IDE+24+GOOD', 'IDE+24+'))![0].product).toBeNull()
  expect(review(wire(group('BAD', price + "'" + price)))![0].product).toBeNull()
})
it('preserves released components and physical ownership of the S05 evidence', () => {
  const raw = wire(group('GOOD', price, buyer + "'" + seller), group('OTHER', energy, operator))
  expect(review(raw.replace('UTILTS:D', 'UTILTS?:D'))).toBeUndefined()
  expect(review(raw.replace(buyer, buyer + ' '))![0].fields['524']).toBe('invalid')
  expect(review(raw.replace(buyer, buyer.replace('BY', 'BY ')))![0].fields['524']).toBe('invalid')
  expect(review(raw.replace(operator, operator + "'NAD+DDQ+21111:SVK:260"))![1].fields['526']).toBe('conflict')
  expect(review(raw.replace(operator, operator + "'" + buyer + "'" + seller))![1].fields['526']).toBe('invalid')
  const custom =
    'UNA*;,! ~' +
    [
      'UNH+1+UTILTS:D:02B:UN:E5SE5A',
      'BGM+S05:SVK:260+DOC+9+AB',
      group('GOOD', price, buyer + "'" + seller),
      group('OTHER', energy, operator),
      'UNT+1+1',
      '',
    ]
      .join("'")
      .replaceAll("'", '~')
      .replaceAll('+', ';')
      .replaceAll(':', '*')
  expect(review(recountEdifactUnt(custom))).toEqual(review(raw))
})
it('uses Stockholm time and requires an explicit edition when two guides are accepted', () => {
  const rawPayload = wire(group('GOOD', price))
  const fields = (at: string, selectedGuideRevision?: string) =>
    utiltsRegisterKontroll({ at, rawPayload, messageCode: 'S05', selectedGuideRevision }).s05Fields
  const october = fields('2026-10-15T00:00:00+02:00')
  expect(october?.[0].product).toBe('5031')
  expect(fields('2026-09-30T21:59:59Z', '25-A-5')).toBeUndefined()
  for (const at of ['2026-09-30T22:30:00Z', '2026-10-01T00:30:00+02:00', '2026-10-14T21:59:59Z']) {
    expect(fields(at, '25-A-5')).toEqual(october)
    expect(fields(at, '25-A-3')).toBeUndefined()
    expect(fields(at)).toBeUndefined()
  }
  expect(fields('2026-10-14T22:00:00Z')).toEqual(october)
  expect(fields('2026-10-15T00:00:00+02:00', '25-A-3')).toBeUndefined()
})

it('does not join an S05 across interchange boundaries or unrelated trailers', () => {
  const raw = wire(group('GOOD', price))
  expect(review(raw.replace('IDE+24', "UNZ+1+WRONG'IDE+24"))).toBeUndefined()
  expect(review(raw.replace(/UNT\+\d+\+[^']+/, 'UNT+1+WRONG'))).toBeUndefined()
  expect(review(raw + raw.slice(raw.indexOf('UNB+')))).toBeUndefined()
})

it('keeps party diagnostics isolated per transaction without creating an active rejection', () => {
  const rows = review(wire(group('FIRST', price, buyer), group('SECOND', energy, seller),
    group('THIRD', price, buyer + "'" + seller), group('FOURTH', energy, operator)))
  expect(rows?.map(row => [row.fields['524'], row.fields['525'], row.fields['526']])).toEqual([
    ['unpaired', 'unpaired', 'notRequired'], ['unpaired', 'unpaired', 'notRequired'],
    ['review', 'review', 'notRequired'], ['notRequired', 'notRequired', 'review'],
  ])
})

it.each([
  ['5031', price],
  ['M346Q', energy],
])('does not borrow the next S05 transaction’s observation value to qualify field 264 for %s', (product, pia) => {
  const rows = review(wire(group('FIRST', pia, '', ''), group('SECOND', pia)))
  expect(rows?.map(row => [row.transactionIndex, row.product, row.fields['264']])).toEqual([
    [0, product, 'unknown'],
    [1, product, 'present'],
  ])
})

it('isolates SG7 settlement method 254 when only the second S05 transaction supplies CCI and CAV', () => {
  const first = group('FIRST', energy).replace(method + "'", '')
  const rawPayload = wire(first, group('SECOND', energy))
  const { transactions, una } = observeUtiltsFieldScopes(rawPayload)
  const rule = getUtiltsFieldRules('S05').find(r => r.semanticKey === 'settlement_method')
  if (!rule) throw new Error('Missing S05 settlement method rule')
  expect(rule).toMatchObject({ fieldNo: '254', scope: 'transaction' })
  expect(transactions.map(tx => [tx.referenceNumber, readUtiltsFieldOccurrences(rule, tx, una).map(v => v.value)])).toEqual([
    ['FIRST', []],
    ['SECOND', ['E02']],
  ])
  // UTILTS-MOTT-254-SAKNAS applies to S03 and E31 only.
  const result = utiltsRegisterKontroll({ rawPayload, at: '2026-10-21T11:00:00Z', messageCode: 'S05' })
  expect(result.loggade.filter(row => row.falt === '254')).toEqual([])
  expect(result.aktivaTransaktion.filter(issue => issue.aperakFieldCode === '254')).toEqual([])
})

it.each([
  ['23-DDQ-S05-S', ['5031', 'M346Q']],
  ['23-DDQ-S05-A05', [null, 'M346Q']],
  ['23-DDQ-S05-A06', ['5031', null]],
])('S05 receipt binds product and field 264 to its own IDE and original %s', (applicationReference, products) => {
  const rawPayload = wire(group('ONE', price), group('TWO', energy)).replace('23-DDQ-S05-S', applicationReference)
  const input = { rawPayload, applicationReference, selectedGuideRevision: '25-A-5', at: '2026-10-21T11:00:00Z' }
  expect(s05ReceiptReview(input)).toEqual(products.map((product, transactionIndex) => ({
    transactionIndex, product, fields: { '264': product ? 'present' : 'unknown' },
  })))
  expect(s05ReceiptReview({ ...input, selectedGuideRevision: '25-A-3' })).toBeUndefined()
  expect(s05ReceiptReview({ ...input, applicationReference: '23-DDQ-S05-A01' })).toBeUndefined()
  expect(s05ReceiptReview({ ...input, rawPayload: rawPayload + rawPayload })).toBeUndefined()
  expect(s05ReceiptReview({ ...input, rawPayload: rawPayload.replace(applicationReference, applicationReference + ':extra') })).toBeUndefined()
})

it.each([price, energy])('D34 validates field 264 against the selected unit list without changing ACKs for %s', pia => {
  const at = '2026-10-21T11:00:00Z'
  const first = group('FIRST', pia)
  for (const [code, status] of [['XYZ', 'invalid'], ['CEL', 'unknown'], ['SEC', 'unknown'], ['MWH', 'present']]) {
    const rawPayload = wire(first, group('SECOND', pia).replace(unit, 'MEA+AAZ++' + code))
    const result = utiltsRegisterKontroll({ rawPayload, at, messageCode: 'S05' })
    expect(result.s05Fields?.map(r => r.fields['264']), code).toEqual(['present', status])
    expect(result.aktivaTransaktion.filter(r => r.aperakFieldCode === '264')).toEqual([])
    expect(s05ReceiptReview({ rawPayload, at, applicationReference: '23-DDQ-S05-S', selectedGuideRevision: '25-A-5' })
      ?.map(r => r.fields['264']), code).toEqual(['present', status])
  }
})

it('requires a single matching SG5 LIN before qualifying the S05 product and field 264', () => {
  const line = 'LIN+++8716867000030:::9'
  const first = group('FIRST', price)
  for (const bad of [first.replace(line, 'LIN+++8716867000047:::9'), first.replace(line, line + '0'),
    first.replace(line, line + ':EXTRA'), first.replace(line, line + '+EXTRA'), first.replace('PIA+1+', 'PIA+1:EXTRA+'),
    first.replace(line + "'", ''), first.replace(line, line + "'" + line), first + "'" + line,
    first.replace(line + "'" + price, price + "'" + line), first + "'" + price]) {
    expect(review(wire(bad, group('SECOND', energy)))?.map(r => [r.product, r.fields['264']]))
      .toEqual([[null, 'unknown'], ['M346Q', 'present']])
  }
})

it('D34 requires an own field 264 for S05 price 5031 even alongside MOA, never for MOA alone', () => {
  const applicationReference = '23-DDQ-S05-S'
  const canonicalPolicy = resolveCanonicalEdielPolicy({
    family: 'UTILTS', messageCode: 'S05', direction: 'inbound', referenceDate,
    associationAssignedCode: 'E5SE5A', applicationReference, selectedGuideRevision: '25-A-5', mode: 'parse',
  })
  const check = (value: string, pia = price, withUnit = false, reference = 'OWN') => {
    const tx = group(reference, pia, '', value)
    const raw = wire(group('OTHER', price), withUnit ? tx : tx.replace(unit + "'", ''))
    const message = { ...energyHandoffMessage(referenceDate), message_code: 'S05', application_reference: applicationReference, raw_payload: raw }
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy, guideOnly: true })
    return runtime.validation.issues.filter(issue => issue.aperakFieldCode === '264')
  }
  for (const value of [quote, "MOA+9:10'" + quote]) {
    expect(check(value)).toMatchObject([{ code: 'UTILTS_TRANSACTION_UNIT_SCOPE_MISSING', aperakErcCode: '41', referenceNumber: 'OWN' }])
    expect(check(value, price, true)).toEqual([])
  }
  for (const reference of [' OWN', 'A'.repeat(35)]) {
    expect(check(quote, price, false, reference)).toMatchObject([{
      aperakErcCode: '41', referenceQualifier: 'ACW', referenceNumber: reference, lineItemReference: reference,
    }])
  }
  for (const reference of ['A'.repeat(36), 'OTHER', 'OWN:EXTRA', 'OWN ']) {
    expect(check(quote, price, false, reference)).toEqual([])
  }
  expect(check('MOA+9:10')).toEqual([])
  expect(check(quote, energy)).toEqual([])
  const issues = check('QTY+136:2', energy)
  expect(issues).toMatchObject([{ code: 'UTILTS_PROFILE_UNIT_MISSING', aperakErcCode: '41', referenceNumber: 'OWN' }])
})
