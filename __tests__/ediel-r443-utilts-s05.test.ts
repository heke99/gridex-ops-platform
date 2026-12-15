import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { expect, it } from 'vitest'
import { utiltsQuantityUnitGuideIssues } from '@/lib/ediel/utilts/quantityUnitScope'
import { utiltsDecimalGuideIssues } from '@/lib/ediel/utilts/quantityPrecision'
import { s05UnitProduct, utiltsRegelKoder, utiltsRegisterKontroll, utiltsReceiptFields } from '@/lib/ediel/utilts/registerKontroll'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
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
function logged(rawPayload: string, field: string, at = '2026-10-21T11:00:00Z') {
  const result = utiltsRegisterKontroll({ at, rawPayload, messageCode: 'S05' })
  expect(result.aktivaTransaktion.filter((i) => i.aperakFieldCode === field)).toEqual([])
  return result.loggade.filter((i) => i.falt === field)
}
for (const [key, field, role] of [
  ['06', '262', 'DDK'],
  ['07', '510', 'DDQ'],
]) {
  it('FK-U-F-055-1-' + key + '/S05', ({ task }) => {
    const results = []
    const party = 'NAD+' + role + '+21111:SVK:260'
    for (const [row, pia] of [
      [2, price],
      [58, energy],
    ] as const) {
      const good = group('OK', pia),
        bad = group('EXTRA', pia, party)
      const raw = wire(good, bad)
      const entries = logged(raw, field)
      expect(entries).toEqual([
        expect.objectContaining({ transaktion: 'EXTRA', ruleId: 'UTILTS-MOTT-PRODUKT-' + field }),
      ])
      expect(logged(raw, field, '2026-09-29T11:00:00Z')).toEqual([])
      expect(logged(wire(good, group('LATE', pia) + "'" + party), field)).toEqual([])
      for (const other of [
        pia.replace(':PC:', ':OT:'),
        pia.replace(':PT:', ':PC:'),
        pia.replace('Z51', 'Z00'),
        pia + "'" + pia,
        '',
      ])
        expect(logged(wire(group('OTHER', other, party)), field)).toEqual([])
      const custom =
        'UNA*;,! ~' +
        [
          'UNH;1;UTILTS*D*02B*UN*E5SE5A',
          'BGM;S05*SVK*260;DOC;9;AB',
          bad.replaceAll("'", '~').replaceAll('+', ';').replaceAll(':', '*'),
        ].join('~') +
        '~'
      expect(logged(custom, field)).toEqual(entries)
      results.push({ row, entries })
    }
    Object.assign(task.meta, { field, results })
  })
}
it('FK-U-F-057-1-06/S05', ({ task }) => {
  const evidence = []
  for (const pia of [price, energy]) {
    const good = group('GOOD', pia)
    const invalid = group('BAD', pia).replace('CAV+E02', 'CAV+E99')
    const result = logged(wire(good, invalid), '254')
    expect(result).toEqual([expect.objectContaining({ ruleId: 'UTILTS-MOTT-254-KOD', transaktion: 'BAD', erc: '42' })])
    expect(logged(wire(good.replace(method, '') + "'" + method.replace('CAV+E02', 'CAV+E99')), '254')).toEqual([])
    evidence.push(result)
  }
  Object.assign(task.meta, { field: '254', evidence })
})
it('FK-U-F-054-1-17/S05', ({ task }) => {
  const applicationReference = '23-DDQ-S05-S'
  const canonicalPolicy = resolveCanonicalEdielPolicy({
    family: 'UTILTS',
    messageCode: 'S05',
    direction: 'inbound',
    referenceDate,
    applicationReference,
    mode: 'parse',
  })
  const evidence = []
  for (const [wrong, erc] of [
    ['TOOLONG:SVK:260', '42'],
    ['TES::260', '41'],
  ]) {
    const msg = {
      ...energyHandoffMessage(referenceDate),
      message_code: 'S05',
      application_reference: applicationReference,
      raw_payload: wire(group('OK', price), group('BAD', energy).replace('TES:SVK:260', wrong)),
    }
    const result = runUtiltsRuntimeForMessage(msg, { canonicalPolicy, guideOnly: true })
    const issues = result.validation.issues
      .filter((i) => i.aperakFieldCode === '260a')
      .map((i) => [i.referenceNumber, i.aperakErcCode])
    expect(issues).toEqual([['BAD', erc]])
    evidence.push(issues)
  }
  Object.assign(task.meta, { field: '260a', evidence })
})
// Individual fields only. An amount is exercised as supplied data without
// assuming a permitted amount product or deciding an empty PRI or currency.
function check(first: string, second: string, includeUnit = true) {
  const tx = (id: string, v: string) =>
    group(id, v.startsWith('PRI') ? price : v.startsWith('QTY') ? energy : '', '', v)
  const left = tx('LEFT', first)
  const raw = wire(includeUnit ? left : left.replace(unit + "'", ''), tx('RIGHT', second))
  return [...utiltsDecimalGuideIssues(raw), ...utiltsQuantityUnitGuideIssues(raw)].map((i) => [
    i.referenceNumber,
    i.aperakFieldCode,
    i.aperakErcCode,
  ])
}
for (const [key, field, ok, bad, other] of [
  ['058-1-05', '522', 'MOA+9:10.12:SEK', 'MOA+8:10.12:SEK', 'MOA+9:10.123:SEK'],
  ['058-1-07', '523', quote, "PRI+AAA:1'CUX+2:SEK", "PRI+CAL:1.1234567'CUX+2:SEK"],
  ['061-1-06', '516', 'QTY+136:-2', 'QTY+136:BAD', 'QTY+136:1.2.3'],
])
  it('FK-U-F-' + key + '/S05', ({ task }) => {
    const first = check(bad, ok),
      second = check(ok, other)
    expect(check(ok, ok)).toEqual([])
    expect(first).toEqual([['LEFT', field, '42']])
    expect(second).toEqual([['RIGHT', field, '42']])
    Object.assign(task.meta, { field, first, second, ok })
  })
