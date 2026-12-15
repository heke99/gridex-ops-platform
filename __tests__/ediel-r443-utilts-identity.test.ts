import { expect, it } from 'vitest'
import {
  buildE74Request,
  matchE74DataResponse,
  parseE74,
  type E74RequestInput,
  type E74TransactionInput,
} from '@/lib/ediel/utilts/e74Request'
// U25 pp63–64. Reuse the V34 S03 and E31 exchange examples from e74-request.test.ts.
const NOV = new Date('2026-10-31T23:00:00Z')
const DEC = new Date('2026-11-30T23:00:00Z')
const NOV2 = new Date('2026-11-01T23:00:00Z')

const s03Tx: E74TransactionInput = {
  transactionId: 'V34-REQUEST-1',
  product: 'L915',
  reason: 'Z01',
  gridArea: 'ZZQ',
  balanceResponsible: '88001',
  supplier: '88002',
  installationType: 'E17',
  periodStart: NOV,
  periodEnd: DEC,
}

function input(overrides: Partial<E74RequestInput> = {}): E74RequestInput {
  return {
    senderRole: 'DDQ',
    receiverRole: 'DEA',
    bilateralBasis: { verified: true, agreementId: 'AGR-1' },
    requestedType: 'S03',
    phase: 'E04',
    legalSenderEdielId: '12345',
    legalReceiverEdielId: '54321',
    transportSender: '12345',
    transportReceiver: '54321',
    interchangeReference: 'ICR1',
    messageReference: '1',
    documentId: 'V34-REQUEST',
    createdAt: new Date('2026-12-10T09:30:00Z'),
    now: new Date('2026-12-10T09:31:00Z'),
    environment: 'test',
    transactions: [s03Tx],
    ...overrides,
  }
}
const exchange: E74TransactionInput = {
  transactionId: 'V34-REQUEST-1',
  product: 'L120Q',
  reason: 'E44',
  gridAreaOut: 'ZZX',
  gridAreaIn: 'ZZY',
  installationType: 'E20',
  periodStart: NOV,
  periodEnd: NOV2,
}
function build(isExchange: boolean, changes: Partial<E74TransactionInput> = {}) {
  const tx = { ...(isExchange ? exchange : s03Tx), ...changes }
  return buildE74Request(
    input({ ...(isExchange ? { requestedType: 'E31', phase: 'E02' } : {}), transactions: [tx] }),
  ).businessSegments.slice(7)
}
const cases = [
  ['063-1-06', '260a', 'gridArea', 'ZZQ', 'LOC+239+ZZQ:SVK:260', false, '260a_required', 'exchange_forbids_260a'],
  [
    '063-1-07',
    '260b',
    'gridAreaOut',
    'ZZX',
    'LOC+232+ZZX:SVK:260',
    true,
    'exchange_requires_260b_and_260c',
    '260b_260c_not_applicable',
  ],
  [
    '063-1-08',
    '260c',
    'gridAreaIn',
    'ZZY',
    'LOC+233+ZZY:SVK:260',
    true,
    'exchange_requires_260b_and_260c',
    '260b_260c_not_applicable',
  ],
  [
    '064-1-04',
    '262',
    'balanceResponsible',
    '88001',
    'NAD+DDK+88001:SVK:260',
    false,
    '262_required',
    '262_not_applicable',
  ],
  ['064-1-05', '510', 'supplier', '88002', 'NAD+DDQ+88002:SVK:260', false, '510_required', '510_not_applicable'],
] as const
it.for(
  cases.map(([key, field, prop, value, segment, on, missing, extra]) => ({
    id: 'FK-U-F-' + key + '/E74',
    field,
    prop,
    value,
    segment,
    on,
    missing,
    extra,
  })),
)('$id', ({ field, prop, value, segment, on, missing, extra }, { task }) => {
  expect(build(on).filter((s) => s === segment)).toEqual([segment])
  expect(build(!on).some((s) => s.startsWith(segment.split('+').slice(0, 2).join('+') + '+'))).toBe(false)
  expect(() => build(on, { [prop]: undefined })).toThrow('utilts_e74_' + missing)
  expect(() => build(!on, { [prop]: value })).toThrow('utilts_e74_' + extra)
  Object.assign(task.meta, { field, segment, onProduct: on ? 'L120Q' : 'L915', missing, extra })
})

