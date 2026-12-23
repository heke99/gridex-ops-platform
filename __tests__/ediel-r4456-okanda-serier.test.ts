// r4456: SV.05, SV.06, R5.16
// Actual parsing, rules, canonical decision owner, qualification, persistence input,
// ACK selection and control-tower query run. Tables and RPC are an in-memory model.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'
import { receivedUtiltsOwnerFixture, resetUtiltsCanonicalOwnerIo, utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import { createUtiltsFinalValidationIo, currentUtiltsActorQuery, qualifyUtiltsFixtureSource, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>, broken: new Set<string>(),
  get: vi.fn(), update: vi.fn(), ack: vi.fn(), rpc: vi.fn(), from: vi.fn(), meter: vi.fn(), bill: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({
  getEdielMessageById: io.get, updateEdielMessageStatus: io.update,
  // The stored row's key is proven against the actual writer further down.
  createEdielMessageEvent: async (event: Row) => {
    const message = await io.get(event.edielMessageId)
    if (event.onceKey !== undefined && event.eventCompanyId !== message.company_id) throw new Error('Invalid Ediel message event scope')
    const id = event.onceKey ? JSON.stringify([message.company_id, message.id, event.onceKey]) : `event-${io.tables.ediel_message_events.length + 1}`
    const old = io.tables.ediel_message_events.find(row => row.id === id)
    if (old) return old
    const row = { id, company_id: message.company_id,
      ediel_message_id: event.edielMessageId, event_type: event.eventType, event_status: event.eventStatus,
      message: event.message, payload: event.payload, created_at: '2026-11-07T15:10:00Z' }
    io.tables.ediel_message_events.push(row)
    return row
  },
  listEdielMessageEvents: async (id: string, company: string) => io.tables.ediel_message_events
    .filter(row => row.ediel_message_id === id && row.company_id === company),
  listCanonicalDuplicateBlockEvents: async () => [], listCanonicalAckConflictEvents: async () => [],
  linkEdielMessage: vi.fn(), listEdielTestRuns: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/flows/shared', () => ({ ensureActorUserId: (id: string) => id }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: io.meter }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: io.bill, findOpenOutboundBySource: vi.fn(), syncGridOwnerDataRequestReceivedFromEdiel: vi.fn() }))

const RECEIVED = '2026-11-07T15:10:00Z'
const SENDER = '91100'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const BRP = '55555555-5555-4555-8555-555555555501'

// Fields 511a-511e of the product list: 5031, M346Q, L359 and L562Q (listed for S01 only), L917, L633Q and M908.
const PIA = {
  '5031': ['Z58', 'Z51', 'Z88', 'Z55', 'Z01'], M346Q: ['Z04', 'Z51', 'Z02', 'Z54', 'Z05'], L359: ['Z04', 'U46', 'Z02', 'Z58', 'Z05'],
  L562Q: ['Z04', 'U90', 'Z04', 'Z54', 'Z05'],
  L917: ['Z04', 'U85', 'Z06', 'Z58', 'Z04'], L918: ['Z04', 'Z86', 'Z05', 'Z58', 'Z04'], U917: ['Z04', 'U85', 'Z04', 'Z58', 'Z04'], S398: ['Z54', 'Z69', 'X17', 'Z55', 'Z05'], U918: ['Z04', 'Z86', 'Z04', 'Z58', 'Z04'], L633Q: ['Z01', 'U65', 'Z06', 'Z54', 'Z04'], M908: ['Z04', 'Z79', 'Z04', 'Z55', 'Z04'],
  S195: ['Z51', 'Z24', 'Z14', 'Z55', 'Z05'],
  // Not in the product list at all.
  OKAND: ['Z04', 'X99', 'Z02', 'Z58', 'Z05'],
} as const
type Product = keyof typeof PIA
const pia = (product: Product) => 'PIA+1+' + PIA[product].map((code, i) => `${code}:${['PC', 'PT', 'OT', 'LOD', 'BAP'][i]}:SVK:260`).join('+')
const QUARTER = { period: 'DTM+324:202610010000202610010015:719', resolution: 'DTM+354:15:806' }
const DAY = { period: 'DTM+324:202610010000202610020000:719', resolution: 'DTM+354:1:804' }
const HOUR = { period: 'DTM+324:202610010000202610010100:719', resolution: 'DTM+354:60:806' }
const MONTH = { period: 'DTM+324:202610010000202611010000:719', resolution: 'DTM+354:1:802' }
type Resolution = typeof MONTH

function s05(id: string, product: Product, r: Resolution = product === '5031' || product === 'S195' ? HOUR : product.endsWith('Q') ? QUARTER : MONTH) {
  return ['IDE+24+' + id, 'LOC+239+TES:SVK:260', 'LIN+++8716867000030:::9', pia(product), r.period, 'DTM+368:202611010130:203', r.resolution,
    r === MONTH ? 'STS+7++E43::260' : 'STS+7++E44::260', 'MEA+AAZ++KWH', 'CCI+++E02::260', r === MONTH ? 'CAV+E01::260' : 'CAV+E02::260', 'SEQ++1',
    ...(product === '5031' ? ['PRI+CAL:1.123456', 'CUX+2:SEK'] : ['QTY+136:2'])]
}
function e31(id: string, product: Product, r: Resolution) {
  const month = r === MONTH
  return ['IDE+24+' + id, 'LOC+239+TES:SVK:260', 'NAD+DDK+77777:SVK:260', 'NAD+DDQ+21660:SVK:260', 'LIN+++8716867000030:::9', pia(product),
    r.period, r.resolution, 'DTM+368:202611010000:203', month ? 'STS+7++E43::260' : 'STS+7++E44::260', 'MEA+AAZ++KWH',
    'CCI+++E02::260', month ? 'CAV+E01::260' : 'CAV+E02::260', 'CCI+++E12::260', 'CAV+E17::260', 'SEQ++1', 'QTY+136:-12']
}
let ordinal = 0
function receipt(code: 'S05' | 'E31', app: string, transactions: string[][], options: { role?: string; company?: string; environment?: 'test' | 'production' } = {}) {
  const environment = options.environment ?? 'test'
  const raw = EdifactEnvelopeCodec.encode({
    sender: SENDER, receiver: '21660', interchangeReference: `R4456${++ordinal}`, applicationReference: app,
    acknowledgementRequest: false, environment, createdAt: new Date('2026-11-07T15:07:00Z'),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      `BGM+${code}:${code === 'S05' ? 'SVK' : ''}:260+DOC${ordinal}+9+AB`, 'DTM+137:202611071603:203', 'DTM+735:?+0100:406',
      `MKS+23+${code === 'S05' ? 'E03' : 'E02'}::260`, `NAD+MS+${SENDER}:SVK:260`, 'NAD+MR+21660:SVK:260', 'NAD+' + (options.role ?? 'DDQ'),
      ...transactions.flat(),
    ] }],
  })
  const row = receivedUtiltsOwnerFixture({
    ...observationHandoffMessage('2026-11-07'), message_code: code, application_reference: app, environment,
    test_flag: environment === 'test' ? 1 : 0, message_received_at: RECEIVED, validation_report: {},
    customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: '00000000-0000-4000-8000-000000000003', sender_ediel_id: SENDER, receiver_ediel_id: '21660', raw_payload: raw,
  } as EdielMessageRow)
  row.id = `22222222-2222-4222-8222-${String(ordinal).padStart(12, '0')}`
  row.company_id = options.company ?? utiltsOwnerCompany
  const context = (row.execution_context_snapshot as { receivedUtiltsContext: Row }).receivedUtiltsContext
  context.sourceMessageId = row.id
  context.companyId = row.company_id
  const message = qualifyUtiltsFixtureSource(row)
  io.get.mockResolvedValue(message)
  return message
}
const agreement = (over: Row = {}): Row => ({
  id: 'a1', company_id: utiltsOwnerCompany, environment: 'test', counterparty_actor_id: BRP, capability_code: 'utilts_s05', is_enabled: true,
  terms: { productCodes: ['L359'] }, valid_from: '2026-10-01T00:00:00+00:00', valid_to: null, source_reference: 'signed', ...over,
})

function table(name: string) {
  const filters: ((row: Row) => boolean)[] = []
  const answer = () => io.broken.has(name) ? { data: null, error: { message: 'unavailable' }, count: null }
    : { data: structuredClone((io.tables[name] ?? []).filter(row => filters.every(f => f(row)))), error: null, count: (io.tables[name] ?? []).filter(row => filters.every(f => f(row))).length }
  const q = {
    select: () => q, order: () => q, limit: () => q, range: () => q, gte: () => q, lte: () => q, not: () => q, or: () => q, ilike: () => q, abortSignal: () => q,
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return q },
    neq: (key: string, value: unknown) => { filters.push(row => row[key] !== value); return q },
    is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return q },
    in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return q },
    maybeSingle: async () => { const a = answer(); return { ...a, data: a.data?.[0] ?? null } },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject),
  }
  return q
}