it('S05 price and amount currency fields preserve their physical transaction', () => {
  expect(check("PRI+CAL:1'CUX+1:SEK", 'MOA+9:12:SeK')).toEqual([
    ['LEFT', '269b', '42'],
    ['RIGHT', '269a', '42'],
  ])
  expect(check("PRI+CAL:1'CUX+2:XYZ", 'MOA+9:12:SEK')).toEqual([])
})
it('FK-U-F-061-1-07/S05', ({ task }) => {
  const ok = "QTY+136:NULL'STS+8+46"
  const missing = check('QTY+136:NULL', ok),
    duplicate = check(ok, ok + "'STS+8+46")
  expect(check(ok, ok)).toEqual([])
  expect(missing).toEqual([['LEFT', '520', '41']])
  expect(duplicate).toEqual([['RIGHT', '520', '42']])
  expect(check("QTY+136:NULL'SEQ++2'" + ok, ok)).toEqual([['LEFT', '520', '41']])
  Object.assign(task.meta, { field: '520', missing, duplicate })
})
it('FK-U-F-057-1-04/S05', ({ task }) => {
  const missing = check('QTY+136:0', 'QTY+136:-1', false)
  const wrong = check('QTY+136:0', "MEA+AAZ++MWH'QTY+136:-1")
  expect(missing).toEqual([['LEFT', '264', '41']])
  expect(wrong).toEqual([['RIGHT', '264', '42']])
  Object.assign(task.meta, { field: '264', missing, wrong })
})
// No matching party/count product in the two documented exceptions.
// Verify only physical extraction and keep these rows open for applicability.
for (const [key, field, role] of [
  ['03', '524', 'BY'],
  ['04', '525', 'SE'],
  ['05', '526', 'EZ'],
]) {
  it('FK-U-F-056-1-' + key + '/S05', ({ task }) => {
    const rule = getUtiltsFieldRules('S05').find((r) => r.fieldNo === field)!
    const nad = 'NAD+' + role + '+21111:SVK:260'
    const scope = observeUtiltsFieldScopes(
      wire(
        group('LATE', price) + "'" + nad,
        group('OWN', energy, nad),
        group('OTHER', energy, 'NAD+DDK+21112:SVK:260'),
      ),
    )
    const values = scope.transactions.map((tx) => readUtiltsFieldOccurrences(rule, tx, scope.una).map((o) => o.value))
    expect(values).toEqual([[], ['21111'], []])
    Object.assign(task.meta, { field, role, values })
  })
}
for (const [key, field] of [
  ['057-1-07', '507a'],
  ['061-1-08', '507b'],
]) {
  it('FK-U-F-' + key + '/S05', ({ task }) => {
    const rule = getUtiltsFieldRules('S05').find((r) => r.fieldNo === field)!
    const count = "CCI+++Z01:SVK:260'CAV+:::"
    const first = group('ONE', energy).replace('SEQ++1', count + "10'SEQ++1") + "'" + count + "11'SEQ++2'QTY+136:-3"
    const scope = observeUtiltsFieldScopes(wire(first, group('TWO', energy)))
    const values = scope.transactions.flatMap((tx) =>
      (field === '507a' ? [tx] : tx.observations).map((o) =>
        readUtiltsFieldOccurrences(rule, o, scope.una).map((x) => x.value),
      ),
    )
    expect(values).toEqual(field === '507a' ? [['10'], []] : [['11'], [], []])
    Object.assign(task.meta, { field, values })
  })
}

