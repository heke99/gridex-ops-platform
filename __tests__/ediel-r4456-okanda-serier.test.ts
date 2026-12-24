// r4456: SV.05, SV.06, R5.16
// Actual parsing, rules, canonical decision owner, qualification, persistence input,
// ACK selection and control-tower query run. Tables and RPC are an in-memory model.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'
import { areaSeriesStates } from './helpers/areaSeriesModel'
import { areaMessage, listedArea } from './helpers/omradesserieMeddelande'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'
import { receivedUtiltsOwnerFixture, resetUtiltsCanonicalOwnerIo, utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import { createUtiltsFinalValidationIo, currentUtiltsActorQuery, qualifyUtiltsFixtureSource, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>, broken: new Set<string>(),
  // What the registers in the database say. The SQL test proves how it reads them.
  known: { balance: [] as string[], owners: {} as Record<string, string[]>, allowed: [] as string[] },
  get: vi.fn(), update: vi.fn(), ack: vi.fn(), rpc: vi.fn(), from: vi.fn(), meter: vi.fn(), bill: vi.fn(),
}))
vi.mock('@/lib/ediel/flows/inboundAckProcessing', () => ({ processInboundAckMessage: vi.fn() }))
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

// The action of the person: access and the scoped read are modelled, the reception below it is real.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: async () => ({ userId: UTILTS_FIXTURE_ACTOR, companyId: null }), requireEdielSendActionAccess: vi.fn() }))
vi.mock('@/lib/ediel/inbound/businessAckMessages', () => ({ listBusinessAckMessagesForSource: async () => [] }))
vi.mock('@/app/admin/ediel/actions.part-1', async original => ({ ...await original<Record<string, unknown>>(),
  requireScopedEdielMessageForAction: io.get, revalidateEdiel: vi.fn(), revalidateRelatedMessage: vi.fn() }))

const RECEIVED = '2026-11-07T15:10:00Z'
const SENDER = '91100'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const BRP = '55555555-5555-4555-8555-555555555501'