beforeEach(() => {
  vi.clearAllMocks(); resetUtiltsCanonicalOwnerIo(); io.broken.clear()
  io.tables = {
    platform_actor_identifiers: [{ actor_id: BRP, identifier_type: 'EdielId', identifier_value: SENDER, is_verified: true, valid_from: '2020-01-01', valid_to: null }],
    tenant_bilateral_agreements: [], ediel_ack_transaction_results: [], ediel_message_events: [], ediel_messages: [],
  }
  io.update.mockImplementation(async ({ validationReport }) => { (await io.get()).validation_report = validationReport; return null })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: 'ack-' + ackFamily }))
  io.from.mockImplementation((name: string) => currentUtiltsActorQuery(name) ?? table(name))
  const canonical = createUtiltsFinalValidationIo()
  io.rpc.mockImplementation((name: string, args: Row) => {
    const own = canonical(name, args)
    if (own) return own
    if (name === 'gridex_finalize_utilts_transaction_ack_v1') return Promise.resolve({ data: { status: 'finalized', responseMessageId: args.p_response_message_id }, error: null, status: 200 })
    if (name !== 'gridex_persist_utilts_consumption_v1') return Promise.resolve({ data: null, error: { message: 'unavailable' } })
    // A small model of the answers only: a committed answer cannot change, a held one can.
    // It does not decide whether the actual database takes an area series (LOC+239).
    const items = args.p_transactions as (UtiltsBoundPersistenceInput['transactions'][number] & { consumptionContract: never })[]
    const saved = io.tables.ediel_ack_transaction_results
    let error: { message: string } | null = null
    for (const item of items) {
      const old = saved.find(row => row.company_id === args.p_company_id && row.environment === args.p_environment && row.source_message_id === args.p_source_message_id && row.source_transaction_id === item.transactionId)
      if (old && old.disposition !== 'internal_review' && old.disposition !== item.disposition) error = { message: 'utilts_committed_transaction_retry_conflict' }
      const next = { company_id: args.p_company_id, environment: args.p_environment, source_message_id: args.p_source_message_id,
        source_transaction_id: item.transactionId, disposition: item.disposition, planned_response_type: item.responseType, issue_codes: item.issueCodes }
      if (error) break
      if (old) Object.assign(old, next); else saved.push(next)
    }
    const data = error ? null : bindingRpcRows({ companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: args.p_source_message_id,
      messageCode: args.p_message_code, rawPayload: args.p_raw_payload, transactions: items, contracts: items.map(item => item.consumptionContract) } as UtiltsBoundPersistenceInput)
    return Object.assign(Promise.resolve({ data, error }), { abortSignal: () => Promise.resolve({ data, error }) })
  })
})