// U25 pp.56–57,79,85. D29–31, D34. Blank party cells in the two
// S05 exceptions do not establish an X prohibition or a new APERAK.
function review(rawPayload: string, at = '2026-10-21T11:00:00Z') {
  const result = utiltsRegisterKontroll({ at, rawPayload, messageCode: 'S05' })
  expect(result.aktivaTransaktion.filter((r) => ['524', '525', '526'].includes(r.aperakFieldCode ?? ''))).toEqual([])
  return result.s05Fields
}
const buyer = 'NAD+BY+33333:SVK:260',
  seller = 'NAD+SE+44444:SVK:260',
  operator = 'NAD+EZ+55555:SVK:260'
for (const [key, field, nad, other] of [
  ['03', '524', buyer, seller],
  ['04', '525', seller, buyer],
  ['05', '526', operator, 'NAD+DDK+11111:SVK:260'],
] as const) {
  it('D' + (Number(key) + 26) + ' FK-U-F-056-1-' + key + '/S05', ({ task }) => {
    const outcomes = []
    for (const [pia, product] of [
      [price, '5031'],
      [energy, 'M346Q'],
    ] as const) {
      const rows = review(wire(group('FIRST', pia), group('SECOND', pia, nad), group('THIRD', pia, other)))!
      expect(rows.map((r) => r.product)).toEqual([product, product, product])
      expect(rows.map((r) => r.fields[field])).toEqual([
        'notRequired',
        field === '526' ? 'review' : 'unpaired',
        field === '526' ? 'notRequired' : 'unpaired',
      ])
      const pair = review(wire(group('PAIR', pia, nad + "'" + other)))![0]
      expect(pair.fields[field]).toBe(field === '526' ? 'conflict' : 'review')
      for (const invalid of [
        nad + "'" + nad,
        nad.replace('SVK', 'XYZ'),
        nad.replace('260', '261'),
        nad.replace(/\d{5}/, '1234'),
        nad.replace(/\d{5}/, ''),
        nad.replace('260', '260:EXTRA'),
      ]) {
        expect(review(wire(group('BAD', pia, invalid)))![0].fields[field]).toBe('invalid')
      }
      expect(review(wire(group('LATE', pia) + "'" + nad))![0].fields[field]).toBe('notRequired')
      expect(review(wire(group('UNKNOWN', pia.replace('Z51', 'Z00'), nad)))![0].fields[field]).toBe('unknown')
      outcomes.push({ product, rows, pair })
    }
    Object.assign(task.meta, { field, outcomes })
  })
}
it('D34 FK-U-F-057-1-04/S05', ({ task }) => {
  const results = []
  for (const pia of [price, energy]) {
    const valid = group('OK', pia)
    const absent = group('NONE', pia).replace(unit + "'", '')
    const duplicate = group('TWICE', pia).replace(unit, unit + "'" + unit)
    const rows = review(wire(valid, absent, duplicate, absent + "'" + unit))!
    expect(rows.map((r) => r.fields['264'])).toEqual(['present', 'missing', 'invalid', 'missing'])
    expect(review(wire(group('AMOUNT', pia, '', 'MOA+9:12:SEK')))![0].fields['264']).toBe('unknown')
    expect(review(wire(valid.replace(unit, 'MEA+AAZ++')))![0].fields['264']).toBe('invalid')
    results.push(rows)
  }
  Object.assign(task.meta, { field: '264', results })
})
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