const OKAND = 'Z04+X99+Z02+Z58+Z05'
const s05 = (id: string, product: string) => listedArea('S05', id, product, product === 'OKAND' ? { tuple: OKAND.split('+') } : {})
const e31 = (id: string, product: string, over: Parameters<typeof listedArea>[3] = {}) => listedArea('E31', id, product, over)
const swap = (segments: string[], start: string, next: string | null) => segments.flatMap(item => item.startsWith(start) ? next === null ? [] : [next] : [item])
let ordinal = 0
function receipt(code: string, app: string, transactions: string[][], options: { role?: string; company?: string; environment?: 'test' | 'production'; phase?: string; gridOwner?: string } = {}) {
  const environment = options.environment ?? 'test'
  const raw = areaMessage(code, `R4456${++ordinal}`, transactions, { app, environment, phase: options.phase })
    .replace(/NAD\+DD[QK]'/, `NAD+${options.role ?? app.split('-')[1]}'`)
  const row = receivedUtiltsOwnerFixture({
    ...observationHandoffMessage('2026-11-07'), message_code: code, application_reference: app, environment,
    test_flag: environment === 'test' ? 1 : 0, message_received_at: RECEIVED, validation_report: {},
    customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: options.gridOwner ?? null, sender_ediel_id: SENDER, receiver_ediel_id: '21660', raw_payload: raw,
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
  io.known = { balance: [SENDER], owners: { TES: [SENDER] }, allowed: [] }
  io.tables = {
    platform_actor_identifiers: [{ actor_id: BRP, identifier_type: 'EdielId', identifier_value: SENDER, is_verified: true, valid_from: '2020-01-01', valid_to: null }],
    tenant_bilateral_agreements: [], ediel_ack_transaction_results: [], ediel_message_events: [], ediel_messages: [],
  }
  io.update.mockImplementation(async ({ validationReport }) => { (await io.get()).validation_report = validationReport; return null })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: 'ack-' + ackFamily }))
  io.from.mockImplementation((name: string) => currentUtiltsActorQuery(name) ?? table(name))
  const canonical = createUtiltsFinalValidationIo()
  io.rpc.mockImplementation((name: string, args: Row) => {
    if (name === 'gridex_read_utilts_area_series_v1') return (async () => {
      const message = await io.get(args.p_source_id)
      if (io.broken.has('series') || message.company_id !== args.p_company_id || message.environment !== args.p_environment) return { data: null, error: { message: 'unavailable' } }
      const saved = io.tables.ediel_ack_transaction_results.filter(row => row.company_id === args.p_company_id && row.environment === args.p_environment
        && row.source_message_id === args.p_source_id && row.disposition === 'accepted').map(row => String(row.source_transaction_id))
      return { data: areaSeriesStates(message.raw_payload, message.message_code, { ...io.known, saved }), error: null }
    })()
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

function expectApproved({ result, rows, acks }: Awaited<ReturnType<typeof run>>, ...ids: string[]) {
  expect(rows).toMatchObject(ids.map(approved))
  expect(acks).toEqual([CONTRL, ...ids.map(() => APERAK)])
  expect(result.internalReviewRequired).toBe(false)
  expect(result.manualReviewReason).toBeUndefined()
  expect(warnings()).toEqual([])
}
function expectHeld({ result, rows, acks }: Awaited<ReturnType<typeof run>>, reason: string, ...ids: string[]) {
  expect(rows).toMatchObject(ids.map(id => held(id, reason)))
  expect(acks).toEqual([CONTRL])
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1')).toBe(false)
  expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: reason, ingestedMeterValueId: null, billingUnderlayId: null })
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
}

const PRODUCTS = [...new Map(UTILTS_TIME_SERIES_PRODUCTS.map(row => [`${row.messageCode} ${row.productCode}`, row] as const)).values()]
const listed = (code: string) => PRODUCTS.filter(row => row.messageCode === (code === 'S05' ? 'S01' : code)).map(row => row.productCode)
const phase = (product: string) => product === 'L920Q' ? 'E03' : undefined

describe('ägarens beslut: alla koder i listan tas emot', () => {
  it('har 91 koder', () => {
    expect(PRODUCTS).toHaveLength(91)
    expect(['S05', 'E31', 'S03', 'S04'].map(code => listed(code).length)).toEqual([42, 24, 5, 3])
  })

  it.each([...listed('S05').map(product => ['S05', product, S05]), ...listed('E31').flatMap(product => [['E31', product, E31], ['E31', product, '23-DDQ-E31-T']]),
    ...listed('S03').map(product => ['S03', product, '23-DDQ-S03-S'])])('%s %s i %s godkänns utan avtal och utan uppgift', async (code, product, app) => {
    expectApproved(await run(receipt(code, app, [listedArea(code, 'ONE', product)], { phase: phase(product) })), 'ONE')
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
  })

  it('godkänner också i driftmiljön', async () => {
    expectApproved(await run(receipt('S05', S05, [s05('ONE', 'L359')], { environment: 'production' })), 'ONE')
    expectApproved(await run(receipt('E31', E31, [e31('ONE', 'L633Q')], { environment: 'production' })), 'ONE')
  })

  // These are sent to balance responsible parties. We have no such receiver yet, so a person sees them.
  it.each([...listed('S04').map(product => ['S04', product, '23-DDK-S04-S'])])('%s %s går till handläggare med rätt skäl', async (code, product, app) => {
    const message = receipt(code, app, [listedArea(code, 'ONE', product)])
    expectHeld(await run(message), 'SERIES_ROLE', 'ONE')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringContaining('avsedd för en balansansvarig'),
      payload: { productReview: { transactions: [{ transactionId: 'ONE', product }] } } }])
  })
})

describe('Kör engine säger när en serie väntar på handläggare', () => {
  const press = async (message: EdielMessageRow) => {
    const { runEdielOperationalMessageAction } = await import('@/app/admin/ediel/actions.part-3'), form = new FormData()
    form.set('edielMessageId', message.id)
    return runEdielOperationalMessageAction(form)
  }
  it('CONTRL går bara till kvittenshanteringen och kräver ingen mätpunkt', async () => {
    const message = { ...receipt('S03', '23-DDQ-S03-S', [listedArea('S03', 'ONE', 'L915')]), message_family: 'CONTRL', message_code: 'CONTRL' }
    io.get.mockResolvedValue(message)
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    const { processInboundAckMessage } = await import('@/lib/ediel/flows/inboundAckProcessing')
    expect(await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .toMatchObject({ kind: 'inbound_ack', processed: true })
    expect(processInboundAckMessage).toHaveBeenCalledWith({ actorUserId: UTILTS_FIXTURE_ACTOR, message })
    expect(io.from.mock.calls.some(([name]) => name === 'ediel_inbound_business_decisions')).toBe(false)
    expect(warnings()).toEqual([])
  })
  const cases = [['S01', '23-DDK-S01-S', 'L354'], ['S03', '23-DDQ-S03-S', 'L915'], ['S04', '23-DDK-S04-S', 'L131'], ['S05', S05, 'M346Q'], ['S08', '23-DDK-S08-S', 'S419'], ['E31', E31, 'L917']] as const
  it.each(cases)('%s', async (code, app, product) => {
    io.known = { balance: [], owners: {}, allowed: [] }
    expect(await press(receipt(code, app, [listedArea(code, 'ONE', product)]))).toEqual({ status: 'manual_review_required' })
    expect(io.from.mock.calls.some(([name]) => name === 'ediel_inbound_business_decisions')).toBe(false)
    expect(warnings()).toHaveLength(1)
  })
  it.each(cases.filter(([code]) => ['S03', 'S05', 'E31'].includes(code)))('men %s som är sparad är behandlad', async (code, app, product) => {
    expect(await press(receipt(code, app, [listedArea(code, 'ONE', product)]))).toEqual({ status: 'processed' })
    expect(io.from.mock.calls.some(([name]) => name === 'ediel_inbound_business_decisions')).toBe(false)
  })
})

describe('koder som inte är avsedda för en elleverantör', () => {
  // The owner's decision is about suppliers. The rules still reject an unknown area to a balance responsible party.
  it.each([['E31', 'L917'], ['S03', 'M350']])('%s %s till en balansansvarig nekas som förut när området är okänt', async (code, product) => {
    const { rows, acks } = await run(receipt(code, `23-DDK-${code}-S`, [listedArea(code, 'ONE', product)]))
    expect(rows).toMatchObject([{ transactionId: 'ONE', disposition: 'processability_rejected' }])
    expect(acks).not.toContainEqual(APERAK)
  })

  // No approved rules exist for this combination, so the message stops before any answer.
  it('S04 till en elleverantör stoppas utan svar', async () => {
    await expect(run(receipt('S04', '23-DDQ-S04-S', [listedArea('S04', 'ONE', listed('S04')[0])]))).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
    expect(io.ack).not.toHaveBeenCalled()
  })

  it.each(listed('S05'))('S01 %s till en balansansvarig går till handläggare, utan positivt APERAK', async product => {
    // L359 to a balance responsible party is stored in the test environment since before.
    for (const environment of product === 'L359' ? ['production'] as const : ['test', 'production'] as const) {
      io.tables.ediel_message_events = []
      const message = receipt('S01', '23-DDK-S01-S', [listedArea('S01', 'ONE', product)], { environment })
      const { result, rows, acks } = await run(message)
      expect(rows).toMatchObject([{ transactionId: 'ONE', disposition: 'internal_review', responseType: 'none' }])
      expect(result).toMatchObject({ internalReviewRequired: true, ingestedMeterValueId: null, billingUnderlayId: null })
      expect(result.manualReviewReason).toBe(environment === 'production' ? 'E33' : 'SERIES_ROLE')
      expect(acks).not.toContainEqual(APERAK)
      expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id }])
    }
  })

  it.each(listed('S08'))('S08 %s används inte längre: originalet är kvar och en handläggare ser det, en gång', async product => {
    const message = receipt('S08', '23-DDK-S08-S', [listedArea('S08', 'ONE', product)])
    for (let i = 0; i < 2; i++) expect((await run(message)).result).toMatchObject({ internalReviewRequired: true, manualReviewReason: 'S08_RETIRED', ackIds: [] })
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringContaining('S08 används inte längre.') }])
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    expect(await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .toMatchObject({ processed: false, summary: expect.stringContaining('S08 används inte längre.') })
  })
})

describe('S05: bara en okänd serie eller avsändare går till handläggare', () => {
  it.each([['5031', 'A06'], ['M346Q', 'A05'], ['L562Q', 'A08'], ['S195', 'A52']])('godkänner %s i sin egen process %s', async (product, process) => {
    expectApproved(await run(receipt('S05', `23-DDQ-S05-${process}`, [s05('ONE', product)])), 'ONE')
  })

  it.each([['5031', 'A05'], ['M346Q', 'A06'], ['L359', 'A17'], ['L562Q', 'A05']])('håller %s i fel process %s', async (product, process) => {
    expectHeld(await run(receipt('S05', `23-DDQ-S05-${process}`, [s05('ONE', product)])), 'SERIES_PROCESS', 'ONE')
  })

  it.each([['M346Q', '8716867000139'], ['5031', '8716867000139'], ['S398', '8716867000016'], ['OKAND', '8716867000139']])('håller %s när LIN är %s och säger varför', async (product, line) => {
    expectHeld(await run(receipt('S05', S05, [swap(s05('ONE', product), 'LIN', `LIN+++${line}:::9`)])), 'SERIES_LINE', 'ONE')
    expect(String(warnings()[0].message)).toContain('LIN saknas eller stämmer inte med produkten i PIA.')
  })

  it('håller en serie utanför listan, med CONTRL och utan APERAK, tills någon har godkänt den', async () => {
    const message = receipt('S05', S05, [s05('ONE', 'OKAND')])
    expectHeld(await run(message), 'S05_PRODUCT', 'ONE')
    expect(message.validation_report).toMatchObject({ utiltsRuntime: { internalReviewRequired: true, manualReviewReason: 'S05_PRODUCT',
      ackPlan: { shouldSendAperak: false, aperakOutcome: null, aperakApplicationErrors: [], utiltsErrCodes: [] } } })
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringContaining('Serien finns inte i produktlistan.'),
      payload: { productReview: { reason: 'S05_PRODUCT', transactions: [{ transactionId: 'ONE', product: null, series: OKAND }] } } }])
    io.known.allowed = [OKAND]
    const { rows, acks } = await run(message)
    expect(rows).toMatchObject([approved('ONE')])
    expect(acks).toEqual([CONTRL, APERAK])
  })

  it.each([['ingen', []], ['en annan', ['55555']]])('håller en känd produkt när %s är registrerad som balansansvarig', async (_label, balance) => {
    io.known.balance = balance
    const message = receipt('S05', S05, [s05('ONE', 'M346Q')])
    expectHeld(await run(message), 'S05_SENDER', 'ONE')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, message: expect.stringContaining('Avsändaren är inte registrerad som bolagets balansansvariga') }])
    io.known.balance = [SENDER]
    expect((await run(message)).rows).toMatchObject([approved('ONE')])
  })

  it.each([true, false])('håller bara den okända transaktionen i ett blandat meddelande, känd först %s', async first => {
    const known = s05('KNOWN', 'L359'), unknown = s05('UNKNOWN', 'OKAND')
    const message = receipt('S05', S05, first ? [known, unknown] : [unknown, known])
    const { result, rows, acks } = await run(message)
    const expected = [approved('KNOWN'), held('UNKNOWN', 'S05_PRODUCT')]
    expect(rows).toMatchObject(first ? expected : expected.reverse())
    expect(acks).toEqual([CONTRL, APERAK])
    expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1').map(([, args]) => args.p_transaction_id)).toEqual(['KNOWN'])
    expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: 'S05_PRODUCT' })
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringMatching(/Transaktion: UNKNOWN\.$/) }])
    expect(message.validation_report).toMatchObject({ utiltsRuntime: { ackPlan: { shouldSendAperak: true, aperakOutcome: 'positive' } } })
  })

  it('nämner varje hållen serie och varje skäl i en enda varning', async () => {
    const message = receipt('S05', S05, [s05('GOOD', 'L359'), s05('UNKNOWN', 'OKAND'), s05('POINT', 'L427').flatMap((segment, i) => i ? [segment] : [segment, 'LOC+172+735999260731000007::9'])])
    for (let i = 0; i < 2; i++) {
      const { rows, acks } = await run(message)
      expect(rows).toMatchObject([approved('GOOD'), held('UNKNOWN', 'S05_PRODUCT'), held('POINT', 'SERIES_UNCLEAR')])
      if (!i) expect(acks).toEqual([CONTRL, APERAK])
    }
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringMatching(/Transaktion: UNKNOWN\. .*Transaktion: POINT\.$/) }])
    expect(String(warnings()[0].message)).not.toContain('GOOD')
  })

  it('behåller avvisningen av ett riktigt fältfel bredvid en okänd serie', async () => {
    const { rows, acks } = await run(receipt('S05', S05, [swap(s05('BAD', 'L359'), 'QTY', 'QTY+136:2.1.1'), s05('UNKNOWN', 'OKAND')]))
    expect(rows).toMatchObject([{ transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak' }, held('UNKNOWN', 'S05_PRODUCT')])
    expect(acks).toEqual([CONTRL, ['APERAK', 'negative']])
  })
})

describe('E31: bara det som inte går att avgöra går till handläggare', () => {
  it.each([
    ['okänd kod', E31, swap(e31('ONE', 'L917'), 'PIA', 'PIA+1+Z04:PC:SVK:260+X99:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260'), 'SERIES_UNKNOWN'],
    ['okänd kod i -T', '23-DDQ-E31-T', swap(e31('ONE', 'L917'), 'PIA', 'PIA+1+Z04:PC:SVK:260+X99:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260'), 'SERIES_UNKNOWN'],
    ['dygn i en kvartsserie', E31, swap(swap(e31('ONE', 'L633Q', { values: 1 }), 'DTM+324', 'DTM+324:202610010000202610020000:719'), 'DTM+354', 'DTM+354:1:804'), 'SERIES_RESOLUTION'],
    ['månad i en kvartsserie', E31, swap(swap(e31('ONE', 'L633Q', { values: 1 }), 'DTM+324', 'DTM+324:202610010000202611010000:719'), 'DTM+354', 'DTM+354:1:802'), 'SERIES_RESOLUTION'],
    ['två månader', E31, swap(swap(e31('ONE', 'L917'), 'DTM+324', 'DTM+324:202609010000202611010000:719'), 'DTM+354', 'DTM+354:2:802'), 'SERIES_RESOLUTION'],
    ['annan LIN', E31, swap(e31('ONE', 'L917'), 'LIN', 'LIN+++8716867000016:::9'), 'SERIES_LINE'],
  ])('håller %s', async (_label, app, series, reason) => {
    const message = receipt('E31', app, [series])
    expectHeld(await run(message), reason, 'ONE')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id }])
  })

  it.each([['en okänd avsändare', { TES: ['55555'] }, 'AREA_SENDER'], ['ett område utan känd nätägare', {}, 'AREA_OWNER']])('håller %s och svarar inte E49, i E31 och S03', async (_label, owners, reason) => {
    for (const [code, app, product] of [['E31', E31, 'L917'], ['S03', '23-DDQ-S03-S', 'L915']]) {
      io.known.owners = owners as Record<string, string[]>
      io.tables.ediel_message_events = []; io.tables.ediel_ack_transaction_results = []
      const message = receipt(code, app, [listedArea(code, 'ONE', product)])
      expectHeld(await run(message), reason, 'ONE')
      io.known.owners = { TES: [SENDER] }
      expect((await run(message)).rows).toMatchObject([approved('ONE')])
    }
  })

  it('godkänner månadens andelstal och håller bara den okända serien bredvid', async () => {
    const { rows, acks } = await run(receipt('E31', E31, [e31('LOSS', 'L918'), e31('ONE', 'L917'), swap(e31('OTHER', 'L917'), 'NAD+DDQ', 'NAD+DDQ+99999:SVK:260')]))
    expect(rows).toMatchObject([approved('LOSS'), approved('ONE'), held('OTHER', 'SERIES_UNCLEAR')])
    expect(acks).toEqual([CONTRL, APERAK, APERAK])
  })

  it('håller den avräkningsansvariges serie i stället för att låta databasen stoppa meddelandet', async () => {
    expectHeld(await run(receipt('E31', '23-DDX-E31-T', [e31('ONE', 'L633Q')], { gridOwner: 'x' })), 'SERIES_ROLE', 'ONE')
  })

  it.each([['23-DDK-E31-T', 'DDK', 'E16'], ['23-DDQ-E31-T', 'DDK', 'E16'], ['23-DDK-E31-T', 'DDQ', 'E16'], [E31, 'DDK', 'E33']])('behåller det tidigare skälet för %s till %s', async (app, role, reason) => {
    const { result, acks } = await run(receipt('E31', app, [e31('ONE', 'L633Q')], { role, gridOwner: 'x' }))
    expect(result.manualReviewReason).toBe(reason)
    expect(acks).not.toContainEqual(APERAK)
    expect(io.meter).not.toHaveBeenCalled()
  })
})

describe('handläggaren och omkörning', () => {
  const cases = [
    ['S05_PRODUCT', () => receipt('S05', S05, [s05('ONE', 'OKAND')]), 'Serien finns inte i produktlistan.'],
    ['SERIES_LINE', () => receipt('E31', E31, [swap(e31('ONE', 'L917'), 'LIN', 'LIN+++8716867000016:::9')]), 'LIN saknas eller stämmer inte'],
    ['SERIES_ROLE', () => receipt('S04', '23-DDK-S04-S', [listedArea('S04', 'ONE', 'L131')]), 'avsedd för en balansansvarig'],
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

  it.each(cases)('%s hålls också när uppgifterna om serien inte kan läsas', async (reason, build) => {
    io.broken.add('series')
    expectHeld(await run(build()), reason === 'SERIES_ROLE' ? reason : 'ANSWERS_UNREAD', 'ONE')
  })

  it.each(cases.slice(0, 2))('%s som redan är godkänt stoppas lugnt när tidigare svar inte kan läsas, och går igenom nästa gång', async (_reason, build) => {
    const message = build()
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', planned_response_type: 'positive_aperak', issue_codes: [] })
    const saved = structuredClone(io.tables.ediel_ack_transaction_results)
    io.broken.add('series')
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

  it('släpper fram andra databasfel också när tidigare svar inte kan läsas', async () => {
    io.broken.add('series')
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
    io.broken.add('series')
    expect((await run(cases[0][1]())).result).toMatchObject({ manualReviewReason: 'ANSWERS_UNREAD', ackIds: [] })
  })

  it('lämnar en varning i rätt bolag när databasen stoppar meddelandet, och bara en', async () => {
    const own = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string, args: Row) => name === 'gridex_persist_utilts_consumption_v1'
      ? Promise.resolve({ data: null, error: { message: 'utilts_consumption_identity_unsupported' } }) : own(name, args))
    const message = receipt('E31', E31, [e31('ONE', 'L917')])
    for (let i = 0; i < 2; i++) await expect(run(message)).rejects.toThrow('utilts_transaction_persistence_failed:utilts_consumption_identity_unsupported')
    expect(warnings()).toMatchObject([{ company_id: utiltsOwnerCompany, ediel_message_id: message.id, message: expect.stringContaining('Meddelandet kunde inte sparas i databasen.'),
      payload: { reason: 'UTILTS_NOT_SAVED', databaseReason: 'utilts_consumption_identity_unsupported' } }])
    expect(io.ack).not.toHaveBeenCalled()
  })

  it.each([['utilts_transaction_persistence_failed:utilts_source_binding_conflict', false, 1], ['e66_sg11_format_review_failed:x', false, 1], ['utilts_transaction_persistence_failed:canceling statement due to lock timeout', true, 0],
    ['e66_durable_request_scope_invalid', true, 0], ['Ediel-meddelande hittades inte', false, 0]] as const)('E66: %s (hämtas igen av sig själv: %s) ger %s varning', async (text, retried, count) => {
    const { noteUtiltsNotSaved } = await import('@/lib/ediel/flows/utiltsNotSaved')
    const message = receipt('E31', E31, [e31('ONE', 'L917')])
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

  it.each(cases.slice(0, 2))('%s ändrar inte ett meddelande som redan är godkänt', async (_reason, build) => {
    const message = build()
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', planned_response_type: 'positive_aperak', issue_codes: [] })
    expectApproved(await run(message), 'ONE')
  })

  it.each([['company_id', OTHER_COMPANY], ['environment', 'production'], ['source_message_id', 'other']])('lånar inget beslut med annat %s', async (field, value) => {
    const message = receipt('S05', S05, [s05('ONE', 'OKAND')])
    io.tables.ediel_ack_transaction_results.push({ company_id: message.company_id, environment: message.environment, source_message_id: message.id,
      source_transaction_id: 'ONE', disposition: 'accepted', [field]: value })
    expect((await run(message)).result.manualReviewReason).toBe('S05_PRODUCT')
  })
})