// U25 pp64–65, 86, 88–89, 126–127. Only the request needs these pairs.
// A data reply has its own document and IDE, with reversed legal parties.
const reply = parseE74(
  "UNB+UNOC:3+54321:ZZ+12345:ZZ+261211:1000+R2++23-DDQ-S03-S'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+S03:SVK:260+NEW-DOC+9+AB'" +
    "NAD+MS+54321:SVK:260'NAD+MR+12345:SVK:260'IDE+24+NEW-IDE'LOC+239+ZZQ:SVK:260'NAD+DDQ+88002:SVK:260'NAD+DDK+88001:SVK:260'" +
    "PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'DTM+324:202611010000202612010000:719'UNT+11+1'UNZ+1+R2'",
)
const mandatory = [
  ['064-1-13', '503', 'requestedType', 'RFF+S03', 'RFF+E31', 'S03', 'E31'],
  ['064-1-14', '254', 'settlementMethod', "CCI+++E02::260'CAV+E01::260", "CCI+++E02::260'CAV+E02::260", 'E01', 'E02'],
  ['065-1-04', '513', 'installationType', "CCI+++E12::260'CAV+E17::260", "CCI+++E12::260'CAV+E20::260", 'E17', 'E20'],
] as const
it.for(
  mandatory.map(([key, field, property, segment, other, value, exchangeValue]) => ({
    id: 'FK-U-F-' + key + '/E74',
    field,
    property,
    segment,
    other,
    value,
    exchangeValue,
  })),
)('$id', ({ field, property, segment, other, value, exchangeValue }, { task }) => {
  const own = buildE74Request(input()).payload
  const alternate = buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [exchange] })).payload
  expect(own.split(segment)).toHaveLength(2)
  expect(alternate.split(other)).toHaveLength(2)
  expect(parseE74(own).transactions[0][property]).toBe(value)
  expect(parseE74(alternate).transactions[0]).toMatchObject({ [property]: exchangeValue, ambiguous: false })
  expect(matchE74DataResponse(parseE74(own), reply).satisfied).toBe(true)
  const mutations = [
    '',
    other,
    segment + "'" + segment,
    other + "'" + segment,
    segment + '+EXTRA',
    ...(field === '503'
      ? ['RFF+S03:OTHER']
      : [
          segment.replace('+++', '+BAD++'),
          segment.replace('+++', '++BAD+'),
          segment.replace('::260', '::9'),
          segment.replace('::260', ':SVK:260'),
          segment.replace(/::260$/, '::9'),
          segment.replace(/::260$/, ':SVK:260'),
          segment.replace(/CAV\+E../, 'CAV+BAD'),
          segment.replace("'CAV", "'LOC+239+ZZQ:SVK:260'CAV"),
          segment + "'" + segment.split("'")[1],
        ]),
  ]
  for (const mutation of mutations) {
    const changed = parseE74(own.replace(segment + "'", mutation ? mutation + "'" : ''))
    expect(matchE74DataResponse(changed, reply).satisfied, mutation || 'missing ' + field).toBe(false)
  }
  const two = buildE74Request(input({ transactions: [s03Tx, { ...s03Tx, transactionId: 'SECOND' }] })).payload
  const partial = parseE74(two.replace(segment + "'", ''))
  expect(partial.transactions[0][property]).toBeNull()
  expect(partial.transactions[1]).toMatchObject({ [property]: value, ambiguous: false })
  Object.assign(task.meta, { field, segment, other, value, exchangeValue, mutations })
})

it('matches only supported own E74 installation types and settlement methods', () => {
  const own = buildE74Request(input()).payload
  for (const type of ['E18', 'E19', 'E20']) {
    expect(matchE74DataResponse(parseE74(own.replace('CAV+E17', 'CAV+' + type)), reply).satisfied).toBe(false)
  }
  const built = buildE74Request(input({ requestedType: 'E31', phase: 'E02', transactions: [exchange] })).payload
  const parsed = parseE74(built)
  const data = {
    ...parsed,
    documentName: 'E31',
    legalSender: parsed.legalReceiver,
    legalReceiver: parsed.legalSender,
    documentId: 'REPLY',
    transactions: parsed.transactions.map((tx) => ({
      ...tx,
      transactionId: 'REPLY-1',
      requestedType: null,
      settlementMethod: null,
      installationType: null,
    })),
  }
  expect(matchE74DataResponse(parsed, data).satisfied).toBe(true)
  for (const changed of [built.replace('CAV+E02', 'CAV+E01'), built.replace('CAV+E20', 'CAV+E17')]) {
    expect(matchE74DataResponse(parseE74(changed), data).satisfied).toBe(false)
  }
})