it('S05 receipt keeps F264 shape by physical IDE without party, price or reference', () => {
  const receive = (rawPayload: string, selectedGuideRevision = '25-A-5') => utiltsReceiptFields({
    rawPayload, selectedGuideRevision, at: '2026-10-10T09:00:00Z', messageCode: 'S05',
  })
  const a = group('REPEATED', price).replace(unit + "'", '')
  const b = group('REPEATED', energy).replace(unit, 'MEA+AAZ++ZZZ')
  const c = group('THIRD', price, '', 'MOA+203:10')
  const d = group('FOURTH', energy).replace(unit, unit + ':2')
  const raw = wire(a, b, c, d)
  expect(receive(raw)).toEqual({ s05Review: [
    { transactionIndex: 0, product: '5031', fields: { '264': 'missing' } },
    { transactionIndex: 1, product: 'M346Q', fields: { '264': 'present' } },
    { transactionIndex: 2, product: '5031', fields: { '264': 'unknown' } },
    { transactionIndex: 3, product: 'M346Q', fields: { '264': 'invalid' } },
  ] })
  expect(receive(wire(b, a))).toEqual({ s05Review: [
    { transactionIndex: 0, product: 'M346Q', fields: { '264': 'present' } },
    { transactionIndex: 1, product: '5031', fields: { '264': 'missing' } },
  ] })
  expect(receive(raw, '25-A-4')).toEqual({})
  for (const bad of [raw + raw, raw.replace('UNZ+', raw.slice(raw.indexOf('UNH+'), raw.indexOf('UNZ+')) + 'UNZ+'),
    raw.replace('BGM+S05', 'BGM+E31'), raw.replace('IDE+', "UNZ+1+X'IDE+")]) {
    expect(receive(bad)).toEqual({})
  }
})

