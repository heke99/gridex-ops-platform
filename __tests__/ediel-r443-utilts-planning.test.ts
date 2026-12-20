import { parseUtiltsTimeSeriesProduct } from '@/lib/ediel/utilts/fieldMatrixConditions'
import { observeUtiltsFieldScopes } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { expect, it } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { DEFAULT_UNA } from '@/lib/ediel/core/una'
import { utiltsQuantityUnitGuideIssues } from '@/lib/ediel/utilts/quantityUnitScope'
import { buildUtiltsTransactionPersistencePayload } from '@/lib/ediel/utilts/transactionPersistence'
const at = '2026-10-01T20:00:00Z'
const ddk = 'NAD+DDK+77777:SVK:260'
const ddq = 'NAD+DDQ+21660:SVK:260'
const area = 'LOC+239+TES:SVK:260'
const unit = 'MEA+AAZ++KWH'
const method = ['CCI+++E02::260', 'CAV+E01::260']
const installation = ['CCI+++E12::260', 'CAV+E17::260']
const pia = (pt: string, ot: string) =>
  'PIA+1+Z04:PC:SVK:260+' + pt + ':PT:SVK:260+' + ot + ':OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'
const l915 = pia('U82', 'Z06')
const l916 = pia('Z83', 'Z05')
const m350 = pia('Z84', 'Z02')
const plan = [
  area,
  ddk,
  ddq,
  'LIN+++8716867000030:::9',
  l915,
  'DTM+324:202610010000202611010000:719',
  'DTM+368:202610011810:203',
  'DTM+354:1:802',
  'STS+7++Z01:SVK:260',
  unit,
  ...method,
  ...installation,
]
const obs = ['SEQ++1', 'QTY+135:111']
function message(code: 'S02' | 'S03', own: string[], custom = false) {
  const row = s02PlanningFixture({ company: 'planning-test', transactions: s02PlanningPair('clean', true) })
  const businessSegments = [
    'BGM+' + code + ':SVK:260+DOC+9+AB',
    'DTM+137:202610011811:203',
    'DTM+735:?+0100:406',
    'MKS+23+E04::260',
    'NAD+MS+91100:SVK:260',
    'NAD+MR+21660:SVK:260',
    'NAD+DDQ',
    'IDE+24+OWN',
    ...own,
    'IDE+24+SIBLING',
    ...(code === 'S03' ? plan : ['LOC+172+735999888000001014::9', area, ...plan.slice(3, 4), ...plan.slice(5, 10)]),
    'SEQ++1',
    'QTY+135:222',
  ]
  const applicationReference = '23-DDQ-' + code + '-S'
  const raw = EdifactEnvelopeCodec.encode({
    sender: '91100',
    receiver: '21660',
    interchangeReference: 'PLAN001',
    applicationReference,
    acknowledgementRequest: false,
    environment: 'test',
    createdAt: new Date('2026-10-01T18:11:00Z'),
    una: custom
      ? {
          ...DEFAULT_UNA,
          componentDataElementSeparator: '*',
          dataElementSeparator: ';',
          decimalMark: ',',
          releaseCharacter: '!',
          segmentTerminator: '~',
        }
      : DEFAULT_UNA,
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments }],
  })
  return {
    ...row,
    grid_owner_id: '10000000-0000-4000-8000-000000000001',
    message_code: code,
    application_reference: applicationReference,
    raw_payload: raw,
  }
}
const point = 'LOC+172+735999260731000007::9'
const single = [point, area, ...plan.slice(3, 4), ...plan.slice(5, 10)]
function run(code: 'S02' | 'S03', body: string[]) {
  const source = message(code, body)
  const canonicalPolicy = resolveCanonicalEdielPolicy({
    family: 'UTILTS',
    messageCode: code,
    direction: 'inbound',
    referenceDate: '2026-10-01',
    associationAssignedCode: 'E5SE5A',
    applicationReference: source.application_reference,
    selectedGuideRevision: '25-A-5',
    mode: 'parse',
  })
  return runUtiltsRuntimeForMessage(source, { canonicalPolicy })
}
for (const code of ['S02', 'S03'] as const) {
  const header = code === 'S02' ? single : plan
  for (const [key, field, segment] of [
    ['051-1-11', '209', point],
    ['051-1-12', '260a', area],
    ['052-1-04', '264', unit],
  ]) {
    if (code === 'S03' && field === '209') continue
    it('FK-U-F-' + key + '/' + code, ({ task }) => {
      const good = run(code, [...header, ...obs])
      const bad = run(code, [...header.filter((s) => s !== segment), ...obs])
      const issues = bad.validation.issues.map((i) => [i.aperakFieldCode, i.referenceNumber, i.code])
      Object.assign(task.meta, {
        code,
        field,
        issues,
        baseline: good.validation.issues.map((i) => i.code),
        dispositions: bad.transactionDispositions.map((d) => [d.transactionId, d.disposition]),
      })
      expect(good.validation.issues).toEqual([])
      expect(issues.some(([f, id]) => f === field && id === 'OWN')).toBe(true)
      expect(bad.transactionDispositions.map((d) => [d.transactionId, d.disposition])).toEqual([
        ['OWN', 'guide_rejected'],
        ['SIBLING', 'accepted'],
      ])
      const rows = buildUtiltsTransactionPersistencePayload({
        messageCode: code,
        transactions: bad.facts.transactions,
        dispositions: bad.transactionDispositions,
        rawSegments: bad.facts.rawSegments,
        matches: [],
      })
      expect(rows.map((r) => [r.transactionId, r.disposition])).toEqual([
        ['OWN', 'guide_rejected'],
        ['SIBLING', 'accepted'],
      ])
      if (field === '264')
        expect(
          utiltsQuantityUnitGuideIssues(message(code, [...header.filter((s) => s !== unit), ...obs, unit]).raw_payload),
        ).toContainEqual(expect.objectContaining({ aperakFieldCode: '264', referenceNumber: 'OWN' }))
    })
  }
}
function logged(body: string[], field: string, custom = false) {
  const rawPayload = message('S03', body, custom).raw_payload
  const result = utiltsRegisterKontroll({ rawPayload, messageCode: 'S03', at })
  expect(result.aktivaTransaktion.filter((i) => i.aperakFieldCode === field)).toEqual([])
  return result.loggade.filter((m) => m.falt === field)
}
for (const [row, field, pair] of [
  ['06', '254', method],
  ['07', '513', installation],
] as const) {
  it('FK-U-F-052-1-' + row + '/S03', ({ task }) => {
    const without = plan.filter((s) => !pair.includes(s))
    for (const custom of [true, false]) {
      expect(logged([...plan, ...obs], field, custom)).toEqual([])
      const missing = logged([...without, ...obs], field, custom)
      expect(missing).toEqual([expect.objectContaining({ transaktion: 'OWN', erc: '41' })])
      expect(logged([...without, ...obs, ...pair], field, custom)).toEqual(missing)
      Object.assign(task.meta, { field, pair, missing })
    }
  })
}
for (const [row, field, nad] of [
  ['13', '262', ddk],
  ['14', '510', ddq],
] as const) {
  it('FK-U-F-051-1-' + row + '/S03', ({ task }) => {
    const without = plan.filter((s) => s !== nad)
    for (const custom of [true, false]) {
      expect(logged([...plan, ...obs], field, custom)).toEqual([])
      const missing = logged([...without, ...obs], field, custom)
      expect(missing).toEqual([expect.objectContaining({ transaktion: 'OWN', varde: 'KRAVS:EJ' })])
      expect(logged([...without, ...obs, nad], field, custom)).toEqual(missing)
      expect(logged([...without, ...obs, l915], field, custom)).toEqual(missing)
      const none = plan.filter((s) => s !== ddk && s !== ddq).map((s) => (s === l915 ? m350 : s))
      expect(logged([...none, ...obs], field, custom)).toEqual([])
      expect(logged([area, nad, ...none.slice(1), ...obs], field, custom)).toEqual([
        expect.objectContaining({ transaktion: 'OWN', varde: 'EJ:KRAVS' }),
      ])
      const supplier = plan.filter((s) => s !== ddk).map((s) => (s === l915 ? l916 : s))
      expect(logged([...supplier, ...obs], field, custom)).toEqual([])
      Object.assign(task.meta, { field, nad, missing })
    }
  })
}