// The first import loads the whole reception chain.
beforeAll(async () => {
  await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await import('@/lib/ediel/operationalBridge')
}, 60_000)

async function run(message: EdielMessageRow) {
  io.ack.mockClear(); io.rpc.mockClear()
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  return { result, rows: persisted?.p_transactions as Row[], company: persisted?.p_company_id,
    acks: io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome]) }
}
const warnings = () => io.tables.ediel_message_events.filter(row => row.event_status === 'warning')
const held = (id: string, code: string) => ({ transactionId: id, disposition: 'internal_review', responseType: 'none', quantities: [], issueCodes: [code] })
const approved = (id: string) => ({ transactionId: id, disposition: 'accepted', responseType: 'positive_aperak' })
const CONTRL = ['CONTRL', 'positive'], APERAK = ['APERAK', 'positive']
const S05 = '23-DDQ-S05-S', E31 = '23-DDQ-E31-S'

async function reviewOf(series: string[]) {
  const { unexpectedReceivedProducts } = await import('@/lib/ediel/utilts/receivedProductReview')
  return { transactions: unexpectedReceivedProducts(receipt('S05', S05, [series]).raw_payload!, 'S05') }
}

function expectApproved({ result, rows, acks }: Awaited<ReturnType<typeof run>>, ...ids: string[]) {
  expect(rows).toMatchObject(ids.map(approved))
  expect(acks).toEqual([CONTRL, ...ids.map(() => APERAK)])
  expect(result.internalReviewRequired).toBe(false)
  expect(result.manualReviewReason).toBeUndefined()
  expect(warnings()).toEqual([])
}
function expectHeld({ result, rows, acks }: Awaited<ReturnType<typeof run>>, reason: 'S05_PRODUCT' | 'E31_RESOLUTION', ...ids: string[]) {
  expect(rows).toMatchObject(ids.map(id => held(id, reason)))
  expect(acks).toEqual([CONTRL])
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1')).toBe(false)
  expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: reason, ingestedMeterValueId: null, billingUnderlayId: null })
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
}