// U 57, 85, 121. TSP20260928 column 44 permits the two S01 rows in S05.
// The price has an energy denominator even when no QTY is transmitted.
function s05Policy(date = referenceDate, selectedGuideRevision?: string) {
  return resolveCanonicalEdielPolicy({
    family: 'UTILTS', messageCode: 'S05', direction: 'inbound', referenceDate: date,
    applicationReference: '23-DDQ-S05-S', mode: 'parse', selectedGuideRevision,
  })
}
function withoutUnit(tx: string) {
  return tx.replace(unit + "'", '')
}
for (const reverse of [false, true]) {
  for (const missing of ['PRICE', 'ENERGY', null]) {
    it(`FK-U-F-057-1-04/S05 D34 ACK missing=${missing} reverse=${reverse}`, ({ task }) => {
      const tx = [group('PRICE', price), group('ENERGY', energy)]
      if (missing) {
        const index = missing === 'PRICE' ? 0 : 1
        tx[index] = withoutUnit(tx[index])
      }
      const message = {
        ...energyHandoffMessage(referenceDate), message_code: 'S05', application_reference: '23-DDQ-S05-S',
        raw_payload: wire(...(reverse ? tx.reverse() : tx)),
      }
      const runs = [true, false].map(guideOnly => {
        const { ackPlan, transactionDispositions } = runUtiltsRuntimeForMessage(message, { canonicalPolicy: s05Policy(), guideOnly })
        const decisions = transactionDispositions.map(d => [d.transactionId, d.disposition, d.responseType])
        expect(ackPlan.contrlOutcome).toBe('positive')
        expect(ackPlan.aperakOutcome).toBe(missing ? 'negative' : 'positive')
        expect(ackPlan.shouldSendUtiltsErr).toBe(false)
        expect(ackPlan.aperakApplicationErrors).toEqual(missing ? [expect.objectContaining({
          referenceQualifier: 'ACW', referenceNumber: missing, lineItemReference: missing, ercCode: '41', fieldCode: '264',
        })] : [])
        expect(decisions).toEqual((reverse ? ['ENERGY', 'PRICE'] : ['PRICE', 'ENERGY']).map(id =>
          id === missing ? [id, 'guide_rejected', 'negative_aperak'] : [id, 'accepted', 'positive_aperak']))
        return { guideOnly, decisions, errors: ackPlan.aperakApplicationErrors }
      })
      Object.assign(task.meta, { field: '264', missing, reverse, runs })
    })
  }
}

it('FK-U-F-057-1-04/S05 D34 separates a price or energy plus amount from an amount alone', ({ task }) => {
  const amount = 'MOA+9:12:SEK'
  const rows = [
    withoutUnit(group('AMOUNT', price, '', amount)),
    withoutUnit(group('PRICE', price, '', amount + "'" + quote)),
    withoutUnit(group('ENERGY', energy, '', amount + "'QTY+136:-2")),
    group('VALID', price).replace(unit, 'MEA+AAZ++MWH'),
  ]
  const results = [rows, [...rows].reverse()].map(items => utiltsQuantityUnitGuideIssues(wire(...items), s05Policy(), s05UnitProduct)
    .map(i => [i.referenceNumber, i.aperakErcCode, i.aperakFieldCode]))
  expect(results[0]).toEqual([['PRICE', '41', '264'], ['ENERGY', '41', '264']])
  expect(results[1]).toEqual([...results[0]].reverse())
  Object.assign(task.meta, { field: '264', results })
})