it('FK-U-F-052-1-05/S02', ({ task }) => {
  for (const ref of [[], ['RFF+TN:CASE-1'], ['RFF+ZZZ:CASE-1'], ['RFF+TN:'], ['RFF+TN:ABC-123']]) {
    const result = run('S02', [...single, ...ref, ...obs])
    expect(result.validation.issues.filter((i) => i.aperakFieldCode === '226')).toEqual([])
    expect(result.transactionDispositions.map((d) => d.disposition)).toEqual(['accepted', 'accepted'])
  }
  Object.assign(task.meta, { field: '226', optional: true })
})
it('FK-U-F-052-1-13/S02', ({ task }) => {
  const nul = ['SEQ++1', 'QTY+135:NULL']
  const check = (values: string[]) =>
    utiltsQuantityUnitGuideIssues(message('S02', [...single, ...values]).raw_payload).filter(
      (i) => i.aperakFieldCode === '520',
    )
  expect(check(obs)).toEqual([])
  expect(check([...obs, 'STS+8+56'])).toEqual([])
  expect(check([...nul, 'STS+8+46'])).toEqual([])
  const missing = check([...nul, 'SEQ++2', 'QTY+135:NULL', 'STS+8+46'])
  expect(missing).toEqual([expect.objectContaining({ referenceNumber: 'OWN', aperakFieldCode: '520' })])
  expect(check([...obs, 'STS+8+56', 'STS+8+56'])).toEqual([
    expect.objectContaining({ referenceNumber: 'OWN', code: 'UTILTS_QUANTITY_STATUS_REPEATED' }),
  ])
  Object.assign(task.meta, { field: '520', missing })
})
const count = (n: string) => ['CCI+++Z01:SVK:260', 'CAV+:::' + n]
it('FK-U-F-052-1-08/S03', ({ task }) => {
  const found: string[] = []
  for (const [product, id, expected] of [
    [l915, 'L915', true],
    [l916, 'L916', false],
    [m350, 'M350', false],
    [pia('U82', 'Z04'), 'U915', true],
    [pia('Z83', 'Z04'), 'U916', false],
  ] as const) {
    const body = plan.map((s) => (s === l915 ? product : s))
    const wire = observeUtiltsFieldScopes(message('S03', [...body, ...obs], true).raw_payload)
    const resolution = parseUtiltsTimeSeriesProduct(wire.transactions[0], wire.una)
    expect(resolution.kind).toBe('qualified')
    if (resolution.kind !== 'qualified') throw new Error('Unresolved ' + id)
    expect(resolution.rows.every((row) => row.productCode === id)).toBe(true)
    for (const field of ['507a', '507b']) expect(resolution.rows.some((row) => row.valueField === field)).toBe(expected)
    if (expected) found.push(id)
  }
  Object.assign(task.meta, { field: '507a', found })
})
it('FK-U-F-052-1-14/S03', ({ task }) => {
  const field = '507b'
  const check = (head: string[], detail: string[], custom: boolean) =>
    logged([...plan, ...head, ...obs, ...detail], '507b', custom)
  for (const custom of [false, true]) {
    expect(check(count('10'), [], custom)).toEqual([])
    expect(check(count('10'), count('12'), custom)).toEqual([])
    const missing = check([], count('12'), custom)
    const same = check(count('10'), count('10'), custom)
    expect(missing).toEqual([expect.objectContaining({ transaktion: 'OWN', varde: 'UTAN_507A:OK' })])
    expect(same).toEqual([expect.objectContaining({ transaktion: 'OWN', varde: 'LIKA_507A:OK' })])
    expect(check(count('010'), count('10'), custom)).toEqual(same)
    expect(check(count('0'), count('00'), custom)).toEqual(same)
    expect(check(count('9007199254740992'), count('9007199254740993'), custom)).toEqual([])
    Object.assign(task.meta, { field, missing, same })
  }
})
it('keeps logged issues on the owning IDE under a declared custom alphabet', () => {
  const rawPayload = message('S03', [...plan.filter((s) => !method.includes(s)), ...obs], true).raw_payload
  expect(tokenizeEdifact(rawPayload).una.dataElementSeparator).toBe(';')
  expect(
    utiltsRegisterKontroll({ rawPayload, messageCode: 'S03', at })
      .loggade.filter((m) => m.falt === '254')
      .map((m) => m.transaktion),
  ).toEqual(['OWN'])
})
it('does not infer a product from ambiguous, malformed or observation-only PIA', () => {
  const bare = plan.filter((s) => s !== ddk && s !== l915)
  for (const custom of [true, false]) {
    for (const body of [
      [...bare, ...obs, l915],
      [...bare, l915, m350, ...obs],
      [...bare, l915.replace(':PC:', ':OT:'), ...obs],
    ]) {
      expect(logged(body, '262', custom)).toEqual([])
    }
  }
})
it('reads C889/7110 per observation on E31 and ignores empty counts', () => {
  const check = (a: string[], b: string[]) =>
    utiltsRegisterKontroll({
      rawPayload: [
        'UNH+1+UTILTS:D:02B:UN:E5SE5A',
        'BGM+E31::260+DOC+9+AB',
        'IDE+24+E31A',
        ...a,
        'SEQ++1',
        'QTY+136:100',
        ...b,
        'UNT+10+1',
        '',
      ].join("'"),
      messageCode: 'E31',
      at,
    }).loggade.filter((m) => m.falt === '507b')
  expect(check(count('10'), count('12'))).toEqual([])
  expect(check(count('10'), [...count('12'), 'SEQ++2', 'QTY+136:200', ...count('10')])).toEqual([
    expect.objectContaining({ transaktion: 'E31A', varde: 'LIKA_507A:OK' }),
  ])
  expect(check(count('10'), count(''))).toEqual([])
  expect(check(count(''), count('12'))).toEqual([
    expect.objectContaining({ transaktion: 'E31A', varde: 'UTAN_507A:OK' }),
  ])
  expect(check(['CCI+++Z01:SVK:260', 'CAV+10'], count('10'))).toEqual([
    expect.objectContaining({ transaktion: 'E31A', varde: 'UTAN_507A:OK' }),
  ])
})
it('limits the metering point used by E10 to the S02 header', () => {
  const check = (body: string[]) =>
    utiltsRegisterKontroll({
      rawPayload: message('S02', body, true).raw_payload,
      messageCode: 'S02',
      at,
      anlaggningar: new Map([['735999260731000007', false]]),
    }).loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-E10-OKAND')
  expect(check([...single, ...obs])).toEqual([expect.objectContaining({ transaktion: 'OWN', varde: 'OKAND' })])
  expect(check([...single.slice(1), ...obs, point])).toEqual([])
})
for (const code of ['S02', 'S03'] as const) {
  it('checks late LOC on ' + code, ({ task }) => {
    const without = (code === 'S02' ? single : plan).filter((s) => s !== area)
    const late = run(code, [...without, ...obs, area])
    Object.assign(task.meta, {
      issues: late.validation.issues.map((i) => [i.aperakFieldCode, i.referenceNumber, i.code]),
      states: late.transactionDispositions.map((d) => d.disposition),
    })
    expect(late.validation.issues).toContainEqual(expect.objectContaining({ code: 'UNSM_MESSAGE_STRUCTURE_INVALID' }))
    expect(late.transactionDispositions.map((d) => d.disposition)).toEqual(['syntax_rejected', 'syntax_rejected'])
  })
}