describe('SV.05: S05 med okänd produkt går till handläggare', () => {
  it.each([['5031', S05], ['5031', '23-DDQ-S05-A06'], ['M346Q', S05], ['M346Q', '23-DDQ-S05-A05']] as const)('godkänner %s i %s som förut', async (product, app) => {
    expectApproved(await run(receipt('S05', app, [s05('ONE', product)])), 'ONE')
  })

  it('godkänner en annan kod som finns i avtalet med avsändaren', async () => {
    io.tables.tenant_bilateral_agreements = [agreement()]
    expectApproved(await run(receipt('S05', S05, [s05('ONE', 'L359')])), 'ONE')
  })

  // The process type is the one the product list gives for the product.
  it.each([['L562Q', '23-DDQ-S05-A08'], ['L562Q', S05]] as const)('godkänner den avtalade kvartsserien %s i %s', async (product, app) => {
    io.tables.tenant_bilateral_agreements = [agreement({ terms: { productCodes: [product] } })]
    expectApproved(await run(receipt('S05', app, [s05('ONE', product)])), 'ONE')
  })

  it.each([['8716867000016', true], ['8716867000030', false]] as const)('läser produktlistans LIN för en avtalad produkt: %s ger %s', async (line, known) => {
    io.tables.tenant_bilateral_agreements = [agreement({ terms: { productCodes: ['S195'] } })]
    const series = s05('ONE', 'S195').map(segment => segment.startsWith('LIN') ? `LIN+++${line}:::9` : segment)
    const done = await run(receipt('S05', '23-DDQ-S05-A52', [series]))
    if (known) return expectApproved(done, 'ONE')
    expectHeld(done, 'S05_PRODUCT', 'ONE')
    expect(String(warnings()[0].message)).toContain('LIN saknas eller stämmer inte med produkten i PIA: ONE.')
  })

  // A series outside the product list has no code of its own. The agreement names its five PIA codes.
  it.each([
    ['samma fem koder', ['Z04+X99+Z02+Z58+Z05'], S05, true], ['en annan kod på en plats', ['Z04+X99+Z02+Z58+Z04'], S05, false],
    ['bara en del av koderna', ['Z04+X99+Z02'], S05, false], ['samma koder i en process som listan inte anger', ['Z04+X99+Z02+Z58+Z05'], '23-DDQ-S05-A08', false],
  ] as const)('serie utanför produktlistan, avtalet har %s', async (_label, productCodes, app, known) => {
    io.tables.tenant_bilateral_agreements = [agreement({ terms: { productCodes } })]
    const done = await run(receipt('S05', app, [s05('ONE', 'OKAND')]))
    if (known) return expectApproved(done, 'ONE')
    expectHeld(done, 'S05_PRODUCT', 'ONE')
    expect(warnings()).toMatchObject([{ payload: { productReview: { transactions: [{ product: null, series: 'Z04+X99+Z02+Z58+Z05' }] } } }])
  })

  // The agreement names the series, but LIN belongs to another kind of product.
  it.each([['8716867000016', 'fel'], [null, 'inget']] as const)('håller den avtalade serien utanför listan när LIN är %s (%s) och säger varför', async line => {
    io.tables.tenant_bilateral_agreements = [agreement({ terms: { productCodes: ['Z04+X99+Z02+Z58+Z05'] } })]
    const series = s05('ONE', 'OKAND').map(segment => segment.startsWith('LIN') ? `LIN+++${line}:::9` : segment)
    const { transactions } = await reviewOf(line ? series : s05('ONE', 'OKAND').filter(segment => !segment.startsWith('LIN')))
    expect(transactions).toMatchObject([{ product: null, series: null, line: 'mismatch' }])
    if (!line) return
    expectHeld(await run(receipt('S05', S05, [series])), 'S05_PRODUCT', 'ONE')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringMatching(/Transaktion: ONE\. LIN saknas eller stämmer inte med produkten i PIA: ONE\.$/) }])
  })

  it('säger att produktlistan saknar värde i LIN för S398, och nämner inte LIN när bara avtalet saknas', async () => {
    expect((await reviewOf(s05('ONE', 'S398', HOUR))).transactions).toMatchObject([{ product: null, line: 'not_in_list' }])
    expect((await reviewOf(s05('ONE', 'L359'))).transactions[0]).not.toHaveProperty('line')
    expectHeld(await run(receipt('S05', S05, [s05('ONE', 'L359')])), 'S05_PRODUCT', 'ONE')
    expect(String(warnings()[0].message)).not.toContain('LIN')
  })

  it.each(['L359', 'OKAND'] as const)('håller %s utan avtal, med CONTRL och utan APERAK', async product => {
    const message = receipt('S05', S05, [s05('ONE', product)])
    expectHeld(await run(message), 'S05_PRODUCT', 'ONE')
    expect(message.validation_report).toMatchObject({ utiltsRuntime: { internalReviewRequired: true, manualReviewReason: 'S05_PRODUCT',
      ackPlan: { shouldSendAperak: false, aperakOutcome: null, aperakApplicationErrors: [], utiltsErrCodes: [] } } })
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id,
      message: expect.stringContaining('Okänd produkt i S05. Jämför med avtalet med balansansvarig.'),
      payload: { productReview: { reason: 'S05_PRODUCT', transactions: [{ transactionId: 'ONE', product: product === 'L359' ? 'L359' : null }] } } }])
  })

  it.each([
    ['utgånget', { valid_to: '2026-11-07T15:10:00+00:00' }], ['inte börjat', { valid_from: '2026-11-07T15:10:01+00:00' }],
    ['ett annat bolags', { company_id: OTHER_COMPANY }], ['för drift', { environment: 'production' }], ['avstängt', { is_enabled: false }],
    ['med en annan motpart', { counterparty_actor_id: '55555555-5555-4555-8555-555555555502' }], ['för en annan typ', { capability_code: 'utilts_s02' }],
    ['för en annan produkt', { terms: { productCodes: ['L427'] } }], ['utan läsbara koder', { terms: { productCodes: 'L359' } }],
  ])('håller när avtalet är %s', async (_label, over) => {
    io.tables.tenant_bilateral_agreements = [agreement(over)]
    expectHeld(await run(receipt('S05', S05, [s05('ONE', 'L359')])), 'S05_PRODUCT', 'ONE')
  })

  it.each([
    ['har slutat', [{ valid_to: '2026-10-01' }]], ['inte är verifierat', [{ is_verified: false }]],
    ['pekar på två aktörer', [{}, { actor_id: '55555555-5555-4555-8555-555555555502' }]],
  ])('håller när avsändarens Ediel-id %s', async (_label, overs) => {
    const [own] = io.tables.platform_actor_identifiers
    io.tables.platform_actor_identifiers = overs.map(over => ({ ...own, ...over }))
    io.tables.tenant_bilateral_agreements = [agreement()]
    expectHeld(await run(receipt('S05', S05, [s05('ONE', 'L359')])), 'S05_PRODUCT', 'ONE')
  })

  it.each(['tenant_bilateral_agreements', 'platform_actor_identifiers'])('håller när %s inte kan läsas', async name => {
    io.tables.tenant_bilateral_agreements = [agreement()]
    io.broken.add(name)
    expectHeld(await run(receipt('S05', S05, [s05('ONE', 'L359')])), 'S05_PRODUCT', 'ONE')
  })

  it.each([['M346Q', '8716867000139'], ['M346Q', '8716867000016'], ['5031', '8716867000139']] as const)('håller PIA för %s när LIN säger %s', async (product, line) => {
    const series = s05('ONE', product).map(segment => segment.startsWith('LIN') ? `LIN+++${line}:::9` : segment)
    expectHeld(await run(receipt('S05', S05, [series])), 'S05_PRODUCT', 'ONE')
  })

  it('läser bolagets eget avtal: samma kod är känd i B och okänd i A', async () => {
    io.tables.tenant_bilateral_agreements = [agreement({ company_id: OTHER_COMPANY })]
    const { avtaladeS05Produkter } = await import('@/lib/ediel/utilts/bilateralaAvtal')
    const message = receipt('S05', S05, [s05('ONE', 'L359')])
    expect([...await avtaladeS05Produkter(message)]).toEqual([])
    expect([...await avtaladeS05Produkter({ ...message, company_id: OTHER_COMPANY })]).toEqual(['L359'])
    expect([...await avtaladeS05Produkter({ ...message, company_id: OTHER_COMPANY, environment: 'production' })]).toEqual([])
    expect([...await avtaladeS05Produkter({ ...message, company_id: OTHER_COMPANY, message_code: 'S02' })]).toEqual([])
  })

  it.each([['5031', '23-DDQ-S05-A05'], ['M346Q', '23-DDQ-S05-A06'], ['L359', '23-DDQ-S05-A17'], ['L562Q', '23-DDQ-S05-A05']] as const)('håller %s i fel process %s, även med avtal', async (product, app) => {
    io.tables.tenant_bilateral_agreements = [agreement({ terms: { productCodes: [product] } })]
    expectHeld(await run(receipt('S05', app, [s05('ONE', product)])), 'S05_PRODUCT', 'ONE')
  })

  it.each([true, false])('appens beslut (databasen är en modell): håller bara den okända transaktionen i ett blandat meddelande, känd först %s', async first => {
    const known = s05('KNOWN', 'M346Q'), unknown = s05('UNKNOWN', 'L562Q')
    const message = receipt('S05', S05, first ? [known, unknown] : [unknown, known])
    const { result, rows, acks } = await run(message)
    const expected = [approved('KNOWN'), held('UNKNOWN', 'S05_PRODUCT')]
    expect(rows).toMatchObject(first ? expected : expected.reverse())
    expect(acks).toEqual([CONTRL, APERAK])
    expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1').map(([, args]) => args.p_transaction_id)).toEqual(['KNOWN'])
    expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: 'S05_PRODUCT' })
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toMatchObject({ company_id: utiltsOwnerCompany, ediel_message_id: message.id })
    expect(String(warnings()[0].message)).toContain('UNKNOWN')
    // The known series keeps its answer in the stored plan too.
    expect(message.validation_report).toMatchObject({ utiltsRuntime: { ackPlan: { shouldSendAperak: true, aperakOutcome: 'positive' } } })
  })

  it('behåller avvisningen av ett riktigt fältfel bredvid en okänd produkt', async () => {
    const bad = s05('BAD', 'M346Q').map(segment => segment.startsWith('QTY') ? 'QTY+136:2.1.1' : segment)
    const { rows, acks } = await run(receipt('S05', S05, [bad, s05('UNKNOWN', 'L562Q')]))
    expect(rows).toMatchObject([{ transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak' }, held('UNKNOWN', 'S05_PRODUCT')])
    expect(acks).toEqual([CONTRL, ['APERAK', 'negative']])
  })
})

describe('SV.06, R5.16: E31 per kvart eller dygn går till handläggare', () => {
  it('godkänner L917 per månad som förut', async () => {
    expectApproved(await run(receipt('E31', E31, [e31('ONE', 'L917', MONTH)])), 'ONE')
  })

  it.each([['kvart', 'L633Q', QUARTER], ['dygn', 'M908', DAY], ['timme', 'M908', HOUR], ['kvart i 354 men månad i produkten', 'L917', QUARTER], ['månad i 354 men kvart i produkten', 'L633Q', MONTH]] as const)(
    'håller %s med 23-DDQ-E31-S, med CONTRL och utan APERAK', async (_label, product, resolution) => {
      const message = receipt('E31', E31, [e31('ONE', product, resolution)])
      expectHeld(await run(message), 'E31_RESOLUTION', 'ONE')
      expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id,
        message: expect.stringContaining('E31 per kvart eller dygn ska inte skickas till oss för el.') }])
    })

  it('håller två månader i 354', async () => {
    expectHeld(await run(receipt('E31', E31, [e31('ONE', 'L917', { period: 'DTM+324:202609010000202611010000:719', resolution: 'DTM+354:2:802' })])), 'E31_RESOLUTION', 'ONE')
  })

  it('läser mottagarrollen i NAD och inte bara i 311', async () => {
    const message = receipt('E31', '23-DDX-E31-S', [e31('ONE', 'L633Q', QUARTER)], { role: 'DDQ' })
    const { unexpectedReceivedProducts } = await import('@/lib/ediel/utilts/receivedProductReview')
    expect(unexpectedReceivedProducts(message.raw_payload!, 'E31')).toMatchObject([{ transactionId: 'ONE', product: 'L633Q' }])
    expect(unexpectedReceivedProducts(message.raw_payload!.replace('NAD+DDQ\'', 'NAD+DDX\''), 'E31')).toEqual([])
  })

  it('håller också i driftmiljön', async () => {
    expectHeld(await run(receipt('E31', E31, [e31('ONE', 'L633Q', QUARTER)], { environment: 'production' })), 'E31_RESOLUTION', 'ONE')
  })

  // A quarter and a month in 354 cannot share a message (U 3.6.19), so the product decides here.
  it('håller bara kvartsprodukten bredvid en månadsserie', async () => {
    const { rows, acks } = await run(receipt('E31', E31, [e31('MONTH', 'L917', MONTH), e31('QUARTER', 'L633Q', MONTH)]))
    expect(rows).toMatchObject([approved('MONTH'), held('QUARTER', 'E31_RESOLUTION')])
    expect(acks).toEqual([CONTRL, APERAK])
  })

  // The settlement party's series is not an SV.06 case, but the database cannot store it: it rolled the whole message back.
  it('håller den avräkningsansvariges serie i stället för att låta databasen stoppa meddelandet', async () => {
    const { result, rows, acks } = await run(receipt('E31', '23-DDX-E31-T', [e31('ONE', 'L633Q', QUARTER)], { role: 'DDX' }))
    expect(rows).toMatchObject([held('ONE', 'UTILTS_STRUCTURE_UNAVAILABLE')])
    expect(result).toMatchObject({ internalReviewRequired: true })
    expect(acks).toEqual([CONTRL])
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringContaining('Nätområde, produkt, period eller upplösning kan inte fastställas säkert.') }])
  })

  it('godkänner L918 och håller U917 i samma meddelande', async () => {
    const loss = e31('LOSS', 'L918', MONTH).filter(segment => !segment.startsWith('NAD+DDK'))
    const { rows, acks } = await run(receipt('E31', E31, [loss, e31('ONE', 'L917', MONTH), e31('TOTAL', 'U917', MONTH).filter(segment => !segment.startsWith('NAD+DDQ'))]))
    expect(rows).toMatchObject([approved('LOSS'), approved('ONE'), held('TOTAL', 'UTILTS_STRUCTURE_UNAVAILABLE')])
    expect(acks).toEqual([CONTRL, APERAK, APERAK])
    // One warning in the receiving company, and it names only the held series.
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringMatching(/kan inte fastställas säkert\..*Transaktion: TOTAL\.$/) }])
  })

  it('nämner varje hållen serie i en enda varning när ett S05 blandar godkänd, okänd produkt och kundens mätpunkt', async () => {
    const message = receipt('S05', S05, [s05('GOOD', 'M346Q'), s05('UNKNOWN', 'L562Q'), s05('POINT', 'M346Q').flatMap((segment, i) => i ? [segment] : [segment, 'LOC+172+735999260731000007::9'])])
    for (let i = 0; i < 2; i++) {
      const { rows, acks } = await run(message)
      expect(rows).toMatchObject([approved('GOOD'), held('UNKNOWN', 'S05_PRODUCT'), held('POINT', 'UTILTS_STRUCTURE_UNAVAILABLE')])
      if (!i) expect(acks).toEqual([CONTRL, APERAK])
    }
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id }])
    expect(String(warnings()[0].message)).toMatch(/UNKNOWN.*Transaktion: POINT\.$/)
    expect(String(warnings()[0].message)).not.toContain('GOOD')
  })

  // The receiver of U917 and U918 is the settlement party. To us they get no answer that approves them.
  it.each(['U917', 'U918'] as const)('håller %s ensam utan positivt APERAK och varnar en gång', async product => {
    const message = receipt('E31', E31, [e31('ONE', product, MONTH).filter(segment => !segment.startsWith('NAD+DDQ'))])
    const { result, rows, acks } = await run(message)
    expect(rows).toMatchObject([held('ONE', 'UTILTS_STRUCTURE_UNAVAILABLE')])
    expect(result).toMatchObject({ internalReviewRequired: true })
    expect(acks).toEqual([CONTRL])
    await run(message)
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringContaining('Transaktion: ONE.') }])
  })

  it.each([['23-DDQ-E31-T', 'DDQ', 'E16'], [E31, 'DDK', 'E33']] as const)('behåller det tidigare skälet för %s till %s', async (app, role, reason) => {
    expect((await run(receipt('E31', app, [e31('ONE', 'L633Q', QUARTER)], { role }))).result.manualReviewReason).toBe(reason)
  })
})