it('FK-U-F-057-1-04/S05 D34 uses only the qualified own price product in the selected edition', () => {
  const tx = withoutUnit(group('PRICE', price))
  const raw = wire(tx)
  const current = s05Policy('2026-10-10', '25-A-5')
  const previous = s05Policy('2026-10-10', '25-A-3')
  const errors = (payload: string, policy = current) => utiltsQuantityUnitGuideIssues(payload, policy, s05UnitProduct)
    .filter(i => i.aperakFieldCode === '264').map(i => [i.referenceNumber, i.aperakErcCode])
  expect(errors(raw)).toEqual([['PRICE', '41']])
  expect(errors(raw, previous)).toEqual([])
  expect(errors(raw, { ...current, fieldRules: [] })).toEqual([])
  expect(errors(raw.replace('E5SE5A', 'E5SE4A'))).toEqual([])
  expect(errors(raw.replace('23-DDQ-S05-S', '23-DGI-S05-S'))).toEqual([])
  const applicationReference = '23-DDQ-S05-A06'
  const explicit = resolveCanonicalEdielPolicy({
    family: 'UTILTS', messageCode: 'S05', direction: 'inbound', referenceDate, applicationReference, mode: 'parse',
  })
  expect(errors(raw.replace('23-DDQ-S05-S', applicationReference), explicit)).toEqual([['PRICE', '41']])
  expect(errors(raw, explicit)).toEqual([])
  const custom = 'UNA*;,! ~' + raw.slice(9).replaceAll('?+', '@').replaceAll("'", '~')
    .replaceAll('+', ';').replaceAll(':', '*').replaceAll('@', '+')
  expect(errors(custom)).toEqual([['PRICE', '41']])
  const s01Only = price.replace('Z51', 'Z01').replace('Z01:BAP', 'Z03:BAP') // 5032, row 3
  for (const other of [s01Only, energy, '', price + "'" + price, price.replace('Z51','Z00')]) {
    const unknown = tx.replace(price, other)
    expect(errors(wire(unknown, group('GOOD', price)))).toEqual([])
    expect(errors(wire(group('GOOD', price), unknown))).toEqual([])
  }
  expect(errors(wire(tx.replace('8716867000030', '8716867000047')))).toEqual([])
  expect(errors(wire(tx + "'" + unit))).toEqual([['PRICE', '41']])
  expect(errors(wire(group('PRICE', price).replace('MEA+AAZ', 'MEA+ZZZ')))).toEqual([['PRICE', '42']])
})

for (const reverse of [false, true]) {
  for (const bad of ['PRICE', 'ENERGY', null] as const) {
    it(`FK-U-F-057-1-04/S05 6411 ${bad ?? 'KWH control'} reverse=${reverse}`, ({ task }) => {
      const ids: string[] = reverse ? ['ENERGY', 'PRICE'] : ['PRICE', 'ENERGY']
      const tx = ids.map(id => group(id, id === 'PRICE' ? price : energy).replace(unit, id === bad ? 'MEA+AAZ++ZZZ' : unit))
      const message = { ...energyHandoffMessage(referenceDate), message_code: 'S05',
        application_reference: '23-DDQ-S05-S', raw_payload: wire(...tx) }
      const { segments } = tokenizeEdifact(message.raw_payload!)
      const units = segments.filter(s => s.tag === 'MEA')
      expect(units.map(s => s.raw)).toEqual(ids.map(id => id === bad ? 'MEA+AAZ++ZZZ' : 'MEA+AAZ++KWH'))
      const occurrence = bad ? { segmentIndex: units[ids.indexOf(bad)].index, elementIndex: 3, componentIndex: 0 } : null
      const canonicalPolicy = s05Policy()
      const runs = [true, false].map(guideOnly => {
        const { ackPlan, transactionDispositions, validation } = runUtiltsRuntimeForMessage(message, { canonicalPolicy, guideOnly })
        return { guideOnly, syntaxOk: validation.syntaxOk, issues: validation.issues,
          decisions: transactionDispositions.map(d => [d.transactionId, d.disposition, d.responseType]), ackPlan }
      })
      Object.assign(task.meta, { bad, ids, occurrence, runs })
      for (const run of runs) {
        expect(run.syntaxOk).toBe(true)
        expect(run.ackPlan.contrlOutcome).toBe('positive')
        expect(run.ackPlan.shouldSendUtiltsErr).toBe(false)
        expect(run.ackPlan.aperakOutcome).toBe(bad ? 'negative' : 'positive')
        expect(run.ackPlan.aperakApplicationErrors).toEqual(bad ? [expect.objectContaining({
          ercCode: '42', fieldCode: '264', referenceQualifier: 'ACW', referenceNumber: bad,
          lineItemReference: bad, text: 'INCORRECT DATA ZZZ',
        })] : [])
        expect(run.issues.filter(i => i.aperakFieldCode === '264')).toEqual(bad ? [expect.objectContaining({
          aperakErcCode: '42', aperakInvalidOccurrence: occurrence, referenceQualifier: 'ACW', referenceNumber: bad,
        })] : [])
        expect(run.decisions).toEqual(ids.map(id => id === bad
          ? [id, 'guide_rejected', 'negative_aperak'] : [id, 'accepted', 'positive_aperak']))
      }
    })
  }
}

