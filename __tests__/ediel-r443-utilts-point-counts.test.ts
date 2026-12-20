import { expect, it } from 'vitest'
import { pointCountReceiptReview, utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import type { PointCountEvidence } from '@/lib/ediel/utilts/pointCounts'

// U25 pp. 52,57,61,88–89,98–99,126–128, conditions D22/D24.
// Independent TSP20260928 column 31 and example 36.pdf pp.7–8.
const products = {
  L915: 'Z04 U82 Z06 Z58 Z01',
  U915: 'Z04 U82 Z04 Z58 Z01',
  L916: 'Z04 Z83 Z05 Z58 Z01',
  L917: 'Z04 U85 Z06 Z58 Z04',
  U917: 'Z04 U85 Z04 Z58 Z04',
  K120Q: 'Z02 U70 X07 Z54 Z04',
  L120Q: 'Z02 U70 Z07 Z54 Z04',
  '5031': 'Z58 Z51 Z88 Z55 Z01',
  M346Q: 'Z04 Z51 Z02 Z54 Z05',
}
const count = (n: string) => ['CCI+++Z01:SVK:260', 'CAV+:::' + n]
const source = { companyId: 'company-1', environment: 'test', sourceMessageId: 'msg-1' } as const
const at = '2026-11-07T15:08:00Z'
function example(product: keyof typeof products, a: string[], b: string[], extra: string[] = [], lines: string[] = []) {
  const messageCode = ['5031', 'M346Q'].includes(product)
    ? 'S05'
    : product.endsWith('15') || product === 'L916'
      ? 'S03'
      : 'E31'
  const pia =
    'PIA+1+' +
    products[product]
      .split(' ')
      .map((v, i) => v + ':' + ['PC', 'PT', 'OT', 'LOD', 'BAP'][i] + ':SVK:260')
      .join('+')
  const amount = product === '5031' ? 'PRI+CAL:2' : messageCode === 'S03' ? 'QTY+135:1' : 'QTY+136:2'
  const area = product.endsWith('120Q') ? ['LOC+232+AAA:SVK:260', 'LOC+233+BBB:SVK:260'] : ['LOC+239+TES:SVK:260']
  const group = (ref: string, h: string[], obs: string[]) => [
    'IDE+24+' + ref,
    ...area,
    ...lines,
    pia,
    'DTM+324:202610010000202611010000:719',
    ...h,
    'SEQ++1',
    amount,
    ...obs,
  ]
  const body = [
    'UNH+1+UTILTS:D:02B:UN:E5SE5A',
    'BGM+' + messageCode + (messageCode === 'E31' ? '::260' : ':SVK:260') + '+DOC+9+AB',
    'NAD+MS+91100:SVK:260',
    'NAD+MR+21660:SVK:260',
    ...group('OTHER', count('353'), []),
    ...group('OWN', a, [...b, ...extra]),
  ]
  const rawPayload = [...body, 'UNT+' + (body.length + 1) + '+1', ''].join("'")
  const input = { rawPayload, messageCode, at }
  const evidence: PointCountEvidence = {
    ...source,
    rawPayload,
    product,
    transactionIndex: 1,
    transactionId: 'OWN',
    senderIsEsett: false,
    normal: '299',
    observations: product === '5031' ? [] : [{ sequence: '1', actual: '296' }],
  }
  const evaluate = (rows: PointCountEvidence[]) =>
    utiltsRegisterKontroll({ ...input, pointCountReview: { ...source, rows } })
  const check = (patch: Partial<PointCountEvidence> = {}) => evaluate([{ ...evidence, ...patch }]).pointCounts![1]
  return { input, evidence, evaluate, check }
}
for (const [code, productsForCode, idA, idB] of [
  ['E31', ['L917', 'U917'], '057-1-07', '061-1-08'],
  ['S03', ['L915', 'U915'], '052-1-08', '052-1-14'],
  ['S05', ['5031', 'M346Q'], '057-1-07', '061-1-08'],
] as const) {
  it('FK-U-F-' + idA + '/' + code, ({ task }) => {
    const results = []
    for (const product of productsForCode) {
      const needed = code !== 'S05'
      const valid = example(product, needed ? count('0299') : [], needed ? count('296') : [])
      const good = valid.check()
      expect(good.normal).toBe('match')
      expect(example(product, needed ? [] : count('299'), []).check().normal).toBe('mismatch')
      expect(example(product, count('300'), []).check().normal).toBe('mismatch')
      expect(example(product, [...count('299'), ...count('299')], []).check().normal).toBe('invalid')
      expect(valid.check({ senderIsEsett: null }).normal).toBe('unknown')
      expect(example(product, [], []).check({ senderIsEsett: true }).normal).toBe('match')
      expect(example(product, count('299'), []).check({ senderIsEsett: true }).normal).toBe('mismatch')
      if (needed) {
        expect(valid.check({ normal: null }).normal).toBe('unknown')
        expect(example(product, count('2'), []).check({ normal: ['A', 'B', 'A'] }).normal).toBe('match')
      }
      results.push(good)
    }
    Object.assign(task.meta, { field: '507a', results })
  })
  it('FK-U-F-' + idB + '/' + code, ({ task }) => {
    const results = []
    for (const product of productsForCode) {
      const needed = code !== 'S05'
      const valid = example(product, needed ? count('299') : [], needed ? count('296') : []).check()
      expect(valid.status).toBe('match')
      const wrong = example(product, needed ? count('299') : [], count('3')).check()
      expect(wrong.status).toBe('mismatch')
      if (needed) {
        for (const detail of [[], count('299'), count('0')])
          expect(example(product, count('299'), detail).check().status).toBe('mismatch')
        expect(
          example(product, count('299'), []).check({ observations: [{ sequence: '1', actual: '0299' }] }).status,
        ).toBe('match')
        expect(
          example(product, count('299'), count('296')).check({ observations: [{ sequence: '1', actual: null }] })
            .status,
        ).toBe('unknown')
        expect(example(product, count('299'), [...count('296'), ...count('296')]).check().status).toBe('invalid')
        expect(example(product, [], count('296')).check().status).toBe('mismatch')
      }
      results.push({ valid, wrong })
    }
    Object.assign(task.meta, { field: '507b', results })
  })
}
it('keeps malformed C889 values out of the comparison and register log', () => {
  for (const cav of [
    'CAV+A:::299',
    'CAV+:::',
    'CAV+:::NULL',
    'CAV+:::-1',
    'CAV+:::1.0',
    'CAV+::: 299',
    'CAV+:::299 ',
    'CAV+:::299:2',
    'CAV+:::' + '0'.repeat(33) + '299',
  ]) {
    const t = example('L915', count('299'), ['CCI+++Z01:SVK:260', cav])
    expect(
      utiltsRegisterKontroll(t.input).loggade.filter((r) => r.falt === '507b'),
      cav,
    ).toEqual([])
    expect(t.check().status, cav).toBe('invalid')
  }
})
it('uses a matching pre-bound snapshot only and never changes acknowledgements', () => {
  const { evaluate, evidence, check, input } = example('L915', count('299'), count('296'))
  for (const patch of [
    { companyId: 'x' },
    { environment: 'production' as const },
    { sourceMessageId: 'x' },
    { rawPayload: 'other' },
    { product: 'U915' },
    { transactionId: 'OTHER' },
    { transactionIndex: 0 },
    { observations: [{ sequence: '2', actual: '296' }] },
  ])
    expect(check(patch).status).toBe('unknown')
  expect(evaluate([evidence, evidence]).pointCounts![1].status).toBe('unknown')
  const { pointCounts, ...rest } = evaluate([evidence])
  expect(pointCounts!.map((r) => r.status)).toEqual(['unknown', 'match'])
  expect(rest).toEqual(utiltsRegisterKontroll(input))
})
it('compares exact numbers per physical observation without moving 507b across quantities', () => {
  const a = '9007199254740992',
    b = '9007199254740993'
  for (const [normal, actual, detail] of [
    ['0', '2', '2'],
    ['2', '0', '0'],
    ['0', '000', ''],
    [a, b, b],
  ]) {
    const t = example('L915', count(normal), detail ? count(detail) : [])
    expect(t.check({ normal, observations: [{ sequence: '1', actual }] }).status).toBe('match')
  }
  const obs = [
    { sequence: '1', actual: '296' },
    { sequence: '2', actual: '299' },
  ]
  const seq = ['SEQ++2', 'QTY+136:1']
  expect(example('U917', count('299'), count('296'), seq).check({ observations: obs }).status).toBe('match')
  expect(example('U917', count('299'), [], [...seq, ...count('296')]).check({ observations: obs }).status).toBe(
    'mismatch',
  )
  for (const boundary of ['QTY+220:1', 'PRI+CAL:1', 'MOA+9:1', 'SEQ++2']) {
    expect(example('U917', count('299'), [boundary, ...count('296')]).check().status).toBe('mismatch')
  }
})
it('omits 507b on high resolution aggregates and both counts on L916', () => {
  for (const p of ['K120Q', 'L120Q'] as const) {
    expect(example(p, count('299'), []).check().status).toBe('match')
    expect(example(p, [], []).check().status).toBe('mismatch')
    expect(example(p, count('299'), count('296')).check().status).toBe('mismatch')
  }
  expect(example('L916', [], []).check().status).toBe('match')
  expect(example('L916', count('299'), count('296')).check().status).toBe('mismatch')
})
it('rejects repeated CAV, malformed Z01 and a displaced quality group in the independent comparison', () => {
  for (const header of [
    [...count('299'), 'CAV+:::299'],
    ['CCI+++Z01:SVK:260', 'STS+8+56', 'CAV+:::299'],
    ['CCI+++Z01:OTHER:260', 'CAV+:::299'],
    ['CCI+++Z01', 'CAV+299'],
  ]) {
    expect(example('L915', header, count('296')).check().status).toBe('invalid')
  }
  const { input, evidence } = example('L915', count('299'), count('296'))
  for (const rawPayload of [
    input.rawPayload.replace('BGM+S03', 'BGM+E31'),
    input.rawPayload.replace('IDE+24+OWN', 'IDE+24+'),
    input.rawPayload + input.rawPayload,
  ]) {
    const result = utiltsRegisterKontroll({
      ...input,
      rawPayload,
      pointCountReview: { ...source, rows: [{ ...evidence, rawPayload }] },
    })
    expect(result.pointCounts![1].status).toBe('unknown')
  }
})
it('does not approve 507b without a single, different wire default', () => {
  for (const a of [[], count('0296'), [...count('299'), ...count('299')]]) {
    const row = example('L915', a, count('296')).check()
    expect(row.observations[0].status).toBe('mismatch')
  }
})
it('never treats an unreadable 7110 as an absent default in the register', () => {
  for (const n of ['299 ', ' 299', '-299', 'NULL', '9'.repeat(36)]) {
    const { input } = example('L915', count(n), count('296'))
    expect(utiltsRegisterKontroll(input).loggade.filter((r) => r.falt === '507b')).toEqual([])
  }
})
it('requires a single matching UTILTS message containing the transaction', () => {
  const { input, evidence } = example('L915', count('299'), count('296'))
  const raw = input.rawPayload
  for (const rawPayload of [
    raw.replace(/UNT[^']*'/, '').replace('IDE+24+OWN', "UNT+10+1'IDE+24+OWN"),
    raw.replace('UTILTS:', 'PRODAT:'),
    raw.replace(/UNT[^']*'/, "UNT+22+2'"),
    raw.replace(/BGM[^']*'/, '').replace('IDE+24+OWN', "BGM+S03:SVK:260+DOC+9+AB'IDE+24+OWN"),
  ]) {
    const result = utiltsRegisterKontroll({
      ...input,
      rawPayload,
      pointCountReview: { ...source, rows: [{ ...evidence, rawPayload }] },
    })
    expect(result.pointCounts![1].status).toBe('unknown')
  }
})
it('does not certify October count evidence in the previous guide period', () => {
  const { input, evidence } = example('L915', count('299'), count('296'))
  for (const [at, rawPayload] of [
    ['2026-09-29T11:00:00Z', input.rawPayload],
    [input.at, input.rawPayload.replace('E5SE5A', 'E5SE4A')],
  ]) {
    const result = utiltsRegisterKontroll({
      ...input,
      at,
      rawPayload,
      pointCountReview: { ...source, rows: [{ ...evidence, rawPayload }] },
    })
    expect(result.pointCounts?.[1]?.status).not.toBe('match')
  }
})

it.each(['IDE+24+OWN:EXTRA', 'IDE+24+OWN ', 'IDE+24:X+OWN', 'IDE+24+OWN+EXTRA'])(
  'does not bind a malformed IDE to the first component of %s', ide => {
    const { input, evidence } = example('L915', count('299'), count('296'))
    const rawPayload = input.rawPayload.replace('IDE+24+OWN', ide)
    const result = utiltsRegisterKontroll({
      ...input, rawPayload, pointCountReview: { ...source, rows: [{ ...evidence, rawPayload }] },
    })
    expect(result.pointCounts![1].status).toBe('unknown')
  },
)
it.each(['QTY+135:1', 'MOA+9:1', 'PRI+CAL:2'])('does not use a count after orphan %s as the default', segment => {
  const misplaced = example('L915', [segment, ...count('299')], count('296'))
  expect(misplaced.check().status).toBe('invalid')
  const same = example('L915', [segment, ...count('299')], count('299'))
  expect(utiltsRegisterKontroll(same.input).loggade.filter(row => row.falt === '507b')).toEqual([])
})

it.each([['L915', '23-DDQ-S03-S'], ['L917', '23-DDQ-E31-S']] as const)(
  'reports only the owning physical counts for %s without claiming external confirmation', (product, applicationReference) => {
    const { input } = example(product, count('299'), count('296'))
    const rawPayload = "UNB+UNOC:3+91100+21660+261107:1508+X++" + applicationReference + "'" + input.rawPayload + "UNZ+1+X'"
    const params = { ...input, rawPayload, applicationReference, selectedGuideRevision: '25-A-5', registered: ['OWN'] }
    expect(pointCountReceiptReview(params)).toEqual([
      { transactionIndex: 1, defaultPresent: true, overrides: 1, wire: 'consistent', comparison: 'unknown' },
    ])
    for (const patch of [
      { registered: [] }, { registered: ['OWN', 'OWN'] }, { selectedGuideRevision: '25-A-4' },
      { applicationReference: 'other' }, { rawPayload: rawPayload.replace('IDE+24+OTHER', 'IDE+24+OWN') },
      { rawPayload: rawPayload.replace('IDE+24+OWN', 'IDE+24+OWN:EXTRA') },
    ]) expect(pointCountReceiptReview({ ...params, ...patch })).toBeUndefined()
    for (const [value, wire] of [['0299', 'inconsistent'], ['NULL', 'invalid']]) {
      const report = pointCountReceiptReview({ ...params, rawPayload: rawPayload.replace(':::296', ':::' + value) })
      expect(report).toMatchObject([{ transactionIndex: 1, wire, comparison: 'unknown' }])
    }
  },
)

it.each([['M346Q', '23-DDQ-S05-A05'], ['5031', '23-DDQ-S05-A06']] as const)(
  'reports S05 wire counts only for the matching product and %s process', (product, applicationReference) => {
    const line = 'LIN+++8716867000030:::9'
    const receipt = (ref: string, lines = [line]) => {
      const { input } = example(product, [], [], [], lines)
      return pointCountReceiptReview({
        ...input, rawPayload: "UNB+UNOC:3+91100+21660+261107:1508+X++" + ref + "'" + input.rawPayload + "UNZ+1+X'",
        applicationReference: ref, selectedGuideRevision: '25-A-5', registered: ['OWN'],
      })
    }
    expect(receipt(applicationReference)).toEqual([
      { transactionIndex: 1, defaultPresent: false, overrides: 0, wire: 'absent', comparison: 'unknown' },
    ])
    for (const invalid of [[], [line, line], ['LIN+++8716867000047:::9']])
      expect(receipt(applicationReference, invalid)).toBeUndefined()
    expect(receipt(product === '5031' ? '23-DDQ-S05-A05' : '23-DDQ-S05-A06')).toBeUndefined()
  },
)