describe('handläggaren och omkörning', () => {
  const cases = [
    ['S05_PRODUCT', () => receipt('S05', S05, [s05('ONE', 'L359')]), 'Okänd produkt i S05.'],
    ['E31_RESOLUTION', () => receipt('E31', E31, [e31('ONE', 'L633Q', QUARTER)]), 'E31 per kvart eller dygn'],
  ] as const

  it.each(cases)('%s visas i rätt bolags kontrolltorn', async (_reason, build, text) => {
    const message = build()
    await run(message)
    const { buildEdielControlTowerOperationsSummary } = await import('@/lib/ediel/operations/controlTower')
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const own = await buildEdielControlTowerOperationsSummary({ companyId: utiltsOwnerCompany, scope: 'tenant' })
      expect(own.incidents).toContainEqual(expect.objectContaining({ description: expect.stringContaining(text), tone: 'warning', href: `/admin/ediel/messages/${message.id}` }))
      const other = await buildEdielControlTowerOperationsSummary({ companyId: OTHER_COMPANY, scope: 'tenant' })
      expect(other.incidents).toEqual([])
    } finally { quiet.mockRestore() }
  })

  it.each(cases)('%s har egen text i mottagningen och i den manuella körningen', async (reason, build, text) => {
    const message = build()
    const { result } = await run(message)
    const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
    expect(await applyInboundBusinessStateMachine({ message, actorUserId: UTILTS_FIXTURE_ACTOR, utiltsInternalReviewRequired: true, utiltsManualReviewReason: result.manualReviewReason }))
      .toMatchObject({ outcome: 'manual_review_required', reviewRequired: true, updated: [], tenantMessage: expect.stringContaining(text),
        metadata: { reason, sideEffectsApplied: false, billingConsumptionAllowed: false } })
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    expect(await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .toMatchObject({ processed: false, summary: expect.stringContaining(text) })
    expect(io.from.mock.calls.some(([name]) => name === 'ediel_inbound_business_decisions')).toBe(false)
  })

  it.each(cases)('%s ger en enda granskning när meddelandet körs om', async (reason, build) => {
    const message = build()
    for (let attempt = 0; attempt < 2; attempt++) expectHeld(await run(message), reason, 'ONE')
    expect(warnings()).toHaveLength(1)
    expect(io.tables.ediel_ack_transaction_results).toHaveLength(1)
  })

  it.each(cases)('%s ger en enda granskning när två körningar sker samtidigt', async (_reason, build) => {
    const message = build()
    const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
    await Promise.all([1, 2].map(() => processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })))
    expect(warnings()).toHaveLength(1)
  })

  it.each(cases)('%s hålls också när tidigare svar inte kan läsas', async (reason, build) => {
    io.broken.add('ediel_ack_transaction_results')
    expectHeld(await run(build()), reason, 'ONE')
  })

  it.each(cases)('%s som redan är godkänt stoppas lugnt när tidigare svar inte kan läsas, och går igenom nästa gång', async (_reason, build) => {
    const message = build()
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', planned_response_type: 'positive_aperak', issue_codes: [] })
    const saved = structuredClone(io.tables.ediel_ack_transaction_results)
    io.broken.add('ediel_ack_transaction_results')
    const stopped = [await run(message), await run(message)]
    for (const { result, acks } of stopped) {
      expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: 'ANSWERS_UNREAD', ackIds: [] })
      expect(acks).toEqual([])
    }
    expect(io.tables.ediel_ack_transaction_results).toEqual(saved)
    expect(warnings()).toMatchObject([{ message: expect.stringContaining('Kör meddelandet igen.') }])
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    expect(await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .toMatchObject({ processed: false, summary: expect.stringContaining('Kör meddelandet igen.') })
    const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
    expect(await applyInboundBusinessStateMachine({ message, actorUserId: UTILTS_FIXTURE_ACTOR, utiltsInternalReviewRequired: true, utiltsManualReviewReason: 'ANSWERS_UNREAD' }))
      .toMatchObject({ outcome: 'manual_review_required', updated: [], metadata: { reason: 'ANSWERS_UNREAD' } })
    io.broken.clear()
    const { rows, acks } = await run(message)
    expect(rows).toMatchObject([approved('ONE')])
    expect(acks).toEqual([CONTRL, APERAK])
  })

  it('läser tidigare svar en gång till innan serien hålls', async () => {
    const message = cases[0][1]()
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted' })
    io.broken.add('ediel_ack_transaction_results')
    io.from.mockImplementation((name: string) => {
      const own = currentUtiltsActorQuery(name) ?? table(name)
      if (name !== 'ediel_ack_transaction_results') return own
      const then = (own as ReturnType<typeof table>).then
      return Object.assign(own, { then: (...args: Parameters<typeof then>) => then(...args).then(value => { io.broken.clear(); return value }) })
    })
    expectApproved(await run(message), 'ONE')
  })

  it('släpper fram andra databasfel också när tidigare svar inte kan läsas', async () => {
    io.broken.add('ediel_ack_transaction_results')
    const own = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string, args: Row) => name === 'gridex_persist_utilts_consumption_v1'
      ? Promise.resolve({ data: null, error: { message: 'other' } }) : own(name, args))
    await expect(run(cases[0][1]())).rejects.toThrow('other')
  })

  // The calm stop is only for answers that could not be read. Otherwise the same database stop is an error.
  it('låter databasens omkörningsstopp bli ett fel när tidigare svar gick att läsa', async () => {
    const own = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string, args: Row) => name === 'gridex_persist_utilts_consumption_v1'
      ? Promise.resolve({ data: null, error: { message: 'utilts_committed_transaction_retry_conflict' } }) : own(name, args))
    await expect(run(cases[0][1]())).rejects.toThrow('utilts_committed_transaction_retry_conflict')
    expect(warnings()).toMatchObject([{ payload: { reason: 'UTILTS_NOT_SAVED', databaseReason: 'utilts_committed_transaction_retry_conflict' } }])
    io.broken.add('ediel_ack_transaction_results')
    expect((await run(cases[0][1]())).result).toMatchObject({ manualReviewReason: 'ANSWERS_UNREAD', ackIds: [] })
  })

  it('lämnar en varning i rätt bolag när databasen stoppar meddelandet, och bara en', async () => {
    const own = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string, args: Row) => name === 'gridex_persist_utilts_consumption_v1'
      ? Promise.resolve({ data: null, error: { message: 'utilts_consumption_identity_unsupported' } }) : own(name, args))
    const message = receipt('E31', E31, [e31('ONE', 'L917', MONTH)])
    for (let i = 0; i < 2; i++) await expect(run(message)).rejects.toThrow('utilts_transaction_persistence_failed:utilts_consumption_identity_unsupported')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringContaining('Meddelandet kunde inte sparas i databasen.'),
      payload: { reason: 'UTILTS_NOT_SAVED', databaseReason: 'utilts_consumption_identity_unsupported' } }])
    expect(io.ack).not.toHaveBeenCalled()
  })

  it.each([['utilts_transaction_persistence_failed:utilts_source_binding_conflict', false, 1], ['e66_sg11_format_review_failed:x', false, 1], ['utilts_transaction_persistence_failed:canceling statement due to lock timeout', true, 0],
    ['e66_durable_request_scope_invalid', true, 0], ['Ediel-meddelande hittades inte', false, 0]] as const)('E66: %s (hämtas igen av sig själv: %s) ger %s varning', async (text, retried, count) => {
    const { noteUtiltsNotSaved } = await import('@/lib/ediel/flows/utiltsNotSaved')
    const message = receipt('E31', E31, [e31('ONE', 'L917', MONTH)])
    await noteUtiltsNotSaved({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, error: new Error(text), retried })
    expect(warnings()).toHaveLength(count)
  })

  it('behåller databasfelet när varningen inte kan sparas', async () => {
    const { noteUtiltsNotSaved } = await import('@/lib/ediel/flows/utiltsNotSaved')
    io.get.mockRejectedValueOnce(new Error('unavailable'))
    await expect(noteUtiltsNotSaved({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: 'm', error: new Error('utilts_transaction_persistence_failed:x') })).resolves.toBeUndefined()
    expect(warnings()).toEqual([])
  })

  // The actual writer against a table with a unique primary key.
  it('sparar ett ärende per bolag, meddelande och innehåll', async () => {
    const { createEdielMessageEvent } = await vi.importActual<typeof import('@/lib/ediel/db')>('@/lib/ediel/db')
    const stored: Row[] = []
    io.tables.ediel_messages = [{ id: 'm1', company_id: utiltsOwnerCompany }, { id: 'm2', company_id: OTHER_COMPANY }]
    io.tables.ediel_message_events = stored
    io.from.mockImplementation((name: string) => name !== 'ediel_message_events' ? table(name) : {
      ...table(name), insert: (row: Row) => ({ select: () => ({ single: async () => {
        if (row.id && stored.some(old => old.id === row.id)) return { data: null, error: { code: '23505' } }
        stored.push(row); return { data: row, error: null }
      } }) }),
    })
    const write = (over: Row = {}) => createEdielMessageEvent({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: 'm1', eventType: 'validated',
      eventStatus: 'warning', message: 'x', payload: {}, eventCompanyId: utiltsOwnerCompany, onceKey: 'same', ...over } as never)
    const [first, second] = await Promise.all([write(), write()])
    expect(second.id).toBe(first.id)
    expect(stored).toHaveLength(1)
    await write({ onceKey: 'other' })
    await write({ edielMessageId: 'm2', eventCompanyId: OTHER_COMPANY })
    expect(stored).toHaveLength(3)
    await expect(write({ edielMessageId: 'm2' })).rejects.toThrow('scope')
    await expect(write({ eventCompanyId: undefined })).rejects.toThrow('scope')
    expect(stored).toHaveLength(3)
  })

  it.each(cases)('%s ändrar inte ett meddelande som redan är godkänt', async (_reason, build) => {
    const message = build()
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', planned_response_type: 'positive_aperak', issue_codes: [] })
    expectApproved(await run(message), 'ONE')
  })

  it.each([['company_id', OTHER_COMPANY], ['environment', 'production'], ['source_message_id', 'other']])('lånar inget beslut med annat %s', async (field, value) => {
    const message = receipt('S05', S05, [s05('ONE', 'L359')])
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', [field]: value })
    expect((await run(message)).result.manualReviewReason).toBe('S05_PRODUCT')
  })

  it('appens beslut (databasen är en modell): godkänner den hållna serien när avtalet har registrerats och meddelandet körs om', async () => {
    const message = receipt('S05', S05, [s05('ONE', 'L359')])
    expectHeld(await run(message), 'S05_PRODUCT', 'ONE')
    io.tables.tenant_bilateral_agreements = [agreement()]
    const { rows, acks } = await run(message)
    expect(rows).toMatchObject([approved('ONE')])
    expect(acks).toEqual([CONTRL, APERAK])
  })
})