for (const [processCode, pia, other] of [['A06', price, energy], ['A05', energy, price]]) {
  it('FK-U-F-057-1-04/S05 6411 binds the code list to the selected process ' + processCode, () => {
    const applicationReference = '23-DDQ-S05-' + processCode
    const policy = resolveCanonicalEdielPolicy({
      family: 'UTILTS', messageCode: 'S05', direction: 'inbound', referenceDate, applicationReference, mode: 'parse',
    })
    const payload = (product: string, value: string) => wire(group('OWN', product).replace(unit, 'MEA+AAZ++' + value))
      .replace('23-DDQ-S05-S', applicationReference)
    const errors = (raw: string, selected = policy) =>
      utiltsQuantityUnitGuideIssues(raw, selected, s05UnitProduct, utiltsRegelKoder)
        .filter(i => i.aperakFieldCode === '264').map(i => [i.referenceNumber, i.aperakErcCode])
    const raw = payload(pia, 'ZZZ')
    expect(errors(raw)).toEqual([['OWN', '42']])
    expect(errors(payload(other, 'ZZZ'))).toEqual([])
    expect(errors(raw.replace('8716867000030', '8716867000047'))).toEqual([])
    expect(errors(raw.replace('E5SE5A', 'E5SE4A'))).toEqual([])
    expect(errors(raw, s05Policy())).toEqual([])
    expect(errors(raw, { ...policy, fieldRules: [] })).toEqual([])
    expect(errors(raw.replace(applicationReference, '23-DGI-S05-' + processCode))).toEqual([])
    // U p85 vs p126. No definitive code-list rejection for SEC or CEL.
    // These controls do not certify compatibility with the product or its contract.
    for (const value of ['KWH', 'MWH', 'SEC', 'CEL']) expect(errors(payload(pia, value))).toEqual([])
  })
}

// V.D34, U pp.57,85. A separate amount cannot hide the SG5 unit shape
// of a known energy or price series. This review grants no product approval.
it.each([
  ['5031', price, quote, 'QTY+136:-2'],
  ['M346Q', energy, 'QTY+136:-2', quote],
])('FK-U-F-057-1-04/S05 D34 keeps the own MEA when %s also carries an amount', (product, pia, value, other) => {
  const amount = 'MOA+9:12:SEK'
  const first = group('FIRST', pia, '', amount + "'" + value)
  const second = withoutUnit(group('SECOND', pia, '', amount + "'SEQ++2'" + value))
  const third = group('THIRD', pia, '', amount + "'" + value).replace(unit, unit + ':2')
  const rows = [first, second, third]
  const states = ['present', 'missing', 'invalid']
  const params = { at: '2026-10-21T11:00:00Z', messageCode: 'S05', selectedGuideRevision: '25-A-5' }
  for (const reverse of [false, true]) {
    const rawPayload = wire(...(reverse ? [...rows].reverse() : rows))
    const expected = reverse ? [...states].reverse() : states
    expect(review(rawPayload)?.map(row => row.fields['264'])).toEqual(expected)
    expect(utiltsReceiptFields({ ...params, rawPayload })).toEqual({ s05Review: expected.map((state, transactionIndex) =>
      ({ transactionIndex, product, fields: { '264': state } })) })
    expect(utiltsReceiptFields({ ...params, rawPayload, selectedGuideRevision: '25-A-4' })).toEqual({})
  }
  const controls = wire(group('ONLY', pia, '', amount), group('OTHER', pia, '', amount + "'" + other),
    group('WRONG', pia, '', "MOA+203:12:SEK'" + value), first.replace('Z51', 'Z00'))
  expect(review(controls)?.map(row => row.fields['264'])).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
})
