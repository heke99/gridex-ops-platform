import { expect, it } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { utiltsRegisterKontroll, utiltsReceiptFields } from '@/lib/ediel/utilts/registerKontroll'
import { utiltsQuantityUnitGuideIssues } from '@/lib/ediel/utilts/quantityUnitScope'
import { reviewE31HourlyPrecision, utiltsDecimalGuideIssues, utiltsPrecisionFunctionalIssues } from '@/lib/ediel/utilts/quantityPrecision'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions } from '@/lib/ediel/utilts/canonicalObservationScope'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
// U 25.A-5 pp52,55,57,61,88–89,98–99,127–128. TSP20260928 rows as printed.
const at = '2026-11-07T15:08:00Z'
const applicationReference = '23-DDQ-E31-T'
const msg = s02PlanningFixture({ company: 'e31-test', transactions: s02PlanningPair('clean', true) })
const e31Policy = (applicationReference: string) => resolveCanonicalEdielPolicy({
  family: 'UTILTS',
  messageCode: 'E31',
  direction: 'inbound',
  referenceDate: '2026-11-07',
  associationAssignedCode: 'E5SE5A',
  applicationReference,
  selectedGuideRevision: '25-A-5',
  mode: 'parse',
})
const canonicalPolicy = e31Policy(applicationReference)
const unit = 'MEA+AAZ++KWH',
  area = 'LOC+239+TES:SVK:260',
  from = 'LOC+232+AAA:SVK:260',
  to = 'LOC+233+BBB:SVK:260'
const ddk = 'NAD+DDK+77777:SVK:260',
  ddq = 'NAD+DDQ+21660:SVK:260'
function pia(row: number) {
  const item = UTILTS_TIME_SERIES_PRODUCTS.find((p) => p.row === row)!
  const kinds = ['PC', 'PT', 'OT', 'LOD', 'BAP']
  return 'PIA+1+' + item.tuple.map((v, i) => [v, kinds[i], 'SVK', '260'].join(':')).join('+')
}
const count = (n: string) => ['CCI+++Z01:SVK:260', 'CAV+:::' + n]
function group(ref: string, exchange = false) {
  return [
    'IDE+24+' + ref,
    ...(exchange ? [from, to] : [area, ddk, ddq]),
    'LIN+++8716867000030:::9',
    pia(exchange ? 9 : 33),
    'DTM+324:202610010000202610010015:719',
    'DTM+354:15:806',
    'DTM+368:202611010000:203',
    'STS+7++E44::260',
    unit,
    'CCI+++E02::260',
    'CAV+E02::260',
    'CCI+++E12::260',
    exchange ? 'CAV+E20::260' : 'CAV+E18::260',
    'SEQ++1',
    'QTY+136:2',
  ]
}
function wire(...rows: string[][]) {
  return e31Wire(applicationReference, ...rows)
}
function e31Wire(applicationReference: string, ...rows: string[][]) {
  const businessSegments = [
    'BGM+E31::260+DOC+9+AB',
    'DTM+137:202611071603:203',
    'DTM+735:?+0100:406',
    rows.some((tx) => tx.includes(pia(57))) ? 'MKS+23+E03::260' : 'MKS+23+E02::260',
    'NAD+MS+91100:SVK:260',
    'NAD+MR+21660:SVK:260',
    'NAD+DDQ',
    ...rows.flat(),
  ]
  return EdifactEnvelopeCodec.encode({
    sender: '91100',
    receiver: '21660',
    interchangeReference: 'E31EX',
    applicationReference,
    acknowledgementRequest: false,
    environment: 'test',
    createdAt: new Date('2026-11-07T15:07:00Z'),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments }],
  })
}
function guide(segments: string[], field: string) {
  const raw_payload = wire(group('GOOD'), segments)
  const result = runUtiltsRuntimeForMessage(
    {
      ...msg,
      grid_owner_id: '10000000-0000-4000-8000-000000000001',
      message_code: 'E31',
      message_received_at: at,
      application_reference: applicationReference,
      raw_payload,
    },
    { canonicalPolicy, guideOnly: true },
  )
  return result.validation.issues
    .filter((i) => i.aperakFieldCode === field)
    .map((i) => [i.referenceNumber, i.aperakErcCode])
}
function check(rawPayload: string, field: string, messageCode = 'E31') {
  const r = utiltsRegisterKontroll({ at, rawPayload, messageCode })
  expect(r.aktivaTransaktion.filter((i) => i.aperakFieldCode === field)).toEqual([])
  return r.loggade.filter((m) => m.falt === field).map((m) => [m.transaktion, m.varde, m.erc])
}
for (const [key, field, loc] of [
  ['054-1-17', '260a', area],
  ['055-1-04', '260b', from],
  ['055-1-05', '260c', to],
]) {
  it('FK-U-F-' + key + '/E31', ({ task }) => {
    const tx = group('OWN', field !== '260a')
    expect(guide(tx, field)).toEqual([])
    const wrong = guide(
      tx.map((s) => (s === loc ? loc.replace(/\+[A-Z]{3}:/, '+LONG:') : s)),
      field,
    )
    expect(wrong).toContainEqual(['OWN', '42'])
    const missing =
      field === '260a'
        ? guide(
            group('OWN', true).flatMap((s) => (s === to ? [s, area] : [s])),
            field,
          )
        : guide(
            tx.filter((s) => s !== loc),
            field,
          )
    expect(missing).toContainEqual(['OWN', field === '260a' ? '42' : '41'])
    Object.assign(task.meta, { field, wrong, missing })
  })
}
const both = [33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 52]
const onlyDdk = [61, 119, 122],
  onlyDdq = [55, 56, 57],
  neither = [7, 9, 60]
