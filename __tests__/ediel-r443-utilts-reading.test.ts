import { expect, it, vi } from 'vitest'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { utiltsPrecisionFunctionalIssues, utiltsDecimalGuideIssues } from '@/lib/ediel/utilts/quantityPrecision'
import { parseE66Observations } from '@/lib/ediel/utilts/e66'
import { qualifyUtiltsFixtureSource } from './helpers/utiltsFinalValidationFixture'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import {
  buildUtiltsTransactionPersistencePayload,
  prepareUtiltsPersistenceRpcArguments,
} from '@/lib/ediel/utilts/transactionPersistence'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// U25 pp.36–38,59–60,95–99,127–128. D43, D47 and D48. Physical fields only.
// Billing, bilateral authority and comparison to trusted register inventory are separate.
const at = '2026-10-21T11:00:00Z'
const tx = 'GRIDEX2607E66001'
const base = observationHandoffMessage('2026-10-21').raw_payload!
const date = 'DTM+597:202607010000:203'
const future = 'DTM+597:202612010000:203'
const reader = "CCI+++E22::260'CAV+E27::260"
const peak = "CCI+++E07::260'CAV+E12::260"
const sequence = "SEQ++1'RFF+AES:101'RFF+MG:M1'"
function body(detail: string, power = false) {
  const wire = recountEdifactUnt(
    base.slice(0, base.indexOf('SEQ++1')) + detail + "'" + base.slice(base.indexOf('UNT+')),
  )
  return power ? wire.replace('8716867000030', '8716867000016').replace('++KWH', '++KWT') : wire
}
function run(rawPayload: string, code = 'E66') {
  return utiltsRegisterKontroll({ at, mottagenAt: at, rawPayload, messageCode: code })
}
const results = (raw: string) => run(raw).e66Readings!
const reading = (n = '0', d = date, c = reader) => body(sequence + ['QTY+220:' + n, d, c].filter(Boolean).join("'"))
const demand = (v = '42:100', d = '', c = peak) => body("SEQ++1'" + ['QTY+' + v, d, c].filter(Boolean).join("'"), true)
for (const [field, qual] of [
  ['530a', '220'],
  ['530b', '42'],
] as const) {
  it('binds ' + field + ' only to its own QTY, date format and unique timezone', () => {
    const logged = (raw: string) => run(raw).loggade.filter((x) => x.falt === field)
    const wire = (child: string) => body("SEQ++1'QTY+" + qual + ":5'" + child, qual === '42')
    const positive = wire(future)
    expect(logged(positive)).toEqual([expect.objectContaining({ transaktion: tx })])
    for (const malformed of [
      wire("PRI+CAL:1'" + future),
      wire("MOA+9:10'" + future),
      wire("SEQ++2'" + future),
      wire("QTY+136:2'" + future),
      wire('DTM+597:202611010000202612010000:719'),
      wire(future + ':1'),

      positive.replace("DTM+735:?+0200:406'", "DTM+735:?+0100:406'DTM+735:?+0200:406'"),
      positive.replace('0200:406', '0200:203'),
    ]) {
      expect(logged(malformed), malformed).toEqual([])
    }
  })
}
it('FK-U-F-059-2-05/E66', ({ task }) => {
  const samples = []
  for (const [qty, origin] of [
    ['0', 'E27'],
    ['000250', 'E26'],
    ['10000', 'E28'],
    ['NULL', 'E27'],
  ]) {
    const raw = reading(qty, date, reader.replace('E27', origin))
    const row = results(raw)[0]
    expect(row).toMatchObject({
      transactionIndex: 0,
      sequence: '1',
      qualifier: '220',
      value: qty === 'NULL' ? null : String(Number(qty)),
      characteristic: origin,
      instant: '2026-06-30T22:00:00.000Z',
      issues: [],
    })
    expect(parseE66Observations(raw)).toEqual([])
    samples.push(row)
  }
  const rollover = base.replace('220:10000', '220:999500').replace('220:11000', '220:000250')
  expect(results(rollover).map((r) => r.issues)).toEqual([[], []])
  expect(parseE66Observations(rollover)).toMatchObject([{ quantity: 500, sourceOrder: 2 }])
  const fraction = reading('1.5')
  expect(results(fraction)[0].issues).toContain('517')
  expect(utiltsPrecisionFunctionalIssues(fraction, new Set([tx]))).toContainEqual(
    expect.objectContaining({ utiltsErrCode: 'E51' }),
  )
  expect(utiltsDecimalGuideIssues(reading(''))).toContainEqual(expect.objectContaining({ aperakFieldCode: '517' }))
  expect(results(fraction.replace('354:1:802', '354:15:806'))[0].issues).toEqual([])
  for (const n of ['', 'BAD', '0:KWH', '9'.repeat(36)]) expect(results(reading(n))[0].issues).toContain('517')
  for (const origin of [
    '',
    peak,
    reader + "'" + reader,
    reader.replace('E27', 'E29'),
    reader.replace('::260', '::9'),
    reader.replace('E27::260', 'E27:SVK:260'),
    reader.replace('CAV+', "RFF+AES:2'CAV+"),
  ])
    expect(results(reading('0', date, origin))[0].issues).toContain('309')
  for (const stamp of ['', date + "'" + date, date.replace('0701', '0230'), date.replace(':203', ':102')])
    expect(results(reading('0', stamp))[0].issues).toContain('530a')
  for (const origin of ['E26', 'E28'])
    expect(results(reading('NULL', date, reader.replace('E27', origin)))[0].issues).toContain('309')
  expect(results(reading('NULL', date, "STS+8+46'" + reader))[0].issues).toContain('520')
  Object.assign(task.meta, { field: '517', samples, rollover: results(rollover) })
})
it('FK-U-F-060-1-08/E66', ({ task }) => {
  const samples = []
  for (const stamp of ['', date]) {
    const raw = demand('42:100', stamp)
    const row = results(raw)[0]
    expect(row).toMatchObject({
      sequence: '1',
      qualifier: '42',
      value: '100',
      characteristic: 'E12',
      issues: [],
      instant: stamp ? '2026-06-30T22:00:00.000Z' : null,
    })
    expect(parseE66Observations(raw)).toEqual([])
    samples.push(row)
  }
  for (const c of [
    '',
    reader,
    peak.replace('E12', 'E17'),
    peak.replace('E07', 'E22'),
    peak.replace('::260', '::9'),
    peak.replace('E12::260', 'E12:SVK:260'),
    peak + "'" + peak,
    peak.replace('CAV+', "STS+8+56'CAV+"),
  ])
    expect(results(demand('42:100', date, c))[0].issues).toContain('259')
  expect(results(demand('42:100', date, "STS+8+56'" + peak))[0].issues).toEqual([])
  expect(results(demand('42:100', date + "'" + date))[0].issues).toContain('530b')
  expect(results(demand('42:NULL'))[0]).toMatchObject({ value: null, issues: [] })
  expect(results(demand('42:BAD'))[0].issues).toContain('521')
  Object.assign(task.meta, { field: '259', samples })
})
it('does not borrow SG12 from the next physical value, observation or transaction', () => {
  for (const boundary of ['QTY+42:1', "SEQ++2'QTY+42:1", "IDE+24+SECOND'SEQ++1'QTY+42:1"]) {
    const pair = results(body("SEQ++1'QTY+42:100'" + boundary + "'" + date + "'" + peak, true))
    expect(pair.map((r) => [r.transactionIndex, r.instant, r.issues])).toEqual([
      [0, null, ['259']],
      [boundary.startsWith('IDE') ? 1 : 0, '2026-06-30T22:00:00.000Z', []],
    ])
  }
  const mixed = results(body(sequence + "QTY+220:0'QTY+220:1'" + date + "'" + reader))
  expect(mixed.map((r) => r.issues)).toEqual([['530a', '309'], []])
  expect(run(base, 'S07').e66Readings).toBeUndefined()
  expect(run(base.replace('E5SE5A', 'E5SE4A')).e66Readings).toBeUndefined()
})
const uid = (n: number) => '56000000-0000-4000-8000-00000000000' + n
function runtimeFor(date: string, first: string, last: string, withReceipt = false) {
  const template = observationHandoffMessage(date, uid(1))
  const raw = template
    .raw_payload!.replace('23-DDQ-E66-S++1', '23-DDQ-E66-T++1++1')
    .replace('220:10000', '220:' + first)
    .replace('220:11000', '220:' + last)
  const message = {
    ...template,
    id: uid(2),
    application_reference: '23-DDQ-E66-T',
    raw_payload: raw,
    customer_id: uid(3),
    site_id: uid(4),
    metering_point_id: uid(5),
  }
  if (withReceipt) qualifyUtiltsFixtureSource(message)
  const policy = resolveCanonicalMessagePolicy(message)!
  return { message, policy, runtime: runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy }) }
}
// Simulated source receipt. No live actor, database or dispatch.
it('keeps register NULL, zero and timestamps apart from the one energy interval', async ({ task }) => {
  const samples = []
  for (const [first, last] of [
    ['0', '500'],
    ['NULL', '500'],
    ['999750', '000250'],
  ]) {
    const { message, runtime, policy } = runtimeFor('2026-10-21', first, last, true)
    expect(policy.guide.guideRevision).toBe('25-A-5')
    expect(runtime.validation.issues.filter((issue) => issue.utiltsErrCode === 'E19')).toEqual([])
    expect(runtime.transactionDispositions[0], JSON.stringify(runtime.validation.issues)).toMatchObject({
      disposition: 'accepted',
    })
    const match = {
      transactionReference: tx,
      externalMeteringPointId: '735999260731000007',
      externalGridAreaId: 'TES',
      customerId: uid(3),
      siteId: uid(4),
      meteringPointId: uid(5),
      gridOwnerId: uid(6),
      matchStatus: 'matched' as const,
    }
    const contracts = await prepareUtiltsConsumptionContracts({
      message,
      runtime,
      policy,
      matches: [match],
      dataRequest: null,
      fallback: { customerId: uid(3), siteId: uid(4), meteringPointId: uid(5), gridOwnerId: uid(6) },
      allowConsumption: true,
    })
    expect(contracts[0].observations).toMatchObject([{ sourceOrdinal: 2, quantity: '500' }])
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'E66',
      transactions: runtime.facts.transactions,
      dispositions: runtime.transactionDispositions,
      rawPayload: message.raw_payload,
      matches: [match],
    })
    const command = prepareUtiltsPersistenceRpcArguments({
      actorUserId: uid(7),
      sourceMessageId: message.id,
      companyId: uid(1),
      environment: 'test',
      messageCode: 'E66',
      rawPayload: message.raw_payload,
      contracts,
      transactions,
    })
    const quantities = command.p_transactions[0].quantities
    expect(quantities).toMatchObject([
      {
        qualifier: '220',
        value: first === 'NULL' ? null : first,
        quality: null,
        readingAt: '2026-06-30T22:00:00.000Z',
      },
      { qualifier: '220', value: String(Number(last)), quality: null, readingAt: '2026-07-31T22:00:00.000Z' },
      { qualifier: '136', value: '500', readingAt: '2026-06-30T22:00:00.000Z' },
    ])
    samples.push(quantities)
  }
  Object.assign(task.meta, { samples })
})
it('retains the October receipt gate without a qualified original receipt', ({ task }) => {
  const { runtime } = runtimeFor('2026-10-21', '0', '500')
  Object.assign(task.meta, { dispositions: runtime.transactionDispositions, issues: runtime.validation.issues })
  expect(runtime.transactionDispositions[0]).toMatchObject({
    disposition: 'internal_review',
    responseType: 'none',
    issueCodes: ['UTILTS_E66_REGISTRATION_RECEIPT_UNAVAILABLE'],
  })
})
it('respects original separators and keeps separate times for two peak values', () => {
  const detail = "SEQ++1'QTY+42:12.5'" + date + "'" + peak + "'SEQ++2'QTY+42:15'DTM+597:202607020000:203'" + peak
  const raw = body(detail, true)
  const custom =
    'UNA*;,! ~' +
    raw
      .slice(9)
      .replaceAll('?+', '@')
      .replaceAll("'", '~')
      .replaceAll('+', ';')
      .replaceAll(':', '*')
      .replaceAll('@', '+')
      .replace('12.5', '12,5')
  expect(results(custom)).toEqual(results(raw))
  expect(results(custom).map(({ value, instant, issues }) => [value, instant, issues])).toEqual([
    ['12.5', '2026-06-30T22:00:00.000Z', []],
    ['15', '2026-07-01T22:00:00.000Z', []],
  ])
  expect(results(custom.replace('CAV;E12**260', 'CAV;E12!*260'))[0].issues).toContain('259')
})
it('keeps S07 register time checks on their physical value without enabling dispatch', () => {
  const check = (d: string) =>
    run(reading('5', d).replaceAll('E66', 'S07'), 'S07').loggade.filter((r) => r.falt === '530a')
  expect(check(future)).toHaveLength(1)
  expect(check("MOA+9:10'" + future)).toEqual([])
})
it('reports a future date but never selects a duplicate as the reading time', () => {
  const raw = reading('5', future + "'" + date)
  expect(run(raw).loggade.filter((r) => r.falt === '530a')).toHaveLength(1)
  expect(results(raw)[0]).toMatchObject({ instant: null, issues: ['530a'] })
})
it('uses the declared offset of this UNH only for 530a', () => {
  const raw = reading('5', 'DTM+597:202610211200:203')
  const first = raw.slice(raw.indexOf('UNH+'), raw.indexOf('UNZ+'))
  const second = first
    .replace(tx, 'SECOND')
    .replace('0200:406', '0000:406')
    .replace('UNH+1+', 'UNH+2+')
    .replace(/UNT\+(\d+)\+1'/, "UNT+$1+2'")
  const logged = (text: string) =>
    run(text)
      .loggade.filter((r) => r.falt === '530a')
      .map((r) => r.transaktion)
  expect(logged(first + second)).toEqual(['SECOND'])
  expect(logged(second + first)).toEqual(['SECOND'])
  expect(logged("DTM+735:?+0000:406'" + second.replace("DTM+735:?+0000:406'", ''))).toEqual([])
})
it('does not pass years outside the supported UTC range to the log evaluator', () => {
  const raw = reading('5', 'DTM+597:999912312359:203').replace('?+0200:406', '-0100:406')
  expect(results(raw)[0]).toMatchObject({ instant: null, issues: ['530a'] })
})

// U 25.A-5 pp.58, 91, 127–129, 134. SG8 references are local to the
// observation. This evidence does not establish a registered meter identity.
function meterReading(n: number, refs: string) {
  return ['SEQ++' + n, refs, 'QTY+220:0', date, reader].filter(Boolean).join("'")
}
for (const role of ['DDQ', 'DGI']) {
  const local = (wire: string) => results(wire.replace('23-DDQ-', '23-' + role + '-').replace('NAD+DDQ', 'NAD+' + role))
  it('FK-U-F-058-1-04/E66 ' + role, ({ task }) => {
    const rows = local(body([
      "SEQ++1'RFF+AES:901'QTY+136:0",
      meterReading(2, "RFF+AES:901'RFF+SE:7312345671234561"),
      meterReading(3, "RFF+MG:M?+B'RFF+AES:902"),
      meterReading(4, 'RFF+AES:901'),
      meterReading(5, "RFF+AES:902'RFF+MG:REPEATED"),
      'IDE+24+SECOND',
      meterReading(1, 'RFF+AES:901'),
    ].join("'")))
    expect(rows.map((r) => [r.transactionIndex, r.sequence, r.meter.registerId, r.meter.status])).toEqual([
      [0, '2', '901', 'present'], [0, '3', '902', 'present'], [0, '4', '901', 'omitted'],
      [0, '5', '902', 'unexpected'], [1, '1', '901', 'missing'],
    ])
    expect(rows[0].meter).toMatchObject({ qualifier: 'SE', value: '7312345671234561' })
    expect(rows[1].meter).toMatchObject({ qualifier: 'MG', value: 'M+B' })
    expect(rows[2].meter.value).toBeNull()
    expect(rows[4].meter.value).toBeNull()
    Object.assign(task.meta, { field: '224', role, observed: rows.map((r) => r.meter.status) })
  })
  it('FK-U-F-060-1-05/E66 ' + role, ({ task }) => {
    const rows = local(body([
      "SEQ++1'QTY+42:NULL", peak,
      "SEQ++2'QTY+42:NULL", date, 'STS+8+46', peak,
      "SEQ++3'QTY+42:0", peak,
      "SEQ++4'QTY+42:BAD", peak,
    ].join("'"), true))
    expect(rows.map((r) => [r.value, r.peakQualityReview, r.issues])).toEqual([
      [null, { value: 'NULL', status: null }, []],
      [null, { value: 'NULL', status: '46' }, []],
      ['0', null, []], [null, null, ['521']],
    ])
    expect(local(reading('NULL'))[0].peakQualityReview).toBeNull()
    expect(local(demand('42:0', '', "STS+8+46'" + peak))[0].issues).toContain('520')
    expect(local(demand('42:NULL', '', "STS+8+46'STS+8+46'" + peak))[0].issues).toContain('520')
    expect(local(demand('42:NULL:KWH'))[0]).toMatchObject({ issues: ['521'], peakQualityReview: null })
    Object.assign(task.meta, { field: '521', role, observed: rows.map((r) => r.peakQualityReview) })
  })
}

it.each([
  ['SE:7300011000017', 'present'],
  ['SE:012345678901234567890123456784', 'present'],
  ['SE:7300011000018', 'invalid_check_digit'],
  ['MG:7300011000018', 'present'],
  ['SE:ABC123', 'unresolved'],
  ['SE:' + '0'.repeat(31), 'invalid'],
  ['MG:' + 'A'.repeat(71), 'invalid'],
  ['MG:', 'invalid'],
  // T 24-A-7 §7.5 and U p.91: the identifier is M, not the unused 1156.
  ['MG:M:EXTRA', 'present'],
  ['MG:M+EXTRA', 'invalid'],
  ["MG:M'RFF+SE:7300011000017", 'invalid'],
])('reviews the local meter reference %s', (reference, expected) => {
  const row = results(body(meterReading(1, "RFF+AES:901'RFF+" + reference)))[0]
  expect(row.meter.status).toBe(expected)
})
it('keeps unresolved registers, misplaced references and peak-only observations separate', () => {
  for (const refs of ['RFF+MG:M', "RFF+AES:1'RFF+AES:2'RFF+MG:M", "RFF+AES:'RFF+MG:M"]) {
    expect(results(body(meterReading(1, refs)))[0].meter.status).toBe('unresolved')
  }
  expect(results(body(meterReading(1, 'RFF+AES:1') + "'RFF+MG:LATE"))[0].meter.status).toBe('invalid')
  expect(results(demand())[0].meter.status).toBe('omitted')
  expect(results(body("SEQ++1'RFF+MG:M'QTY+42:1'" + peak, true))[0].meter.status).toBe('unexpected')
})
it('assigns peak quality only after its own QTY and at most one optional DTM', () => {
  for (const extra of [date + "'" + date, "CCI+++E07::260'CAV+E12::260"]) {
    const row = results(demand('42:NULL', extra, "STS+8+46'" + peak))[0]
    expect(row.peakQualityReview).toEqual({ value: 'NULL', status: null })
    expect(row.issues).toContain('520')
  }
  const adjacent = results(body("SEQ++1'QTY+42:NULL'" + peak + "'QTY+42:NULL'STS+8+46'" + peak, true))
  expect(adjacent.map((r) => r.peakQualityReview?.status)).toEqual([null, '46'])
})
it('does not use a later DTM to bind peak quality across an intervening RFF', () => {
  const row = results(demand('42:NULL', 'RFF+MG:M1', "STS+8+46'" + date + "'" + peak))[0]
  expect(row).toMatchObject({
    peakQualityReview: { value: 'NULL', status: null },
    issues: expect.arrayContaining(['520', '530b']),
  })
})
it('uses a single meter observation per register even if SG11 repeats', () => {
  const multiple = meterReading(1, "RFF+AES:901'RFF+MG:M1") + "'QTY+220:1'" + date + "'" + reader
  const rows = results(body(multiple + "'" + meterReading(2, 'RFF+AES:901')))
  expect(rows.map((r) => r.meter.status)).toEqual(['present', 'present', 'omitted'])
  expect(rows[2].meter.value).toBeNull()
})

// U 25.A-5 pp.90–91. SG8 permits at most two RFFs in the window after SEQ/DTM.
const s07 = (raw: string) =>
  run(raw.replace('BGM+E66', 'BGM+S07').replace('23-DDQ-E66-S', '23-DDQ-S07-S'), 'S07').s07Observations!
it('F224 and F527 do not bind an identity outside the two contiguous SG8 reference slots', () => {
  for (const refs of [
    "RFF+AES:101'RFF+ZZZ:X'RFF+MG:M1",
    "RFF+AES:101'RFF+MG:M1'RFF+ZZZ:X",
    "RFF+ZZZ:X'RFF+MG:M1'RFF+AES:101",
    "RFF+AES:101'DTM+597:202607010000:203'RFF+MG:M1",
    "RFF+MG:M1'DTM+597:202607010000:203'RFF+AES:101",
  ]) {
    const raw = body(meterReading(1, refs) + "'" + meterReading(2, "RFF+MG:M2'RFF+AES:102"))
    for (const rows of [results(raw), s07(raw)]) {
      expect(rows[0].meter.status, refs).not.toBe('present')
      expect(rows[1].meter, refs).toMatchObject({ status: 'present', registerId: '102', value: 'M2' })
    }
    const energy = body("SEQ++1'" + refs + "'QTY+136:2")
    expect(() => parseE66Observations(energy), refs).toThrow('utilts_observation_reference_ambiguous')
  }
})

it('F517 and F527 require a single physical SG5 resolution before using monthly rules', () => {
  const valid = reading('1.5')
  const dtm = "DTM+354:1:802'"
  expect(results(valid)[0].issues).toContain('517')
  expect(s07(valid)[0].registerStatus).toBe('present')
  expect(s07(valid)[0].quantities[0].issues).toContain('517')
  for (const raw of [
    valid.replace(dtm, '').replace('SEQ++1', dtm + 'SEQ++1'),
    valid.replace(dtm, "DTM+354:1:802:EXTRA'"),
    valid.replace(dtm, "DTM+354:1:802+EXTRA'"),
    valid.replace(dtm, dtm + "DTM+354 :15:806'"),
  ]) {
    expect(results(raw)[0].issues, raw).not.toContain('517')
    expect(s07(raw)[0].registerStatus, raw).toBe('unresolved')
    expect(s07(raw)[0].quantities[0].issues, raw).not.toContain('517')
  }
})

it('S07 F516 does not infer a kWh precision rule from F264 after SG7', () => {
  const valid = body("SEQ++1'RFF+AES:101'QTY+136:1.5")
  const mea = "MEA+AAZ++KWH'"
  const late = valid.replace(mea, '').replace('SEQ++1', mea + 'SEQ++1')
  expect(s07(valid)[0].quantities[0].issues).toContain('516')
  expect(s07(late)[0].quantities[0].issues).not.toContain('516')
})

// T §7.5 applies only to unused components of a grammar-qualified receipt.
// Neither an extension nor an additional register can replace the used identity.
for (const role of ['DDQ', 'DGI']) {
  it.each([
    ['AES:101:X', 'MG:M1', 'present'],
    ['AES:101', 'MG:M1:EXTRA', 'present'],
    ['AES:101:1', 'SE:7300011000017:2', 'present'],
    ['AES:101:1', 'SE:7300011000018:2', 'invalid_check_digit'],
  ])('F224 F527 ' + role + ' reviews qualified C506 %s and %s on the first reading', (aes, meter, status) => {
    const raw = base.replace('23-DDQ-', '23-' + role + '-').replace('NAD+DDQ', 'NAD+' + role)
      .replace('RFF+AES:101', 'RFF+' + aes).replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+' + meter)
    expect(validateUnsmGrammar(raw, { direction: 'inbound' })).toMatchObject({ syntaxOk: true, qualification: 'qualified' })
    const rows = results(raw)
    expect(rows[0].meter).toMatchObject({ registerId: '101', value: meter.split(':')[1], status })
    expect(rows[1].meter).toMatchObject({ registerId: '101', value: null, status: 'omitted' })
  })
}

it.each(['MG:M1+EXTRA', 'MG:M1:' + 'X'.repeat(34)])('F224 F527 refuses unqualified C506 data %s in E66 review', (ref) => {
  const raw = base.replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+' + ref)
  expect(validateUnsmGrammar(raw, { direction: 'inbound' }).syntaxOk).toBe(false)
  expect(results(raw)[0].meter.status).toBe('invalid')
})