for (const [key, field, nad, only] of [
  ['06', '262', ddk, onlyDdk],
  ['07', '510', ddq, onlyDdq],
] as const) {
  it('FK-U-F-055-1-' + key + '/E31', ({ task }) => {
    const evidence = []
    for (const row of [...both, ...onlyDdk, ...onlyDdq, ...neither]) {
      const required = both.includes(row) || only.includes(row)
      const tx = (id: string, present: boolean) => [
        'IDE+24+' + id,
        ...(present ? [nad] : []),
        pia(row),
        'SEQ++1',
        'QTY+136:0',
      ]
      const result = check(wire(tx('BAD', !required), tx('GOOD', required)), field)
      expect(result).toEqual([['BAD', required ? 'KRAVS:EJ' : 'EJ:KRAVS', '41']])
      evidence.push({ row, required, result })
    }
    Object.assign(task.meta, { field, evidence })
  })
}
for (const [key, field, cav] of [
  ['06', '254', 'CAV+E02::260'],
  ['08', '513', 'CAV+E18::260'],
]) {
  it('FK-U-F-057-1-' + key + '/E31', ({ task }) => {
    const tx = group('OWN').filter((s) => s !== cav)
    const missing = check(
      wire(group('GOOD'), [...tx, field === '254' ? 'CCI+++E02::260' : 'CCI+++E12::260', cav]),
      field,
    )
    expect(missing).toEqual([['OWN', expect.any(String), '41']])
    Object.assign(task.meta, { field, missing })
  })
}
it('FK-U-F-057-1-04/E31', ({ task }) => {
  const missing = guide(
    group('OWN').filter((s) => s !== unit),
    '264',
  )
  expect(missing).toContainEqual(['OWN', '41'])
  expect(guide(group('OWN'), '264')).toEqual([])
  Object.assign(task.meta, { field: '264', missing })
})
it('FK-U-F-061-1-06/E31', ({ task }) => {
  const malformed = utiltsDecimalGuideIssues(
    wire(
      group('GOOD'),
      group('BAD').map((s) => (s.startsWith('QTY') ? 'QTY+136:2.1.1' : s)),
    ),
  )
  expect(malformed).toContainEqual(expect.objectContaining({ aperakFieldCode: '516', referenceNumber: 'BAD' }))
  expect(utiltsDecimalGuideIssues(wire(group('GOOD')))).toEqual([])
  Object.assign(task.meta, { field: '516', malformed })
})
// U 25.A-5 pp.36,57,61,95,132. TSP20260928 rows 52–54 (L917) and 33 (L633Q).
function aggregateRuntime(app: string, rows: string[][], guideOnly = false) {
  return runUtiltsRuntimeForMessage({
    ...msg, grid_owner_id: '10000000-0000-4000-8000-000000000001', message_code: 'E31',
    message_received_at: at, application_reference: app, raw_payload: e31Wire(app, ...rows),
  }, { canonicalPolicy: e31Policy(app), guideOnly })
}
function finalShare(ref: string, value: string, counts: boolean) {
  return group(ref).flatMap(segment => {
    if (segment === pia(33)) return [pia(52)]
    if (segment.startsWith('DTM+324')) return ['DTM+324:202610010000202611010000:719']
    if (segment.startsWith('DTM+354')) return ['DTM+354:1:802']
    if (segment === 'STS+7++E44::260') return ['STS+7++E43::260']
    if (segment === 'CAV+E02::260') return ['CAV+E01::260']
    if (segment === 'CAV+E18::260') return ['CAV+E17::260']
    if (segment === 'SEQ++1' && counts) return [...count('17'), segment]
    if (segment.startsWith('QTY')) return ['QTY+136:' + value, ...(counts ? count('12') : [])]
    return [segment]
  })
}
for (const counts of [false, true]) {
  for (const reverse of [false, true]) {
    it(`FK-U-F-061-1-06/E31 L917 sign and SG7/SG12 counts=${counts} reverse=${reverse}`, ({ task }) => {
      const rows = [finalShare('NEG', '-1204', counts), finalShare('POS', '1204', counts)]
      const ids = reverse ? ['POS', 'NEG'] : ['NEG', 'POS']
      if (reverse) rows.reverse()
      for (const guideOnly of [true, false]) {
        const result = aggregateRuntime('23-DDQ-E31-S', rows, guideOnly)
        const signs = result.regelMatning?.filter(m => m.ruleId === 'UTILTS-MOTT-E98-AGGREGAT')
        Object.assign(task.meta, { counts, reverse, guideOnly, signs, decisions: result.transactionDispositions, plan: result.ackPlan })
        expect(result.transactionDispositions).toMatchObject(ids.map(transactionId => ({
          transactionId, disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [],
        })))
        expect(result.ackPlan).toMatchObject({
          aperakOutcome: 'positive', aperakApplicationErrors: [], shouldSendUtiltsErr: false, utiltsErrCodes: [],
        })
        expect(signs).toEqual([expect.objectContaining({ transaktion: 'POS', falt: '516', varde: 'POSITIV', vidFel: '531 E98' })])
      }
    })
  }
}
it('FK-U-F-061-1-06/E31 L633Q reverses the sign check without turning the sign into a PIA error', () => {
  const rows = [group('POS'), group('NEG').map(s => s === 'QTY+136:2' ? 'QTY+136:-2' : s)]
  const result = aggregateRuntime(applicationReference, rows)
  expect(result.transactionDispositions.map(d => d.disposition)).toEqual(['accepted', 'accepted'])
  expect(result.ackPlan.aperakApplicationErrors).toEqual([])
  expect(result.ackPlan.utiltsErrCodes).toEqual([])
  expect(result.regelMatning?.filter(m => m.ruleId === 'UTILTS-MOTT-E98-AGGREGAT')).toEqual([
    expect.objectContaining({ transaktion: 'NEG', falt: '516', varde: 'NEGATIV', vidFel: '531 E98' }),
  ])
})
it('FK-U-F-061-1-06/E31 an empty mandatory C186/6060 is a syntax error before the IDE guide', () => {
  const bad = [...group('BAD').slice(0, -1), 'QTY+136:']
  const result = aggregateRuntime(applicationReference, [group('GOOD'), bad])
  expect(result.transactionDispositions.map(item => item.responseType)).toEqual(['negative_contrl', 'negative_contrl'])
  expect(result.validation.issues).toContainEqual(expect.objectContaining({
    code: 'UNSM_MANDATORY_ELEMENT_MISSING', kind: 'syntax', description: expect.stringContaining('QTY/C186/6060'),
  }))
  expect(result.ackPlan.aperakApplicationErrors).toEqual([])
})
it.each([
  ['absent', [], '41'],
  ['other qualifier', ['QTY+135:2'], '41'],
  ['second observation', ['QTY+136:2', 'SEQ++2', 'QTY+135:2'], '41'],
  ['invalid', ['QTY+136:2.1.1'], '42'],
] as const)('FK-U-F-061-1-06/E31 rejects only the IDE with %s energy on its own SEQ', (_case, quantities, ercCode) => {
  const bad = [...group('BAD').slice(0, -1), ...quantities]
  const result = aggregateRuntime(applicationReference, [group('GOOD'), bad])
  expect(result.transactionDispositions).toMatchObject([
    { transactionId: 'GOOD', disposition: 'accepted' },
    { transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak' },
  ])
  expect(result.ackPlan.aperakApplicationErrors).toEqual([
    expect.objectContaining({ referenceNumber: 'BAD', referenceQualifier: 'ACW', ercCode, fieldCode: '516' }),
  ])
  expect(result.ackPlan.utiltsErrCodes).toEqual([])
})
it('FK-U-F-061-1-06/E31 an unused QTY qualifier does not add an interval to field 516', () => {
  const result = aggregateRuntime(applicationReference, [[...group('OWN'), 'QTY+135:2']])
  expect(result.transactionDispositions).toMatchObject([{ transactionId: 'OWN', disposition: 'accepted' }])
  expect(result.ackPlan.utiltsErrCodes).toEqual([])
})

for (const ownFirst of [true, false]) {
  it.each([
    ['missing', [], '41'],
    ['other qualifier', ['QTY+135:1204'], '41'],
    ['other SEQ', ['QTY+136:-1204', 'SEQ++2', 'QTY+135:1204'], '41'],
    ['invalid', ['QTY+136:2.1.1'], '42'],
  ] as const)(`FK-U-F-061-1-06/E31 DDQ SCH L917 %s ownFirst=${ownFirst}`, (_label, values, ercCode) => {
    const bad = [...finalShare('BAD', '-1204', false).slice(0, -1), ...values]
    const good = finalShare('GOOD', '-1204', true)
    const result = aggregateRuntime('23-DDQ-E31-S', ownFirst ? [bad, good] : [good, bad])
    expect(result.transactionDispositions[ownFirst ? 1 : 0]).toMatchObject({
      transactionId: 'GOOD', disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [],
    })
    expect(result.transactionDispositions[ownFirst ? 0 : 1]).toMatchObject({
      transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak',
    })
    expect(result.ackPlan.aperakApplicationErrors).toEqual([
      expect.objectContaining({ ercCode, fieldCode: '516', referenceQualifier: 'ACW', referenceNumber: 'BAD',
        text: ercCode === '41' ? 'MANDATORY FIELD MISSING' : 'INCORRECT DATA 2.1.1' }),
    ])
    expect(result.ackPlan.utiltsErrCodes).toEqual([])
  })
}

it('E16 presents a held TIM recipient as a role review without claiming a structural defect', async () => {
  const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
  const result = await applyInboundBusinessStateMachine({
    actorUserId: 'actor', message: { ...msg, message_code: 'E31', application_reference: applicationReference },
    utiltsInternalReviewRequired: true, utiltsManualReviewReason: 'E16',
  })
  expect(result).toMatchObject({ outcome: 'manual_review_required', reviewRequired: true, updated: [],
    tenantMessage: expect.stringContaining('mottagarroll'), metadata: { reason: 'E16', sideEffectsApplied: false } })
})

it('FK-U-F-061-1-07/E31', ({ task }) => {
  const nul = group('OWN').map((s) => (s.startsWith('QTY') ? 'QTY+136:NULL' : s))
  const ok = [...nul, 'STS+8+46']
  expect(utiltsQuantityUnitGuideIssues(wire(ok))).toEqual([])
  const missing = utiltsQuantityUnitGuideIssues(wire([...nul, 'SEQ++2', 'QTY+136:NULL', 'STS+8+46']))
  const duplicate = utiltsQuantityUnitGuideIssues(wire([...ok, 'STS+8+46']))
  expect(missing).toEqual([
    expect.objectContaining({ aperakFieldCode: '520', aperakErcCode: '41', referenceNumber: 'OWN' }),
  ])
  expect(duplicate).toEqual([
    expect.objectContaining({ aperakFieldCode: '520', aperakErcCode: '42', referenceNumber: 'OWN' }),
  ])
  Object.assign(task.meta, { field: '520', missing, duplicate })
})
for (const [code, row, qty, a, b] of [
  ['E31', 52, '136', '057-1-07', '061-1-08'],
  ['S03', 48, '135', '052-1-08', '052-1-14'],
] as const) {
  const value = 'QTY+' + qty + ':-2'
  const compare = (header: string[], observation: string[]) => {
    const body = [
      'UNH+1+UTILTS:D:02B:UN:E5SE5A',
      code === 'E31' ? 'BGM+E31::260+DOC+9+AB' : 'BGM+S03:SVK:260+DOC+9+AB',
      'IDE+24+OWN',
      pia(row),
      ...header,
      'SEQ++1',
      ...observation,
      'IDE+24+GOOD',
      pia(row),
      ...count('17'),
      'SEQ++1',
      value,
      ...count('12'),
    ]
    return check([...body, 'UNT+' + (body.length + 1) + '+1', ''].join("'"), '507b', code)
  }
  it('FK-U-F-' + a + '/' + code, ({ task }) => {
    const same = compare(count('012'), [value, ...count('12')])
    expect(same).toEqual([['OWN', 'LIKA_507A:OK', '42']])
    expect(compare(count('17'), [value, ...count('12')])).toEqual([])
    const absent = compare([], [value, ...count('12')])
    expect(absent).toEqual([['OWN', 'UTAN_507A:OK', '42']])
    Object.assign(task.meta, { field: '507a', row, same, absent })
  })
  it('FK-U-F-' + b + '/' + code, ({ task }) => {
    const early = compare(count('12'), [...count('12'), value])
    const orphan = compare(count('12'), [value, 'SEQ++2', ...count('12')])
    const other = compare(count('12'), [value, 'QTY+220:5', ...count('12')])
    const real = compare(count('12'), [value, 'SEQ++2', value, ...count('12')])
    expect(real).toEqual([['OWN', 'LIKA_507A:OK', '42']])
    expect({ early, orphan, other }).toEqual({ early: [], orphan: [], other: [] })
    Object.assign(task.meta, { field: '507b', row, early, orphan, other, real })
  })
  it(code + ' does not infer a comparison from two conflicting defaults or a foreign code list', () => {
    expect(compare([...count('12'), ...count('17')], [value, ...count('12')])).toEqual([])
    expect(compare(count('12'), [value, 'CCI+++Z01:OTHER:260', 'CAV+:::12'])).toEqual([])
  })
}

// U 25.A-5 pp.36,61,82,125,132. A duration is not evidence that the
// parties agreed to use it or to vary the standard decimal precision.
const hourly = (id: string, value: string) => group(id).map(s =>
  s.replace('DTM+354:15:806', 'DTM+354:60:806')
    .replace('202610010015:719', '202610010100:719')
    .replace('QTY+136:2', 'QTY+136:' + value),
)
function inspectHourly(raw: string) {
  const { segments, una } = tokenizeEdifact(raw)
  const start = segments.findIndex(s => s.tag === 'UNH')
  return canonicalUtiltsTransactions(segments.slice(start), una, 0).flatMap(tx =>
    reviewE31HourlyPrecision(tx.segments, tx.transactionIndex, una),
  )
}

it('E31 F516 counts the original decimals of each hourly aggregate, independently of quarter-hour siblings', () => {
  const raw = wire(
    hourly('OWN', '9007199254740993.0000'),
    group('QUARTER').map(s => s.replace('QTY+136:2', 'QTY+136:2.0001')),
    hourly('OWN', '-1.250'),
    hourly('ZERO', '0'),
  )
  const rows = inspectHourly(raw)
  expect(rows.map(r => [r.transactionIndex, r.transactionId, r.field, r.decimalCount, r.exceedsStandardPrecision]))
    .toEqual([[0, 'OWN', '516', 4, true], [2, 'OWN', '516', 3, false], [3, 'ZERO', '516', 0, false]])
  expect(rows[0].segmentIndex).toBeLessThan(rows[1].segmentIndex)
  expect(utiltsPrecisionFunctionalIssues(raw, new Set(['OWN', 'QUARTER', 'ZERO']))).toMatchObject([
    { referenceNumber: 'QUARTER', utiltsErrCode: 'E51' },
  ])
})

it('E31 F516 uses its own UNA and QTY, leaving NULL and malformed values to their existing checks', () => {
  const raw = wire([
    ...hourly('OWN', 'NULL'), 'STS+8+46', 'QTY+136:1.123', 'QTY+136:-0.0000',
    'SEQ++2', 'QTY+136:1.12345', 'QTY+136:1.2345:KWH', 'QTY+136:BAD', 'QTY+136:1.0000+EXTRA',
    'QTY+136:1.' + '0'.repeat(34), 'QTY+135:1.1234', 'QTY+220:1.1234',
  ])
  const rows = inspectHourly(raw)
  expect(rows.map(r => [r.observationIndex, r.sequence, r.decimalCount, r.exceedsStandardPrecision]))
    .toEqual([[0, '1', 3, false], [0, '1', 4, true], [1, '2', 5, true]])
  expect(inspectHourly(raw.replace('UNA:+.? ', 'UNA:+,? ').replaceAll('.', ','))).toEqual(rows)
})

it('E31 F516 needs exactly one SG5 resolution and unit in its own IDE', () => {
  const clean = hourly('OWN', '1.0001')
  const without = clean.filter(s => s !== 'DTM+354:60:806')
  for (const tx of [
    without,
    without.flatMap(s=>s==='SEQ++1'?['DTM+354:60:806',s]:[s]),
    clean.filter(s=>s!==unit).flatMap(s=>s==='SEQ++1'?[unit,s]:[s]),
    clean.flatMap(s=>s==='DTM+354:60:806'?[s,'DTM+354 :60:806']:[s]),
    [...without, 'DTM+354:60:806'],
    [...clean, 'DTM+354:60:806'],
    ...['1:805', '15:806', '60:806:EXTRA', '60:806+EXTRA', '60:806 '].map(pair =>
      clean.map(s => s.replace('60:806', pair))),
    clean.flatMap(s => s === 'DTM+354:60:806' ? [s, s] : [s]),
    clean.flatMap(s => s === unit ? [s, s] : [s]),
    clean.filter(s => s !== unit),
    clean.map(s => s === unit ? 'MEA+AAZ++MWH' : s),
    clean.map(s => s === unit ? unit + ':EXTRA' : s),
  ]) expect(inspectHourly(wire(tx, hourly('NEXT', '2'))).map(r => r.transactionId), tx.join("'")).toEqual(['NEXT'])
})

it('the E31 hourly review adds no hourly E51 to an E66 reading or an individual energy value', () => {
  const raw = wire(hourly('OWN', '1.0001')).replace('BGM+E31', 'BGM+E66').replace('23-DDQ-E31', '23-DDQ-E66')
  for (const text of [raw, raw.replace('QTY+136', 'QTY+220')]) {
    expect(utiltsPrecisionFunctionalIssues(text, new Set(['OWN']))).toEqual([])
    expect(utiltsDecimalGuideIssues(text)).toEqual([])
  }
})

it('E31 F516 exposes hourly evidence in the regular register without deciding an agreement or changing ACK', () => {
  const rawPayload = wire(hourly('HOURLY', '1.0001'), group('QUARTER'))
  const input = { rawPayload, at, messageCode: 'E31' }
  const ordinary = utiltsRegisterKontroll(input)
  expect(ordinary.e31HourlyPrecision).toMatchObject([
    { transactionIndex: 0, transactionId: 'HOURLY', field: '516', decimalCount: 4, exceedsStandardPrecision: true },
  ])
  for (const bilateraltAvtal of [true, false, null]) {
    const combined = utiltsRegisterKontroll({
      ...input, bilateraltAvtal,
      pointCountReview: { companyId: 'company', environment: 'test', sourceMessageId: 'message', rows: [] },
    })
    expect(combined.e31HourlyPrecision).toEqual(ordinary.e31HourlyPrecision)
    expect(combined.pointCounts).toHaveLength(2)
  }
  const previous = utiltsRegisterKontroll({ ...input, selectedGuideRevision: '25-A-4' })
  expect(previous.e31HourlyPrecision).toBeUndefined()
  expect(ordinary.aktivaTransaktion).toEqual(previous.aktivaTransaktion)
  expect(ordinary.aktivaHuvud).toEqual(previous.aktivaHuvud)
  expect(ordinary.loggade).toEqual(previous.loggade)
  for (const raw of [
    rawPayload.replace('UNZ+', rawPayload.slice(rawPayload.indexOf('UNH+'), rawPayload.indexOf('UNZ+')) + 'UNZ+'),
    rawPayload.replace('BGM+E31', 'BGM+E66'),
    rawPayload.replace('IDE+24+QUARTER', "UNZ+1+X'IDE+24+QUARTER"),
  ]) expect(utiltsRegisterKontroll({ ...input, rawPayload: raw }).e31HourlyPrecision).toBeUndefined()
  expect(utiltsRegisterKontroll({ ...input, at: '2026-09-30T12:00:00Z' }).e31HourlyPrecision).toBeUndefined()
})

it('E31 F516 does not add an hourly rejection to runtime responses', () => {
  const evaluate = (value: string) => runUtiltsRuntimeForMessage({
    ...msg, grid_owner_id: '10000000-0000-4000-8000-000000000001', message_code: 'E31',
    message_received_at: at, application_reference: applicationReference, raw_payload: wire(hourly('OWN', value)),
  }, { canonicalPolicy })
  const baseline = evaluate('1.234')
  const excess = evaluate('1.2340')
  expect(baseline.transactionDispositions).toMatchObject([{ transactionId: 'OWN', disposition: 'accepted' }])
  expect(excess.transactionDispositions).toEqual(baseline.transactionDispositions)
  expect(excess.ackPlan).toEqual(baseline.ackPlan)
  expect(excess.ackPlan.utiltsErrCodes).not.toContain('E51')
})

it('E31 receipt keeps only hourly F516 positions and precision, never inferring consent', () => {
  const rawPayload = wire(hourly('SAME', '2.3450'), group('SIBLING'), hourly('SAME', '-2.31'))
  const input = { rawPayload, messageCode: 'E31', applicationReference, at, selectedGuideRevision: '25-A-5' }
  const indexes = tokenizeEdifact(rawPayload).segments.filter(s => s.tag === 'QTY').map(s => s.index)
  expect(utiltsReceiptFields(input)).toEqual({ e31HourlyPrecision: [
    { transactionIndex: 0, observationIndex: 0, segmentIndex: indexes[0], decimalCount: 4, exceedsStandardPrecision: true },
    { transactionIndex: 2, observationIndex: 0, segmentIndex: indexes[2], decimalCount: 2, exceedsStandardPrecision: false },
  ] })
  expect(utiltsReceiptFields({ ...input, rawPayload: wire(group('QUARTER')) })).toEqual({})
  expect(utiltsReceiptFields({ ...input, applicationReference: '23-DDX-E31-T' })).toEqual({})
  expect(utiltsReceiptFields({ ...input, messageCode: 'S05' })).toEqual({})
  expect(utiltsReceiptFields({ ...input, selectedGuideRevision: '25-A-4' })).toEqual({})
  expect(utiltsReceiptFields({ ...input, at: '2026-09-30T21:59:59Z' })).toEqual({})
})
