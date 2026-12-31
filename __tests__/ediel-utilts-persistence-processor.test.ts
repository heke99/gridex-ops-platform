import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'
import { createUtiltsFinalValidationIo, qualifyUtiltsFixtureSource as registerFixtureSource, currentUtiltsActorQuery, declareFixtureE66Request, declaredFixtureE73Rpc, declaredFixtureE73RequestQuery, absentFixtureMeteringPermissionQuery, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { describe, beforeEach, expect, it, vi } from 'vitest'
import { processInboundUtiltsMessage } from '@/lib/ediel/flows/utiltsDataRequest.part-2'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { e72PointRequestMessage } from './helpers/utiltsE72PointRequest'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'
import {receivedUtiltsOwnerFixture,resetUtiltsCanonicalOwnerIo} from './helpers/utiltsCanonicalOwnerIo'
import {createHash} from 'node:crypto'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {segmentUntrimmedRaw,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import type { UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'

const io = vi.hoisted(() => ({ reuse: vi.fn(), timers: vi.fn(), get: vi.fn(), update: vi.fn(), event: vi.fn(), ack: vi.fn(), rpc: vi.fn(), from: vi.fn(), meter: vi.fn(), readiness: vi.fn(), bill: vi.fn(), complete: vi.fn(), findOutbound: vi.fn(), acknowledge: vi.fn(), syncOutbound: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async(...args:unknown[])=>{const message=await io.get(...args);if(!message)return message;if(args[0]!==message.id||message.execution_context_snapshot.receivedUtiltsContext.payloadHash!==hash(message.raw_payload))throw Error('fixture_actual_immutable_source_scope_required');return message}, updateEdielMessageStatus: io.update, createEdielMessageEvent: io.event, linkEdielMessage: vi.fn(), listEdielTestRuns: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/flows/shared', () => ({ ensureActorUserId: (id: string) => id }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: io.meter }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: io.readiness }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: io.bill, findOpenOutboundBySource: io.findOutbound, syncGridOwnerDataRequestReceivedFromEdiel: io.complete,
  applyEdielOutboundProviderStatus: io.acknowledge, syncGridOwnerDataRequestFromOutbound: io.syncOutbound }))
vi.mock('@/lib/ediel/matching', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/matching')>(),
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point-a'),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point-a'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer-a', siteId: 'site-a', gridOwnerId: 'owner-a' }),
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'request-a', request_scope: 'billing_underlay', response_payload: {}, customer_id: 'customer-a', metering_point_id: 'point-a' }),
}))
// Actual parsing/national rules, opaque initial/final owner, matching
// orchestration, contracts and ACK renderer run. Native/registry/identity and
// sink IO is explicitly modeled; this grants no native/legal acceptance proof.
let sourceOrdinal=0
let declaredSources=new WeakSet<object>()
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
let results: unknown[] | undefined
beforeEach(() => {
  vi.clearAllMocks();resetUtiltsCanonicalOwnerIo();sourceOrdinal=0;declaredSources=new WeakSet();results = []; io.findOutbound.mockResolvedValue(null); io.complete.mockResolvedValue(null)
  io.update.mockResolvedValue(null); io.event.mockResolvedValue(null)
  io.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'meter-value' } }); io.bill.mockResolvedValue({ id: 'underlay' })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: `ack-${ackFamily}` }))
  const finalValidationIo = createUtiltsFinalValidationIo()
  // Model the reserved response per source transaction. Native persistence is proved separately.
  const ackPlans = new Map<string, string>()
  const finalizedAcks = new Map<string, string>()
  const ackKey = (...parts: unknown[]) => JSON.stringify(parts)
  io.rpc.mockImplementation((name, args) => {
    const canonical = finalValidationIo(name, args)
    if (canonical) return canonical
    const e73 = declaredFixtureE73Rpc(name, args)
    if (e73) return e73
    const input = name === 'gridex_persist_utilts_consumption_v1' ? { companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: args.p_source_message_id, messageCode: args.p_message_code, rawPayload: args.p_raw_payload, transactions: args.p_transactions, contracts: args.p_transactions.map((t: { consumptionContract: unknown }) => t.consumptionContract) } as UtiltsBoundPersistenceInput : null
    if (input) {
      const rows = bindingRpcRows(input, results) as { transactionId: string; responseType: string }[]
      for (const row of rows) {
        ackPlans.set(ackKey(input.companyId, input.environment, input.sourceMessageId, row.transactionId), row.responseType)
      }
      const response = { data: rows, error: null }
      return Object.assign(Promise.resolve(response), { abortSignal: () => Promise.resolve(response) })
    }
    if (name === 'gridex_finalize_utilts_transaction_ack_v1') {
      const key = ackKey(args.p_company_id, args.p_environment, args.p_source_message_id, args.p_transaction_id)
      const current = finalizedAcks.get(key)
      if (ackPlans.get(key) !== args.p_response_type || !args.p_response_message_id ||
          (current && current !== args.p_response_message_id)) {
        return Promise.resolve({ data: { status: 'conflict' }, error: null, status: 200 })
      }
      finalizedAcks.set(key, args.p_response_message_id)
      return Promise.resolve({
        data: { status: current ? 'already_finalized' : 'finalized', responseMessageId: args.p_response_message_id },
        error: null,
        status: 200,
      })
    }
    // 25.12: databasens prov av filen har egna prov. Här prövas behandlingen när filen inte hålls.
    if (name === 'gridex_open_e66_not_stored_case_v1') return Promise.resolve({ data: false, error: null })
    // SIM-01, SIM-03: egna prov i r4456-e66-series-basis. Här är avsändaren och leveransen rätt.
    if (name === 'gridex_read_e66_series_basis_v1') return Promise.resolve({ error: null, data: (args.p_series as { transactionId: string }[])
      .map(({ transactionId }) => ({ transactionId, foreignSender: false, outsideSupply: false })) })
    return Promise.resolve({ data: null, error: { message: 'unavailable' } })
  })
  io.timers.mockResolvedValue({error:null})
  io.from.mockImplementation((table: string) => {
    if (table === 'ediel_inbound_business_decisions') {
      const decision = {update:vi.fn(),eq:vi.fn(),is:vi.fn(),error:null}
      decision.update.mockReturnValue(decision)
      decision.eq.mockReturnValue(decision)
      decision.is.mockReturnValue(decision)
      return decision
    }
    if (table === 'ediel_sla_timers') return {upsert:io.timers}
    const actor=currentUtiltsActorQuery(table);if(actor)return actor
    const request=declaredFixtureE73RequestQuery(table); if(request)return request
    const permission=absentFixtureMeteringPermissionQuery(table); if(permission)return permission
    const q = { select: () => q, eq: () => q, is: () => q, in: () => q, lte: () => q, limit: () => q, update: () => q,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === 'ediel_ack_transaction_results' ? [{ id: 'ack-row' }] : [], count: 0, error: null }).then(resolve) }
    return q
  })
})
/** Declare synthetic TEST original bytes before the modeled database insert.
 * Older wires had ACK-request1 at UNB/0031 but omitted TEST at UNB/0035;
 * row.env is not allowed to reinterpret that physical production original. */
function declaredTestSource(message:EdielMessageRow, requestOverrides?:Record<string,unknown>, receivedReference?:string, sentRole: 'DDQ'|'DGI' = 'DDQ'):EdielMessageRow{
 if(declaredSources.has(message))return message
 const missingTenant=message.company_id===null
 if(message.environment==='test'&&message.raw_payload){
  const tokens=tokenizeEdifact(message.raw_payload),unbs=tokens.segments.filter(t=>t.tag==='UNB')
  if(unbs.length===1){const raw=segmentUntrimmedRaw(unbs[0]);if(raw.endsWith('++1'))message.raw_payload=message.raw_payload.replace(raw,raw+'++1')}
 }
 // Each separate synthetic reception is its own immutable source row, including
 // the agency89/agency9 pair in one case. No hash-changing replay is fabricated.
 declareFixtureE66Request(message,requestOverrides,receivedReference,sentRole)
 Object.assign(message,receivedUtiltsOwnerFixture(message))
 message.id='22222222-2222-4222-8222-'+String(++sourceOrdinal).padStart(12,'0')
 const captured=message.execution_context_snapshot as {receivedUtiltsContext:{sourceMessageId:string;companyId:string|null}}
 captured.receivedUtiltsContext.sourceMessageId=message.id
 if(missingTenant){message.company_id=null;captured.receivedUtiltsContext.companyId=null}
 registerFixtureSource(message)
 declaredSources.add(message)
 return message
}
function incoming(held = false, mixed = false, date = '2026-10-01') {
  const message = held ? observationHandoffMessage(date) : energyHandoffMessage(date)
  if(date<'2026-10-01')message.raw_payload=message.raw_payload!.replace('QTY+220:11000','QTY+220:10500')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  if (mixed) {
    if (held) {
      // U15 requires a compatible quarter batch. The reading-bearing IDE still
      // requires authentic structural inventory; equal resolution never grants it.
      message.application_reference = '23-DDQ-E66-T'
      message.raw_payload = message.raw_payload!.replace('23-DDQ-E66-S','23-DDQ-E66-T')
        .replace('DTM+354:1:802','DTM+354:15:806')
        .replace('202607010000202608010000:719','202607010000202607010015:719')
        .replace('DTM+597:202608010000:203','DTM+597:202607010020:203')
        .replace('DTM+597:202608010000:203','DTM+597:202607010015:203')
    }
    const lines = message.raw_payload!.split('\n')
    const energy = energyHandoffMessage().raw_payload!.split('\n')
    const second = energy.slice(energy.findIndex(line => line.startsWith('IDE+24')), energy.findIndex(line => line.startsWith('UNT+')))
      .map(line => line.replace('GRIDEX2607E66001', 'GRIDEX2607E66002').replace('QTY+136:500', 'QTY+136:7'))
    const close = lines.findIndex(line => line.startsWith('UNT+'))
    lines.splice(close, 0, ...second); lines[close + second.length] = `UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
    message.raw_payload = lines.join('\n')
  }
  return message
}
const accepted = (id: string) => ({ transactionId: id, disposition: 'accepted', responseType: 'positive_aperak', persistenceStatus: 'persisted' })
const failed = { transactionId: 'GRIDEX2607E66001', disposition: 'processability_rejected', responseType: 'utilts_err', persistenceStatus: 'failed', issueCodes: ['UTILTS_PERSISTENCE_FAILED'] }
it('persists an own QTY unit guide rejection before drafting its negative ACK',async()=>{
  const message=incoming()
  message.raw_payload=recountEdifactUnt(message.raw_payload!.replace("QTY+136:500'","QTY+136:500:MWH'"))
  io.get.mockResolvedValue(declaredTestSource(message))
  results=[{transactionId:'GRIDEX2607E66001',disposition:'guide_rejected',responseType:'negative_aperak',persistenceStatus:'not_applicable'}]
  await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
  expect(io.rpc).toHaveBeenCalledWith('gridex_persist_utilts_consumption_v1',expect.objectContaining({p_transactions:expect.arrayContaining([expect.objectContaining({disposition:'guide_rejected',responseType:'negative_aperak'})])}))
  expect(io.ack.mock.calls.filter(([call])=>call.ackFamily==='APERAK')).toHaveLength(1)
  expect(io.rpc).toHaveBeenCalledWith('gridex_finalize_utilts_transaction_ack_v1', expect.objectContaining({
    p_source_message_id: message.id,
    p_transaction_id: 'GRIDEX2607E66001',
    p_response_type: 'negative_aperak',
    p_response_message_id: 'ack-APERAK',
  }))
  expect(io.meter).not.toHaveBeenCalled();expect(io.bill).not.toHaveBeenCalled()
})
// R44.3 E16, U 25.A-5 pp.20 n.8,53. SG2 is the recipient role. The DDK
// and DDQ identities after IDE belong to the product, not to that role.
function e31Receipt(app: string, role: string, qty?: string, counts = false,
  rows?: { id: string; values: readonly string[] }[], distinct?: { id: string; interchange: string }) {
  const tim = app.endsWith('-T')
  const transactions = rows ?? [{ id: 'OWN', values: ['QTY+136:' + (qty ?? (tim ? '2' : '-1204'))] }]
  const raw = EdifactEnvelopeCodec.encode({
    sender: '91100', receiver: '21660', interchangeReference: distinct?.interchange ?? 'E16TEST', applicationReference: app,
    acknowledgementRequest: false, environment: 'test', createdAt: new Date('2026-11-07T15:07:00Z'),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      'BGM+E31::260+DOC+9+AB', 'DTM+137:202611071603:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260',
      'NAD+MS+91100:SVK:260', 'NAD+MR+21660:SVK:260', 'NAD+' + role,
      ...transactions.flatMap(({ id, values }) => [
        'IDE+24+' + id, 'LOC+239+TES:SVK:260', 'NAD+DDK+77777:SVK:260', 'NAD+DDQ+21660:SVK:260',
        'LIN+++8716867000030:::9',
        tim ? 'PIA+1+Z01:PC:SVK:260+U65:PT:SVK:260+Z06:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'
          : 'PIA+1+Z04:PC:SVK:260+U85:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260',
        tim ? 'DTM+324:202610010000202610010015:719' : 'DTM+324:202610010000202611010000:719',
        tim ? 'DTM+354:15:806' : 'DTM+354:1:802', 'DTM+368:202611010000:203',
        tim ? 'STS+7++E44::260' : 'STS+7++E43::260', 'MEA+AAZ++KWH', 'CCI+++E02::260',
        tim ? 'CAV+E02::260' : 'CAV+E01::260', 'CCI+++E12::260', tim ? 'CAV+E18::260' : 'CAV+E17::260',
        ...(counts ? ['CCI+++Z01:SVK:260', 'CAV+:::17'] : []),
        'SEQ++1', ...values,
        ...(counts ? ['CCI+++Z01:SVK:260', 'CAV+:::12'] : []),
      ]),
    ] }],
  })
  const original = receivedUtiltsOwnerFixture({
    ...observationHandoffMessage('2026-11-07'), message_code: 'E31', application_reference: app,
    metering_point_id: null, grid_owner_id: '00000000-0000-4000-8000-000000000003',
    sender_ediel_id: '91100', receiver_ediel_id: '21660', raw_payload: raw,
  })
  return registerFixtureSource(distinct ? { ...original, id: distinct.id, interchange_reference: distinct.interchange } : original)
}

// FK-U-F-061-1-06. Each SG11 needs its own energy, even beside a valid IDE.
for (const badFirst of [true, false]) {
  it.each([
    ['missing', [], '41'],
    ['other qualifier', ['QTY+135:1204'], '41'],
    ['other SEQ', ['QTY+136:-1204', 'SEQ++2', 'QTY+135:1204'], '41'],
    ['invalid', ['QTY+136:2.1.1'], '42'],
  ] as const)(`E31 field 516 %s badFirst=${badFirst}`, (_label, values, ercCode) => {
    const bad = { id: 'BAD', values }
    const good = { id: 'GOOD', values: ['QTY+136:-1204'] }
    const message = e31Receipt('23-DDQ-E31-S', 'DDQ', undefined, false, badFirst ? [bad, good] : [good, bad])
    const result = runUtiltsRuntimeForMessage(message)
    expect(result.transactionDispositions[badFirst ? 1 : 0]).toMatchObject({
      transactionId: 'GOOD', disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [],
    })
    expect(result.transactionDispositions[badFirst ? 0 : 1]).toMatchObject({
      transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak',
    })
    expect(result.ackPlan.aperakApplicationErrors).toEqual([
      expect.objectContaining({ ercCode, fieldCode: '516', referenceQualifier: 'ACW', referenceNumber: 'BAD',
        text: ercCode === '41' ? 'MANDATORY FIELD MISSING' : 'INCORRECT DATA 2.1.1' }),
    ])
    expect(result.ackPlan.utiltsErrCodes).toEqual([])
  })
}

it('E31 counts only QTY+136 as interval energy in field 516', () => {
  const message = e31Receipt('23-DDX-E31-T', 'DDX', undefined, false, [
    { id: 'OWN', values: ['QTY+136:2', 'QTY+135:2'] },
  ])
  const result = runUtiltsRuntimeForMessage(message)
  expect(result.transactionDispositions).toMatchObject([{ transactionId: 'OWN', disposition: 'accepted' }])
  expect(result.ackPlan.utiltsErrCodes).toEqual([])
})

// FK-U-F-061-1-06, U pp.36,57,61. Sign monitoring is separate from application rejection.
it.each(['-1204', '1204'])('E31 L917 keeps field 516 (%s) distinct from SG7 and SG12 point counts', qty => {
  const message = e31Receipt('23-DDQ-E31-S', 'DDQ', qty, true)
  const result = runUtiltsRuntimeForMessage(message)
  expect(result.transactionDispositions).toMatchObject([
    { transactionId: 'OWN', disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [] },
  ])
  expect(result.ackPlan).toMatchObject({
    aperakOutcome: 'positive', aperakApplicationErrors: [], shouldSendUtiltsErr: false, utiltsErrCodes: [],
  })
})

it('E16 routes a proven unknown physical process to a separate field 311 review without an owned APERAK', async () => {
  const message = e31Receipt('23-DDQ-E31-Z', 'DDQ')
  io.get.mockResolvedValue(message)
  const { resolveCanonicalRuntimeDecisionWithRegistry } = await import('@/lib/ediel/core/runtimeDecision')
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message)
  expect(decision.applicationDecision).toBe('manual_review')
  expect(decision.policy).toBeNull()
  expect(decision.responsePlan).toEqual([expect.objectContaining({ family: 'CONTRL', outcome: 'positive' })])
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({
    actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalDecision: decision,
  })
  expect(result).toMatchObject({ internalReviewRequired: true, manualReviewReason: 'E31_BPI', ackIds: [] })
  expect(io.event.mock.calls.at(-1)?.[0]).toMatchObject({
    edielMessageId: message.id, eventStatus: 'warning', payload: { reason: 'E31_BPI', field: '311', reviewRequired: true },
  })
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
  io.get.mockResolvedValue(e31Receipt('23-DDQ-E31-S', 'DDQ'))
  await expect(processInboundUtiltsMessageByCanonicalPolicy({
    actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalDecision: decision,
  })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
})

it('rechecks identical E31 content on the current row before routing field 311', async () => {
  const message = e31Receipt('23-DDQ-E31-Z', 'DDQ')
  io.get.mockResolvedValue(message)
  const registry = await import('@/lib/ediel/core/runtimeDecision')
  const retained = await registry.resolveCanonicalRuntimeDecisionWithRegistry({
    ...message, id: '22222222-2222-4222-8222-000000000022', company_id: '22222222-2222-4222-8222-000000000023',
  })
  expect(retained.policy).toBeNull()
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const resolver = vi.spyOn(registry, 'resolveCanonicalRuntimeDecisionWithRegistry')
    .mockRejectedValueOnce(new Error('fresh_lookup_failed'))
  try {
    await expect(processInboundUtiltsMessageByCanonicalPolicy({
      actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalDecision: retained,
    })).rejects.toThrow('fresh_lookup_failed')
    expect(resolver).toHaveBeenCalledWith(message, {}, { deferInitialUtiltsRuntime: true })
    expect(io.event).not.toHaveBeenCalled()
    expect(io.ack).not.toHaveBeenCalled()
  } finally {
    resolver.mockRestore()
  }
})

it.each([
  // The owner decided (R44.5.6, SV.06): E31-T to a supplier alone is received like other E31.
  ['23-DDQ-E31-T', 'DDQ', false],
  ['23-DDQ-E31-T', 'DDK', true],
  ['23-DDK-E31-T', 'DDK', true],
  ['23-DDX-E31-T', 'DDQ', true],
  ['23-DDQ-E31-T', 'DDX', true],
  // Not E16, but the database cannot store the settlement party's series and stopped the whole message.
  ['23-DDX-E31-T', 'DDX', 'area'],
  ['23-DDQ-E31-S', 'DDQ', false],
] as const)('E16 routes %s with own SG2 %s before persistence and ACK', async (app, role, held) => {
  const message = e31Receipt(app, role)
  io.get.mockResolvedValue(message)
  results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const rows = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1].p_transactions
  const finalized = io.rpc.mock.calls.filter(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1')
  const acks = io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])
  expect(result.internalReviewRequired).toBe(held !== false)
  if (held === 'area') {
    expect(rows).toMatchObject([{ transactionId: 'OWN', disposition: 'internal_review', responseType: 'none', issueCodes: ['SERIES_ROLE'] }])
    expect(acks).toEqual([['CONTRL', 'positive']])
    expect(result.manualReviewReason).toBe('SERIES_ROLE')
  } else if (held) {
    expect(rows).toMatchObject([{ transactionId: 'OWN', disposition: 'internal_review', responseType: 'none', quantities: [] }])
    expect(acks).toEqual([['CONTRL', 'positive']])
    expect(finalized).toEqual([])
    expect(result.manualReviewReason).toBe('E16')
    expect(io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime).toMatchObject({
      internalReviewRequired: true, manualReviewReason: 'E16', ackPlan: { aperakApplicationErrors: [], shouldSendAperak: false },
    })
    expect(io.event.mock.calls.at(-1)?.[0]).toMatchObject({ eventStatus: 'warning', message: expect.stringContaining('mottagarroll') })
  } else {
    expect(rows).toMatchObject([{ transactionId: 'OWN', disposition: 'accepted', responseType: 'positive_aperak' }])
    expect(acks).toEqual([['CONTRL', 'positive'], ['APERAK', 'positive']])
    expect(finalized.map(([, args]) => args.p_response_type)).toEqual(['positive_aperak'])
  }
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it.each([['23-DDQ-E31-S', 'DDQ', false], ['23-DDQ-E31-T', 'DDQ', false], ['23-DDQ-E31-T', 'DDK', true]] as const)(
  'E16 resolves %s to %s afresh when given a policy without an initial decision', async (app, role, held) => {
    const message = e31Receipt(app, role)
    io.get.mockResolvedValue(message)
    results = undefined
    const { resolveCanonicalMessagePolicy } = await import('@/lib/ediel/core/messagePolicy')
    const { resolveCanonicalRuntimeDecisionWithRegistry } = await import('@/lib/ediel/core/runtimeDecision')
    const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
    const canonicalPolicy = resolveCanonicalMessagePolicy(message)
    expect(canonicalPolicy?.code).toBe('E31')
    const input = { actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalPolicy }
    // A real retained decision must still own its exact policy object.
    const canonicalDecision = await resolveCanonicalRuntimeDecisionWithRegistry(message)
    expect(canonicalDecision.policy).not.toBe(canonicalPolicy)
    await expect(processInboundUtiltsMessageByCanonicalPolicy({ ...input, canonicalDecision }))
      .rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
    expect(io.ack).not.toHaveBeenCalled()
    const result = await processInboundUtiltsMessageByCanonicalPolicy(input)
    expect(result.internalReviewRequired).toBe(held)
    expect(io.ack.mock.calls.map(([a]) => [a.ackFamily, a.outcome])).toEqual(held
      ? [['CONTRL', 'positive']] : [['CONTRL', 'positive'], ['APERAK', 'positive']])
  },
)

it('E16 preserves a real syntax rejection before considering the TIM recipient', async () => {
  const message = e31Receipt('23-DDQ-E31-T', 'DDQ', '')
  // inboundProcessing returns on syntax rejection, before a business policy
  // exists. The business dispatcher requires an admitted policy.
  const { resolveCanonicalRuntimeDecisionWithRegistry } = await import('@/lib/ediel/core/runtimeDecision')
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message)
  expect(decision.syntaxDecision).toBe('rejected')
  expect(decision.policy).toBeNull()
  expect(decision.responsePlan).toEqual([expect.objectContaining({ family: 'CONTRL', outcome: 'negative' })])
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
})

it.each([['23-DDK-E31-T', 'mottagarroll'], ['23-DDQ-E31-Z', '311'], ['23-DDK-E31-S', 'balansansvarig']])(
  'E16 operator sees the held E31 reason for %s instead of a processed billing notice', async (app, reason) => {
    const message = e31Receipt(app, 'DDQ')
    io.get.mockResolvedValue(message)
    results = undefined
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    const result = await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(result).toMatchObject({ messageId: message.id, kind: 'inbound_utilts', processed: false,
      summary: expect.stringContaining(reason) })
    expect(io.ack.mock.calls.some(([a]) => a.ackFamily === 'APERAK')).toBe(false)
    expect(io.from.mock.calls.some(([table]) => table === 'ediel_inbound_business_decisions')).toBe(false)
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
  },
)

function directS07() {
  const message = incoming(false, false, '2026-12-10')
  message.message_code = 'S07'
  message.application_reference = '23-DDQ-S07-T'
  message.metering_point_id = 'point-a'
  message.grid_owner_data_request_id = 'request-a'
  message.raw_payload = message.raw_payload!.replace('BGM+E66::260', 'BGM+S07:SVK:260')
    .replace('23-DDQ-E66-', '23-DDQ-S07-')
  return declaredTestSource(message)
}

it('AV09 directs an S07 metering call to manual review without matching a permission or claiming a write', async () => {
  const message = directS07()
  io.get.mockResolvedValue(message)
  results = undefined
  const technical = vi.fn().mockResolvedValue(null)
  const result = await processInboundUtiltsMessage({
    actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, tryDurableE66TechnicalRejection: technical,
  })
  expect(result).toMatchObject({
    internalReviewRequired: true, matchedDataRequest: null, outboundRequestId: null,
    ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null,
  })
  expect(io.update.mock.calls.at(-1)?.[0].validationReport).toMatchObject({
    utiltsRuntime: {
      internalReviewRequired: true, manualReviewReason: 'AV09',
      s07Review: { transactions: [{ readingCount: 0, energyCount: 1, readingDates: [] }] },
    },
    utiltsSideEffectPolicy: { meteringValueIngestAllowed: false, billingConsumptionAllowed: false },
  })
  expect(io.event.mock.calls.at(-1)?.[0]).toMatchObject({
    eventStatus: 'warning', message: expect.stringContaining('bilateral'),
    payload: { meteringValuesCreated: false, billingUnderlayCreated: false },
  })
  expect(io.event.mock.calls.some(([event]) => event.message.includes('mätvärden sparades'))).toBe(false)
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toEqual(['CONTRL', 'APERAK'])
  expect(io.from.mock.calls.some(([table]) => ['metering_permission_sites', 'metering_permissions'].includes(table))).toBe(false)
  expect(technical).not.toHaveBeenCalled()
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled()
  expect(io.complete).not.toHaveBeenCalled()
})

it.each(['company_id', 'environment', 'message_code'] as const)(
  'AV09 refuses a changed %s on the canonical S07 read', async field => {
    const message = directS07()
    io.get.mockResolvedValueOnce(message).mockResolvedValue({
      ...message, [field]: field === 'environment' ? 'production' : field === 'message_code' ? 'E66' : 'other',
    })
    await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .rejects.toThrow('utilts_inbound_policy_context_mismatch')
    for (const effect of [io.update, io.ack, io.event, io.meter, io.bill, io.complete]) expect(effect).not.toHaveBeenCalled()
  },
)

it('holds an S07 without BGM code-list qualifier SVK before business persistence', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.message_code = 'S07'; message.application_reference = '23-DDQ-S07-S'
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('BGM+E66::260', 'BGM+S07::260')
    .replace('23-DDQ-E66-S', '23-DDQ-S07-S')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0].draft)).toContain('202')
})
it('rejects a wrong E66 BGM document agency as field 202 before business persistence', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('BGM+E66::260', 'BGM+E66::999')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('202')
})
it('keeps own field208 rejection and answers it from our own resolved legal identity, not the unqualified agency', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('NAD+MR+21660:SVK:260', 'NAD+MR+21660:SVK:999')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.validation.issues).toContainEqual(expect.objectContaining({aperakErcCode:'42', aperakFieldCode:'208', aperakText:'INCORRECT DATA 999'}))
  expect(runtime.transactionDispositions).toMatchObject([{disposition:'guide_rejected',responseType:'negative_aperak'}])
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([['CONTRL','positive'],['APERAK','negative']])
  const aperak = String(io.ack.mock.calls[1][0].draft?.rawPayload)
  expect(aperak).toContain("NAD+MS+21660:SVK:260"); expect(aperak).not.toContain(':999'); expect(aperak).toContain('208')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  const facet=JSON.parse(io.rpc.mock.calls.find(([name])=>name==='gridex_record_utilts_source_validation_v4')![1].p_header_facts_text)
  expect(facet.applicationErrors).toContainEqual(expect.objectContaining({ercCode:'42',fieldCode:'208',text:'INCORRECT DATA 999'}))
  // The APERAK names our resolved legal identity, never the unqualified agency.
})

it('routes six-digit receiver SVK identifier at 208 to negative APERAK without business effects', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('NAD+MR+21660:SVK:260', 'NAD+MR+216600:SVK:260')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0].draft)).toContain('208')
})
it('routes a bad agency-305 receiver GLN at 208 to negative APERAK without business effects', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('NAD+MR+21660:SVK:260', 'NAD+MR+7359990000014::305')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0].draft)).toContain('208')
})
it('routes unknown subordinate header NAD role 509 to negative APERAK without business effects', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace("NAD+DDQ'", "NAD+BAD'")
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0].draft)).toContain('509')
})
it('rejects a blank E66 BGM document identifier as field 203 before business persistence', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('GRIDEX2607E66MSG001+9+AB', '+9+AB')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('203')
})
it('rejects an invalid E66 message function as field 204 before business persistence', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('GRIDEX2607E66MSG001+9+AB', 'GRIDEX2607E66MSG001+XX+AB')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('204')
})
it('rejects an impossible E66 message date as field 205 before business persistence', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('DTM+137:202609301811:203', 'DTM+137:202602301811:203')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('205')
})
it('keeps an E66 without timezone out of meter and billing effects and emits only field 206 APERAK', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace("DTM+735:?+0200:406'\n", '').replace('UNT+35+1', 'UNT+34+1')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('206')
})
it('saves no E66 business effect and emits only field 313 negative APERAK for a bad header', async () => {
  const message = observationHandoffMessage('2026-09-30')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = message.raw_payload!.replace('GRIDEX2607E66MSG001+9+AB', 'GRIDEX2607E66MSG001+9+XX')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]

  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(persisted?.p_transactions[0].quantities).toHaveLength(3)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  const negative = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0]
  expect(JSON.stringify(negative.draft)).toContain('313')
})
for (const mixed of [false, true]) it(`processor holds internal persistence failure${mixed ? ' with accepted sibling' : ''} before ACK or sinks`, async () => {
  const message = incoming(false, mixed); io.get.mockResolvedValue(declaredTestSource(message))
  results = mixed ? [failed, accepted('GRIDEX2607E66002')] : [failed]
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_consumption_binding_conflict:persistence_failed')
  expect(io.rpc).toHaveBeenCalledWith('gridex_persist_utilts_consumption_v1', expect.objectContaining({ p_company_id: message.company_id, p_source_message_id: message.id }))
  expect(io.ack).not.toHaveBeenCalled(); expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
for (const invalid of ['missing', 'duplicate', 'unrelated', 'contradictory']) it(`real processor rejects ${invalid} persistence evidence before ACK or completion`, async () => {
  const message = incoming(); io.get.mockResolvedValue(declaredTestSource(message))
  if (invalid === 'duplicate') results = [accepted('GRIDEX2607E66001'), accepted('GRIDEX2607E66001')]
  if (invalid === 'unrelated') results = [accepted('OTHER')]
  if (invalid === 'contradictory') results = [{ ...accepted('GRIDEX2607E66001'), disposition: 'internal_review' }]
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_transaction_persistence_invalid_result')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.ack).not.toHaveBeenCalled(); expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('held sibling keeps its empty persisted quantities and no positive ACK while accepted sibling persists', async () => {
  const message = incoming(true, true); io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'internal_review', responseType: 'none', persistenceStatus: 'not_applicable' }, accepted('GRIDEX2607E66002')]
  const result = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(result.internalReviewRequired).toBe(true)
  const call = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')!
  expect(call[1].p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'internal_review', quantities: [] }, { transactionId: 'GRIDEX2607E66002', disposition: 'accepted', quantities: [{ value: '7' }] }])
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(1)
  expect(JSON.stringify(aperaks[0][0].draft)).toContain('GRIDEX2607E66002')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
})
it('real inbound keeps a guide-invalid E66 IDE separate from a valid sibling through persistence and ACK', async () => {
  const message = incoming(true, true)
  message.raw_payload = message.raw_payload!.replace('LOC+172+735999260731000007::9', 'LOC+175+735999260731000007::260')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1].p_transactions
  expect(persisted).toMatchObject([
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' },
    { transactionId: 'GRIDEX2607E66002', disposition: 'accepted', responseType: 'positive_aperak' },
  ])
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')).toHaveLength(2)
  expect(io.meter).toHaveBeenCalledTimes(1); expect(io.bill).toHaveBeenCalledTimes(1)
  expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'GRIDEX2607E66002', quantityKwh: '7' }))
  expect(io.complete).not.toHaveBeenCalled()
})
it('routes a supplied invalid E66 LOC+172 identity to 209 without consuming its IDE', async () => {
  const message = incoming(true, true, '2026-10-15')
  message.raw_payload = message.raw_payload!.replace('LOC+172+735999260731000007::9', 'LOC+172+735999260731000008::9')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1]
  expect(persisted.p_company_id).toBe(message.company_id)
  expect(persisted.p_transactions).toMatchObject([
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' },
    { transactionId: 'GRIDEX2607E66002', disposition: 'accepted', responseType: 'positive_aperak' },
  ])
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(2)
  expect(JSON.stringify(aperaks[0][0].draft)).toContain('209')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).toHaveBeenCalledTimes(1); expect(io.bill).toHaveBeenCalledTimes(1)
  expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'GRIDEX2607E66002', quantityKwh: '7' }))
  expect(io.complete).not.toHaveBeenCalled()
})
it.each([['E30', 'invalid'], ['E30', 'missing'], ['S07', 'invalid'], ['S07', 'missing']] as const)(
  'routes %s LOC+172 %s to 209 with no business effects', async (code, defect) => {
  const message = incoming(true, false, '2026-10-15')
  message.message_code = code
  message.application_reference = code === 'E30' ? '23-MDR-E30-S' : '23-DDQ-S07-S'
  message.raw_payload = message.raw_payload!
    .replace('BGM+E66::260', code === 'S07' ? 'BGM+S07:SVK:260' : 'BGM+E30::260')
    .replace('23-DDQ-E66-S', message.application_reference)
    .replace('LOC+172+735999260731000007::9', defect === 'invalid' ? 'LOC+172+735999260731000008::9' : '')
  message.raw_payload = recountEdifactUnt(message.raw_payload)
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1]
  expect(persisted.p_company_id).toBe(message.company_id)
  expect(persisted.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  const aperak = io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')
  expect(JSON.stringify(aperak?.[0].draft)).toContain('209')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  })
it('routes invalid October S01 LOC+175 to tenant-bound 533 negative APERAK without business effects', async () => {
  const message = incoming(true, false, '2026-10-15')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = message.raw_payload!
    .replace('BGM+E66::260', 'BGM+S01:SVK:260')
    .replace('23-DDQ-E66-S', '23-DDK-S01-S')
    .replace('LOC+172+735999260731000007::9', 'LOC+175+735999260731000008::9')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')?.[0].draft)).toContain('533')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds a guide-valid E72 agency-89 request before positive point authority, preserving agency-9 requests', async () => {
  const message = e72PointRequestMessage('tenant-a', '89')
  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.validation.ok, JSON.stringify(runtime.validation.issues)).toBe(true)
  expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(result.internalReviewRequired).toBe(true)
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'internal_review', responseType: 'none', quantities: [],
    consumptionContract: { observations: [] } }])
  expect(io.ack.mock.calls.every(([call]) => call.ackFamily === 'CONTRL')).toBe(true)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  const agency9Source=declaredTestSource(e72PointRequestMessage())
  io.get.mockResolvedValue(agency9Source)
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: agency9Source.id })
  const point = io.rpc.mock.calls.filter(([name]) => name === 'gridex_persist_utilts_consumption_v1').at(-1)?.[1]
  expect(point?.p_transactions).toMatchObject([{ disposition: 'accepted', responseType: 'positive_aperak', quantities: [] }])
  expect(io.ack.mock.calls.some(([call]) => call.ackFamily === 'APERAK' && call.outcome === 'positive')).toBe(true)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds a permitted inbound E72 request with unowned physical agency 89 before a positive ACK', async () => {
  const message = e72PointRequestMessage('tenant-a', '89')
  expect(runUtiltsRuntimeForMessage(message).transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(result.internalReviewRequired).toBe(true)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'internal_review', responseType: 'none', quantities: [] }])
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('APERAK')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('the real supplier-side admission refuses outbound-only E73 as an inbound fixture before effects', async () => {
  const message = e72PointRequestMessage()
  message.message_code = 'E73'; message.application_reference = '23-DDQ-E66-S'
  message.raw_payload = message.raw_payload!.replace('BGM+E72::260', 'BGM+E73::260')
    .replace('23-MDR-E30-S', '23-DDQ-E66-S').replace("NAD+MDR'", "NAD+DDQ'").replace("RFF+E30'", "RFF+E66'")
  declaredTestSource(message)
  const { resolveCanonicalRuntimeDecisionWithRegistry } = await import('@/lib/ediel/core/runtimeDecision')
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message)
  expect(decision.applicationDecision).toBe('manual_review')
  expect(decision.issues).toContainEqual(expect.objectContaining({code:'CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE',
    description:'canonical_source_direction_not_allowed:E73:inbound:outbound'}))
  expect(decision.responsePlan.some(item => item.family === 'APERAK' && item.outcome === 'positive')).toBe(false)
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled(); expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
})
// A qualified L359 aggregate sibling and an explicitly LOCALUNQUALIFIED X50
// object probe. X50 itself is catalogued; its full product combination is not
// asserted to be a national product. Unknown ownership must HOLD, never become
// a national data error merely because this catalogue has no matching row.
function s01ObjectAndAggregate(message: EdielMessageRow, order: 'object-first' | 'point-first', negative = false, objectOnly = false) {
  const objectId = order === 'object-first' ? 'GRIDEX2607E66001' : 'GRIDEX2607E66002'
  const aggregateId = order === 'object-first' ? 'GRIDEX2607E66002' : 'GRIDEX2607E66001'
  const object = { transactionId: objectId, latestUpdateDate: '202607010020', quantity: '7' }
  const aggregate = { transactionId: aggregateId, latestUpdateDate: '202607010040', quantity: '500' }
  const raw = s01L359AggregateWire(message.raw_payload!, objectOnly ? [object] : order === 'object-first' ? [object, aggregate] : [aggregate, object])
  const lines = raw.split('\n'), start = lines.findIndex(line => line === `IDE+24+${objectId}'`)
  const end = lines.findIndex((line, index) => index > start && /^(IDE|UNT)\+/.test(line))
  lines.splice(start, end - start, ...lines.slice(start, end).map(line => line.replace('Z02:OT:', 'X50:OT:')))
  lines.splice(start + 1, 0, "LOC+175+735999260731000007::9'")
  if (negative) {
    const sibling = lines.findIndex(line => line === `IDE+24+${aggregateId}'`)
    lines.splice(sibling + 1, 0, "LOC+172+735999260731000007::9'")
  }
  return recountEdifactUnt(lines.join('\n'))
}
it('holds a LOCALUNQUALIFIED S01 X50 object without an owned regulating object and never reserves a positive point ACK', async () => {
  const message = incoming(false, false, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = s01ObjectAndAggregate(message, 'object-first', false, true)
  io.get.mockResolvedValue(declaredTestSource(message))
  results = undefined // The RPC fixture echoes the actual prepared disposition.
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(result.internalReviewRequired).toBe(true)
  expect(persisted?.p_transactions).toMatchObject([{ disposition: 'internal_review', responseType: 'none',
    meteringPointId: null, externalMeteringPointId: null, quantities: [] }])
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')).toHaveLength(0)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds E66 point consumption when a LOC+175 appears after SEQ in the same physical IDE', async () => {
  const message = incoming(false, false, '2026-10-01')
  message.raw_payload = message.raw_payload!
    .replace("SEQ++1'", "SEQ++1'\nLOC+175+735999260731000007::9'")
    .replace(/UNT\+(\d+)\+1'/, (_, count: string) => `UNT+${Number(count) + 1}+1'`)
  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.facts.transactions[0].regulatingObjectPresent).toBe(true)
  expect(runtime.transactionDispositions[0]).toMatchObject({disposition:'syntax_rejected',responseType:'negative_contrl'})
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')).toHaveLength(0)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds E66 point consumption when a second LOC+172 appears after SEQ in the same physical IDE', async () => {
  const message = incoming(false, false, '2026-10-01')
  message.raw_payload = message.raw_payload!
    .replace("SEQ++1'", "SEQ++1'\nLOC+172+735999260731000014::9'")
    .replace(/UNT\+(\d+)\+1'/, (_, count: string) => `UNT+${Number(count) + 1}+1'`)
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')).toHaveLength(0)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds an S01 point IDE with a second LOC+172 after SEQ before a market ACK', async () => {
  const message = incoming(false, false, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = message.raw_payload!
    .replace('BGM+E66::260', 'BGM+S01:SVK:260')
    .replace('23-DDQ-E66-T', '23-DDK-S01-S')
    .replace("SEQ++1'", "SEQ++1'\nLOC+172+735999260731000014::9'")
    .replace(/UNT\+(\d+)\+1'/, (_, count: string) => `UNT+${Number(count) + 1}+1'`)
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await expect(processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')).toHaveLength(0)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it.each(['object-first', 'point-first'] as const)('holds both S01 %s object and late second-LOC+172 point IDEs without a market ACK', async order => {
  const message = incoming(false, true, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  const lines = message.raw_payload!
    .replace('BGM+E66::260', 'BGM+S01:SVK:260')
    .replace('23-DDQ-E66-T', '23-DDK-S01-S').split('\n')
  const ide = lines.flatMap((line, index) => line.startsWith('IDE+24+') ? [index] : [])
  const objectIndex = order === 'object-first' ? 0 : 1
  const pointIndex = 1 - objectIndex
  const objectLoc = lines.findIndex((line, index) => index > ide[objectIndex] && index < (ide[objectIndex + 1] ?? lines.length)
    && line.startsWith('LOC+172+'))
  lines[objectLoc] = lines[objectLoc].replace('LOC+172+', 'LOC+175+')
  const pointSeq = lines.findIndex((line, index) => index > ide[pointIndex] && line.startsWith('SEQ+'))
  lines.splice(pointSeq + 1, 0, "LOC+172+735999260731000014::9'")
  const unt = lines.findIndex(line => line.startsWith('UNT+'))
  const unh = lines.findIndex(line => line.startsWith('UNH+'))
  lines[unt] = `UNT+${unt - unh + 1}+1'`
  message.raw_payload = lines.join('\n')
  expect(runUtiltsRuntimeForMessage(message).transactionDispositions.map(item => item.disposition)).toEqual(['syntax_rejected', 'syntax_rejected'])
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await expect(processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')).toHaveLength(0)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it.each(['object-first', 'point-first'] as const)('keeps the L359 aggregate sibling eligible beside a LOCALUNQUALIFIED %s object IDE', async order => {
  const message = incoming(false, true, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = s01ObjectAndAggregate(message, order)
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(result.internalReviewRequired).toBe(true)
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1].p_transactions
  const expected = [
    { disposition: 'internal_review', responseType: 'none', meteringPointId: null, externalMeteringPointId: null, quantities: [] },
    { disposition: 'accepted', responseType: 'positive_aperak', externalMeteringPointId: null },
  ]
  expect(persisted).toMatchObject(order === 'object-first' ? expected : expected.reverse())
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(1)
  const pointId = order === 'object-first' ? 'GRIDEX2607E66002' : 'GRIDEX2607E66001'
  expect(JSON.stringify(aperaks[0][0].draft)).toContain(pointId)
  // OPS-1811B-21: a created ACK draft is logged as created, never as sent; transport is counted only from its own receipt.
  expect(io.event.mock.calls.filter(([call]) => /_sent$/.test(call.eventType))).toEqual([])
  const created = io.event.mock.calls.filter(([call]) => call.eventType === 'created' && call.payload?.ackFamily === 'APERAK')
  expect(created.map(([call]) => call.payload.relatedTransactionReference)).toEqual([pointId])
  expect(created[0][0]).toMatchObject({ eventStatus: 'info', payload: { transportState: 'not_sent' } })
  expect(created[0][0].message).toContain('inte skickad')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
// ediel-defect: F-OANVANT-X: syskonets medskickade X-fält 209 (LOC+172 i S01) godtas vid mottagning (T 24.A r7 §7.5 s. 37).
it.each(['object-first', 'point-first'] as const)('keeps a LOCALUNQUALIFIED S01 %s object held and accepts its aggregate sibling with an unused field', async order => {
  const message = incoming(false, true, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = s01ObjectAndAggregate(message, order, true)
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const { initialCanonicalUtiltsDecision } = await import('@/lib/ediel/flows/utiltsCanonicalValidation')
  const initialDecision = await initialCanonicalUtiltsDecision(message)
  expect(initialDecision.syntaxDecision, JSON.stringify(initialDecision)).toBe('accepted')
  expect(initialDecision.policy.guide.guideRevision, JSON.stringify(initialDecision)).toBe('25-A-5')
  expect(initialDecision.validationReport.rulePackEvidence, JSON.stringify(initialDecision)).toBeTruthy()
  const processed = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalDecision: initialDecision })
  expect(processed.internalReviewRequired).toBe(true)
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1].p_transactions
  const expected = [
    { disposition: 'internal_review', responseType: 'none', meteringPointId: null, externalMeteringPointId: null, quantities: [] },
    { disposition: 'accepted', responseType: 'positive_aperak' },
  ]
  expect(persisted).toMatchObject(order === 'object-first' ? expected : expected.reverse())
  const acknowledgements = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK' || call.ackFamily === 'UTILTS_ERR')
  expect(acknowledgements).toHaveLength(1)
  const acceptedId = order === 'object-first' ? 'GRIDEX2607E66002' : 'GRIDEX2607E66001'
  expect(acknowledgements[0][0]).toMatchObject({ ackFamily: 'APERAK', outcome: 'positive' })
  expect(JSON.stringify(acknowledgements[0][0].draft)).toContain(acceptedId)
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('holds an inbound E73 (outbound-only in the source catalog) for manual review: no rule basis can answer it', async () => {
  const message = incoming(true, false, '2026-10-15')
  message.message_code = 'E73'; message.application_reference = '23-DDQ-E66-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace('BGM+E66::260', 'BGM+E73::260').replace('LOC+172+735999260731000007::9', 'LOC+175+735999260731000008::9'))
  io.get.mockResolvedValue(declaredTestSource(message))
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  expect((await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).internalReviewRequired).toBe(true)
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it.each([
  ['E72', '23-MDR-E30-S', 'LOC+172', '209', 'invalid'],
  ['E72', '23-MDR-E30-S', 'LOC+172', '209', 'missing'],
  ['S06', '23-DDK-S01-S', 'LOC+175', '533', 'invalid'],
] as const)('persists %s request identity defect as tenant-bound negative APERAK', async (code, applicationReference, location, fieldCode, defect) => {
  const message = incoming(true, false, '2026-10-15')
  message.message_code = code; message.application_reference = applicationReference
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = message.raw_payload!
    .replace('BGM+E66::260', `BGM+${code}${code === 'S06' ? ':SVK' : ':'}:260`)
    .replace('23-DDQ-E66-S', applicationReference)
    .replace('LOC+172+735999260731000007::9', defect === 'missing' ? '' : `${location}+735999260731000008::9`)
  message.raw_payload = recountEdifactUnt(message.raw_payload)
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  expect(persisted?.p_company_id).toBe(message.company_id)
  expect(persisted?.p_transactions).toMatchObject([{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')?.[0].draft)).toContain(fieldCode)
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('routes an invalid IDE qualifier to field 505 APERAK while preserving its valid sibling', async () => {
  const message = incoming(true, true, '2026-09-30')
  message.raw_payload = message.raw_payload!.replace('IDE+24+GRIDEX2607E66001', 'IDE+25+GRIDEX2607E66001')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1].p_transactions
  expect(persisted).toMatchObject([
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', quantities: expect.arrayContaining([expect.objectContaining({ qualifier: '220' })]) },
    { transactionId: 'GRIDEX2607E66002', disposition: 'accepted', responseType: 'positive_aperak' },
  ])
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(2)
  expect(JSON.stringify(aperaks[0][0].draft)).toContain('505')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).toHaveBeenCalledTimes(1); expect(io.bill).toHaveBeenCalledTimes(1); expect(io.complete).not.toHaveBeenCalled()
  expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'GRIDEX2607E66002', quantityKwh: '7' }))
})
it('routes a malformed supplied grid-area composite to 260a without rejecting its valid IDE sibling', async () => {
  const message = incoming(true, true, '2026-09-30')
  message.raw_payload = message.raw_payload!.replace('LOC+239+TES:SVK:260', 'LOC+239+ABCD:SVK:260')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1].p_transactions
  expect(persisted).toMatchObject([
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak' },
    { transactionId: 'GRIDEX2607E66002', disposition: 'accepted', responseType: 'positive_aperak' },
  ])
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(2)
  expect(JSON.stringify(aperaks[0][0].draft)).toContain('260a')
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).toHaveBeenCalledTimes(1); expect(io.bill).toHaveBeenCalledTimes(1); expect(io.complete).not.toHaveBeenCalled()
  expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'GRIDEX2607E66002', quantityKwh: '7' }))
  expect(io.meter.mock.invocationCallOrder[0]).toBeLessThan(io.ack.mock.invocationCallOrder[0])
})
for (const [present, missing] of [['232', '260c'], ['233', '260b']] as const) it(`routes orphan LOC+${present} to missing ${missing} before E66 function and business writes`, async () => {
  const message = incoming(true, false, '2026-09-30')
  const lines = message.raw_payload!.replace("LOC+239+TES:SVK:260'", `LOC+239+TES:SVK:260'\nLOC+${present}+ABC:SVK:260'`).split('\n')
  lines[lines.findIndex(line => line.startsWith('UNT+'))] = `UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
  message.raw_payload = lines.join('\n')
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1].p_transactions)
    .toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
  expect(JSON.stringify(io.ack.mock.calls.find(([call]) => call.ackFamily === 'APERAK')![0].draft)).toContain(missing)
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).not.toContain('UTILTS_ERR')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('keeps an E66 with an unknown physical request reference in review without storing or acknowledging values',async()=>{
  const message=declaredTestSource(incoming(),undefined,'NO-MATCHING-E73')
  io.get.mockResolvedValue(message)
  const outcome=await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
  expect(outcome).toMatchObject({matchedDataRequest:null,internalReviewRequired:true,ackIds:[]})
  expect(io.rpc).toHaveBeenCalledWith('gridex_match_e66_to_sent_e73_reference_v1',expect.objectContaining({p_reference:'NO-MATCHING-E73'}))
  expect(io.rpc.mock.calls.some(([name])=>name==='gridex_persist_utilts_consumption_v1')).toBe(false)
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({payload:expect.objectContaining({
    code:'e66_request_correlation_review',reason:'unknown_reference',requestReference:'NO-MATCHING-E73',
  })}))
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.ack).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})

it('holds a positive sibling before ACK when its bound grid owner differs from the linked request', async () => {
  const message = incoming(true, true, '2026-09-30')
  message.raw_payload = message.raw_payload!.replace('LOC+239+TES:SVK:260', 'LOC+239+ABCD:SVK:260')
  io.get.mockResolvedValue(declaredTestSource(message,{grid_owner_id:'other-grid-owner'}))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'guide_rejected', responseType: 'negative_aperak', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
    .rejects.toThrow('utilts_partial_request_scope_conflict')
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.ack).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})
it('prior applicable reading is held while an eligible 15-minute energy sibling stays independent in the actual processor',async()=>{
 const message=incoming(true,true,'2026-09-30');io.get.mockResolvedValue(declaredTestSource(message))
 results=[{transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none',persistenceStatus:'not_applicable'},accepted('GRIDEX2607E66002')]
 const result=await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
 expect(result.internalReviewRequired).toBe(true)
 const persisted=io.rpc.mock.calls.find(([name])=>name==='gridex_persist_utilts_consumption_v1')![1]
 expect(persisted.p_transactions).toMatchObject([{disposition:'internal_review',responseType:'none',quantities:[]},
  {disposition:'accepted',responseType:'positive_aperak',quantities:[{value:'7'}]}])
 const aperaks=io.ack.mock.calls.filter(([call])=>call.ackFamily==='APERAK')
 expect(aperaks).toHaveLength(1)
 expect(JSON.stringify(aperaks[0][0].draft)).not.toContain('GRIDEX2607E66001')
 expect(io.meter).not.toHaveBeenCalled();expect(io.bill).not.toHaveBeenCalled()
})
it('prior held reading, exempt energy and E19-rejected sibling retain three independent processor outcomes',async()=>{
 const message=incoming(true,true,'2026-09-30')
 const lines=message.raw_payload!.split('\n'),first=lines.findIndex(line=>line.startsWith('IDE+24+')),
  second=lines.findIndex((line,index)=>index>first&&line.startsWith('IDE+24+')),
  end=lines.findIndex(line=>line.startsWith('UNT+'))
 const rejected=lines.slice(first,second).map(line=>line.replace('GRIDEX2607E66001','GRIDEX2607E66003').replace('QTY+220:10500','QTY+220:11000'))
 lines.splice(end,0,...rejected);lines[end+rejected.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 // This is a declared test reception: physical UNB/0035 must agree with the
 // source environment so its protected original capability reaches preflight.
 message.raw_payload=lines.join('\n').replace("+260831181101++23-DDQ-E66-T++1'","+260831181101++23-DDQ-E66-T++1++1'");io.get.mockResolvedValue(declaredTestSource(message))
 results=[{transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none',persistenceStatus:'not_applicable'},
  accepted('GRIDEX2607E66002'),{transactionId:'GRIDEX2607E66003',disposition:'processability_rejected',responseType:'utilts_err',persistenceStatus:'not_applicable'}]
 const processed=await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
 expect(processed.internalReviewRequired).toBe(true)
 const persisted=io.rpc.mock.calls.find(([name])=>name==='gridex_persist_utilts_consumption_v1')![1].p_transactions
 expect(persisted).toMatchObject([{disposition:'internal_review',quantities:[]},
  {disposition:'accepted',quantities:[{value:'7'}]},{disposition:'processability_rejected',responseType:'utilts_err'}])
 expect(io.ack.mock.calls.filter(([call])=>call.ackFamily==='APERAK')).toHaveLength(1)
 const err=io.ack.mock.calls.filter(([call])=>call.ackFamily==='UTILTS_ERR')
 expect(err).toHaveLength(1)
 // Authentic prior guide scope retained by the real source qualification
 // admits E19; only the rejected third IDE may be correlated in its ERR.
 expect(err[0][0].draft.rawPayload).toContain('STS+E01::260+41+E19::260')
 expect(err[0][0].draft.rawPayload).toContain('RFF+TN:GRIDEX2607E66003')
 expect(err[0][0].draft.rawPayload).not.toContain('RFF+TN:GRIDEX2607E66001')
 expect(err[0][0].draft.rawPayload).not.toContain('RFF+TN:GRIDEX2607E66002')
 expect(io.complete).not.toHaveBeenCalled()
 expect(io.meter).not.toHaveBeenCalled();expect(io.bill).not.toHaveBeenCalled()
})

// Den direkta vägen lagrar inte en godkänd serie bredvid en avvisad. Då går inget positivt svar, och en person får veta det.
it('withholds the positive reply for an accepted series that is not stored and always leaves it to a person', async () => {
  const message = incoming(true, true, '2026-09-30')
  const lines = message.raw_payload!.split('\n'), first = lines.findIndex(line => line.startsWith('IDE+24+'))
  const second = lines.findIndex((line, index) => index > first && line.startsWith('IDE+24+'))
  const rejected = lines.slice(first, second).map(line => line.replace('GRIDEX2607E66001', 'GRIDEX2607E66003').replace('QTY+220:10500', 'QTY+220:11000'))
  lines.splice(lines.findIndex(line => line.startsWith('UNT+')), 0, ...rejected)
  lines.splice(first, second - first)
  message.raw_payload = recountEdifactUnt(lines.join('\n').replace("+260831181101++23-DDQ-E66-T++1'", "+260831181101++23-DDQ-E66-T++1++1'"))
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [accepted('GRIDEX2607E66002'), { transactionId: 'GRIDEX2607E66003', disposition: 'processability_rejected', responseType: 'utilts_err', persistenceStatus: 'not_applicable' }]
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(io.ack.mock.calls.map(([call]) => call.ackFamily).filter(family => family !== 'CONTRL')).toEqual(['UTILTS_ERR'])
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_open_e66_not_stored_case_v1')).toHaveLength(1)
  expect(io.event.mock.calls.map(([event]) => event).filter(event => event.payload?.reason === 'E66_ACCEPTED_NOT_STORED')).toEqual([
    expect.objectContaining({ eventStatus: 'warning', eventCompanyId: message.company_id, message: expect.stringContaining('är inte lagrad') })])
})

for (const invalid of ['missing tenant', 'duplicate physical identities']) it(`processor stops ${invalid} before ACK, sinks or completion`, async () => {
  const message = incoming()
  if (invalid === 'missing tenant') message.company_id = null
  else {
    const lines = message.raw_payload!.split('\n')
    const own = lines.slice(lines.findIndex(line => line.startsWith('IDE+')), lines.findIndex(line => line.startsWith('UNT+')))
    lines.splice(lines.findIndex(line => line.startsWith('UNT+')), 0, ...own)
    message.raw_payload = recountEdifactUnt(lines.join('\n'))
  }
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [accepted('GRIDEX2607E66001'), accepted('GRIDEX2607E66001')]
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow(
    invalid === 'missing tenant' ? 'saknar tenantkoppling' : invalid === 'duplicate physical identities' ? 'utilts_transaction_persistence_invalid_result:utilts_consumption_binding_conflict:physical_membership' : 'utilts_transaction_persistence_invalid_result',
  )
  expect(io.ack).not.toHaveBeenCalled(); expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})

it('internal persistence failure holds even the certified forced-positive ACK plan', async () => {
  const message = incoming(); io.get.mockResolvedValue(declaredTestSource(message)); results = [failed]
  await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, testCaseCode: 'U3.1.1' })).rejects.toThrow('utilts_consumption_binding_conflict:persistence_failed')
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  expect(io.findOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
})

// ediel-defect: steg 8 (UTILTS-runtime körs en gång i S2:s effektväg, mätt med räknare)
it('steg 8 measurement: the S2 effect path counts its full UTILTS runtime evaluations per received message', async () => {
  const { utiltsRuntimeInvocationCount, resetUtiltsRuntimeInvocationCounts } = await import('@/lib/ediel/utiltsEngine')
  const message = incoming(false, true, '2026-10-01')
  message.message_code = 'S01'; message.application_reference = '23-DDK-S01-S'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.raw_payload = s01ObjectAndAggregate(message, 'object-first')
  io.get.mockResolvedValue(declaredTestSource(message)); results = undefined
  resetUtiltsRuntimeInvocationCounts()
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const count = utiltsRuntimeInvocationCount(message.id)
  console.info(`[steg8-matning] utilts_runtime_invocations=${count}`)
  // Before steg 8: 3 (provisional + final in the effect path, plus the shadow
  // decideUtiltsResponse in the automation pipeline). The shadow is gone (its
  // own count is 0, see simulation-track4-10). The effect path now takes the
  // initial decision's own sealed runtime instead of running it again.
  // Prestandabudget: UTILTS-runtime per meddelande = 1.
  expect(count).toBe(1)
})

// ediel-defect: steg 8 (UTILTS-runtime i data-request-vägen för E30/E66, mätt med räknare)
it('steg 8 measurement: the E66 data-request path runs its UTILTS runtime within the budget', async () => {
  const { utiltsRuntimeInvocationCount, resetUtiltsRuntimeInvocationCounts } = await import('@/lib/ediel/utiltsEngine')
  const message = incoming(true, true); io.get.mockResolvedValue(declaredTestSource(message))
  results = [{ transactionId: 'GRIDEX2607E66001', disposition: 'internal_review', responseType: 'none', persistenceStatus: 'not_applicable' }, accepted('GRIDEX2607E66002')]
  resetUtiltsRuntimeInvocationCounts()
  await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const count = utiltsRuntimeInvocationCount(message.id)
  console.info(`[steg8-matning] utilts_data_request_runtime_invocations=${count}`)
  // Before: 3 (initial decision, provisional pre-matching pass, final pass), then
  // 2 once matching read the pure fact projection. The initial decision now
  // defers its evaluation (PR-E), so only the final pass on the business-matched
  // message runs. See also ediel-s8-utilts-runtime-budget.test.ts.
  expect(count).toBe(1)
})

// PROD-78: begäran får inte bli kvitterad när värdena i ett E30 inte kunde lagras.
describe('E30 som svarar på vår begäran', () => {
  function answer() {
    const message = incoming(false, false, '2026-10-15')
    message.message_code = 'E30'; message.application_reference = '23-MDR-E30-S'
    message.raw_payload = recountEdifactUnt(message.raw_payload!.replace('BGM+E66::260', 'BGM+E30::260').replace('23-DDQ-E66-T', '23-MDR-E30-S').replace("MEA+AAZ++KWH'", ''))
    io.get.mockResolvedValue(declaredTestSource(message))
    results = undefined
    io.findOutbound.mockResolvedValue({ id: 'outbound-a', company_id: message.company_id })
    io.acknowledge.mockImplementation(async ({ outboundRequestId }) => ({ id: outboundRequestId }))
    return () => processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  }
  it('kvitterar inte begäran när lagringen misslyckas, och en gång när omkörningen lyckas', async () => {
    const run = answer(), refused = new Error('lagringen misslyckades')
    io.meter.mockRejectedValueOnce(refused)
    await expect(run()).rejects.toBe(refused)
    expect(io.acknowledge).not.toHaveBeenCalled(); expect(io.syncOutbound).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()

    expect(await run()).toMatchObject({ outboundRequestId: 'outbound-a', ingestedMeterValueIds: ['meter-value'] })
    expect(io.acknowledge).toHaveBeenCalledTimes(1); expect(io.syncOutbound).toHaveBeenCalledTimes(1)
    expect(io.complete).toHaveBeenCalledTimes(1)
  })
  it('kvitterar inte begäran när fakturaunderlaget inte kunde sparas', async () => {
    const run = answer(), refused = new Error('underlaget misslyckades')
    io.bill.mockRejectedValueOnce(refused)
    await expect(run()).rejects.toBe(refused)
    expect(io.meter).toHaveBeenCalledTimes(1); expect(io.acknowledge).not.toHaveBeenCalled(); expect(io.complete).not.toHaveBeenCalled()
  })
})

it('keeps an E66 quality conflict under review through persistence and replies only to the valid IDE', async () => {
  const message = incoming(false, true, '2026-10-21')
  message.raw_payload = message.raw_payload!.replace("STS+7++21::260'", "STS+8+46'").replace("STS+7++21::260'", "STS+8+56'")
  io.get.mockResolvedValue(declaredTestSource(message))
  results = [
    { transactionId: 'GRIDEX2607E66001', disposition: 'internal_review', responseType: 'none', persistenceStatus: 'not_applicable' },
    accepted('GRIDEX2607E66002'),
  ]
  const result = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  expect(result.internalReviewRequired).toBe(true)
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1]
  expect(persisted.p_transactions).toMatchObject([
    { disposition: 'internal_review', responseType: 'none', quantities: [] },
    { disposition: 'accepted', responseType: 'positive_aperak', quantities: [{ value: '7' }] },
  ])
  const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
  expect(aperaks).toHaveLength(1)
  expect(JSON.stringify(aperaks[0][0].draft)).not.toContain('GRIDEX2607E66001')
  expect(JSON.stringify(aperaks[0][0].draft)).toContain('GRIDEX2607E66002')
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it.each([false,true])('F521 NULL direct reception, energy sibling %s',async mixed=>{
 const message=incoming(false,mixed,'2026-10-21')
 message.raw_payload=recountEdifactUnt(message.raw_payload!.replace('8716867000030','8716867000016')
   .replace('++KWH','++KWT').replace("QTY+136:500'\nDTM+597:202607010000:203'\nSTS+7++21::260'","QTY+42:NULL'STS+7++21::260'CCI+++E07::260'CAV+E12::260'"))
 io.get.mockResolvedValue(declaredTestSource(message))
 results=[{transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none',persistenceStatus:'not_applicable'},...(mixed?[accepted('GRIDEX2607E66002')]:[])]
 const result=await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
 expect(result.internalReviewRequired).toBe(true)
 const persisted=io.rpc.mock.calls.find(([name])=>name==='gridex_persist_utilts_consumption_v1')![1]
 expect(persisted.p_transactions[0]).toMatchObject({disposition:'internal_review',responseType:'none',quantities:[],issueCodes:expect.arrayContaining(['UTILTS_MISSING_PEAK_REVIEW'])})
 const aperaks=io.ack.mock.calls.filter(([call])=>call.ackFamily==='APERAK')
 expect(aperaks).toHaveLength(mixed?1:0)
 if(mixed){
  const draft=JSON.stringify(aperaks[0][0].draft)
  expect(draft).not.toContain('GRIDEX2607E66001')
  expect(draft).toContain('GRIDEX2607E66002')
 }
 if(mixed) expect(persisted.p_transactions[1]).toMatchObject({disposition:'accepted',responseType:'positive_aperak',quantities:[{value:'7'}]})
 expect(io.ack.mock.calls.filter(([call])=>call.ackFamily==='UTILTS_ERR')).toHaveLength(0)
 expect(io.meter).not.toHaveBeenCalled();expect(io.bill).not.toHaveBeenCalled()
})

it('limits F521 literal NULL to qualified inbound E66 without relaxing other decimal checks', async () => {
  const { resolveCanonicalMessagePolicy } = await import('@/lib/ediel/core/messagePolicy')
  const { utiltsDecimalGuideIssues } = await import('@/lib/ediel/utilts/quantityPrecision')
  const { validateCanonicalPolicyFields } = await import('@/lib/ediel/rulebook/canonicalPolicyFieldValidator')
  const message = incoming(false, false, '2026-10-21')
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace('8716867000030', '8716867000016')
    .replace('++KWH', '++KWT').replace("QTY+136:500'\nDTM+597:202607010000:203'", "QTY+42:NULL'"))
  const policy = resolveCanonicalMessagePolicy(declaredTestSource(message))
  if (!policy) throw new Error('expected qualified E66 policy')
  const wire = message.raw_payload
  expect(utiltsDecimalGuideIssues(wire, policy)).toEqual([])
  expect(validateCanonicalPolicyFields({ policy, rawPayload: wire })).toContainEqual(
    expect.objectContaining({ code: 'UTILTS_MISSING_PEAK_REVIEW', severity: 'warning', blocking: true, fieldPath: '521' }))
  for (const other of [undefined, { ...policy, direction: 'outbound' as const },
    { ...policy, guide: { ...policy.guide, guideRevision: '25-A-3' } }, { ...policy, applicationReference: 'OTHER' }]) {
    expect(utiltsDecimalGuideIssues(wire, other)).toContainEqual(expect.objectContaining({ aperakFieldCode: '521' }))
  }
  for (const value of ['BAD', 'null', 'NULL:KWT', "NULL'QTY+220:1", 'NULL+EXTRA']) {
    expect(utiltsDecimalGuideIssues(wire.replace('42:NULL', '42:' + value), policy)).toContainEqual(
      expect.objectContaining({ aperakFieldCode: '521', aperakErcCode: '42' }))
  }
})

it('records only S05 product and unit diagnostics without a meter or billing write', async () => {
  const message = incoming(false, false, '2026-10-21')
  message.message_code = 'S05'
  message.customer_id = null; message.site_id = null; message.metering_point_id = null
  message.application_reference = '23-DDQ-S05-S'
  const raw = message.raw_payload!
  results = [accepted('TEST05')]
  const tx = "IDE+24+TEST05'LOC+239+TES:SVK:260'LIN+++8716867000030:::9'PIA+1+Z04:PC:SVK:260+Z51:PT:SVK:260+Z02:OT:SVK:260+Z54:LOD:SVK:260+Z05:BAP:SVK:260'DTM+324:202607010000202607010015:719'DTM+368:202607010130:203'DTM+354:15:806'STS+7++E44::260'MEA+AAZ++KWH'CCI+++E02::260'CAV+E02::260'SEQ++1'QTY+136:-2'"
  message.raw_payload = recountEdifactUnt((raw.slice(0, raw.indexOf('IDE+24')) + tx + raw.slice(raw.indexOf('UNT+')))
    .replace('23-DDQ-E66-T', '23-DDQ-S05-S').replace('?+0200:406', '?+0100:406').replace('BGM+E66::260', 'BGM+S05:SVK:260').replace('MKS+23+E02::260', 'MKS+23+E03::260'))
  io.get.mockResolvedValue(declaredTestSource(message))
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const updates = io.update.mock.calls.map(([call]) => call.validationReport?.utiltsRuntime?.s05Review).filter(Boolean)
  expect(updates).toEqual([[{ transactionIndex: 0, product: 'M346Q', fields: { '264': 'present' } }]])
  expect(io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime.pointCountReview).toEqual([
    { transactionIndex: 0, defaultPresent: false, overrides: 0, wire: 'absent', comparison: 'unknown' },
  ])
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

function missingPeakSource(mixed = false, wrongCompany = false, detail?: string, dgi = false) {
 const message=incoming(false,mixed,'2026-10-21')
 message.raw_payload=recountEdifactUnt(message.raw_payload!.replace('8716867000030','8716867000016')
   .replace('++KWH','++KWT').replace("QTY+136:500'\nDTM+597:202607010000:203'\nSTS+7++21::260'",detail ?? "QTY+42:NULL'CCI+++E07::260'CAV+E12::260'"))
 if (dgi) {
  message.application_reference = '23-DGI-E66-T'
  message.raw_payload = message.raw_payload!.replace('23-DDQ-', '23-DGI-').replace('NAD+DDQ','NAD+DGI')
    .replace('STS+7++E88::260','STS+7++E23::260')
 }
 return durablePeakSource(message, wrongCompany, dgi)
}

function durablePeakSource(message: EdielMessageRow, wrongCompany = false, dgi = false, requestOverrides?: Record<string, unknown>) {
 message.inbound_email_message_id='44444444-4444-4444-8444-444444444444'
 message.interchange_reference='260831181101'
 const from = io.from.getMockImplementation()!
 io.from.mockImplementation(table => {
  if (table !== 'inbound_email_messages') return from(table)
  const filters: Record<string,string> = {}
  const q = {select:()=>q,eq:(key:string,value:string)=>{filters[key]=value;return q},limit:()=>{
   expect(filters).toEqual({environment:message.environment,sender_ediel_id:'91100',interchange_reference:'260831181101'})
   return io.reuse()
  }}
  return q
 })
 io.reuse.mockResolvedValue({data:[{id:message.inbound_email_message_id}],error:null})
 io.get.mockResolvedValue(declaredTestSource(message,requestOverrides,undefined,dgi ? 'DGI' : 'DDQ'))
 io.ack.mockImplementation(async ({ackFamily,outcome,draft}) => ({
  id:'77777777-7777-4777-8777-777777777779',company_id:message.company_id,environment:message.environment,
  related_message_id:message.id,direction:'outbound',message_family:ackFamily,ack_outcome:outcome,
  raw_payload:draft.rawPayload,status:'draft',
 }))
 const original = io.rpc.getMockImplementation()!
 const originalUNB = {sender:['91100','ZZ'],receiver:['21660','ZZ'],
    interchangeReference:'260831181101',uciReference:'260831181101',applicationReference:message.application_reference,testIndicator:'1'}
 io.rpc.mockImplementation((name,args) => {
  if (dgi && name === 'gridex_read_periodic_dgi_e66_reason_v1') return {data:{
   version:1,companyId:message.company_id,environment:message.environment,sourceMessageId:message.id,
   sourcePayloadHash:hash(message.raw_payload!),status:'qualified',holdReason:null,
   expectedReasons:[{transactionIndex:0,transactionId:'GRIDEX2607E66001',reasonCode:'E23',receivedReasonCode:'E23',
    scopeHash:'a'.repeat(64),agreementReviewIds:['33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444']}],
  }}
  if (name === 'ediel_read_technical_source_endpoint_v2') return {data:{
   kind:'technical_endpoint_only',executionActorUserId:UTILTS_FIXTURE_ACTOR,executionPhase:'prepare',
   companyId:wrongCompany ? 'other' : message.company_id,sourceMessageId:message.id,
   sourceHash:hash(message.raw_payload!),environment:message.environment,authorizesBusinessEffect:false,
   transportEdielId:'21660',originalUNB,
  }}
  if (name === 'ediel_capture_technical_syntax_ack_basis_v2') return {data:{
   kind:'technical_syntax_ack',version:1,companyId:message.company_id,sourceMessageId:message.id,
   sourceHash:hash(message.raw_payload!),environment:message.environment,syntaxDecision:'accepted',
   syntaxAssessmentId:'recorded',transportActorId:'transport',transportEdielId:'21660',
   observedAt:message.message_received_at,originalUNB,
  }}
  if (name === 'ediel_record_technical_syntax_facet_v2') return {data:'recorded'}
  return original(name,args)
 })
 return message
}

it('F521 durable review refuses another company’s technical endpoint', async () => {
 const message = missingPeakSource(false,true)
 const hold = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id,
  commitDurableE66Qualification: vi.fn(), holdDurableE66MissingPeakReview: hold,
 })).rejects.toThrow('technical_source_wire_scope_mismatch')
 expect(hold).not.toHaveBeenCalled()
})

it('F521 durable queue holds only the missing peak', async () => {
 const message = missingPeakSource()
 const hold=vi.fn(),commit=vi.fn()
 const result=await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
   commitDurableE66Qualification:commit,holdDurableE66MissingPeakReview:hold})
 expect(hold).toHaveBeenCalledWith(expect.any(String),'GRIDEX2607E66001')
 expect(result.internalReviewRequired).toBe(true)
 expect(commit).not.toHaveBeenCalled()
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it('F521 durable review cannot consume a separate energy IDE', async () => {
 const message = missingPeakSource(true)
 const hold = vi.fn(), commit = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id,
  commitDurableE66Qualification: commit, holdDurableE66MissingPeakReview: hold,
 })).rejects.toThrow('e66_durable_qualification_scope_unsupported')
 expect(hold).not.toHaveBeenCalled()
 expect(commit).not.toHaveBeenCalled()
})

const peakDetail = "QTY+42:NULL'CCI+++E07::260'CAV+E12::260'"
const peakWithEnergy = peakDetail + "SEQ++2'QTY+136:500'"
const energyWithPeak = "QTY+136:500'SEQ++2'" + peakDetail

for (const combined of [false,true]) {
 const kind = combined ? 'peak_energy_review' : 'missing_peak_review'
 it.each(['first', 'replay', 'sourceId', 'assessmentId', 'transactionId', 'kind', 'reason', 'replayed', 'error'])(
  `F521 ${combined ? 'combined' : 'durable'} receipt %s`, async mode => {
   const { qualifyNextDurableE66 } = await import('@/lib/inbound-mail/qualifyDurableE66')
   const detail = mode === 'replay' ? energyWithPeak : peakWithEnergy
   const message = missingPeakSource(false,false,combined ? detail : undefined)
   const sourceId = message.id, leaseToken = '77777777-7777-4777-8777-777777777777'
   const scope = { actorUserId: UTILTS_FIXTURE_ACTOR, companyId: message.company_id!, environment: message.environment,
     mailboxId: '55555555-5555-4555-8555-555555555555' }
   const original = io.rpc.getMockImplementation()!
   io.rpc.mockImplementation((name,args) => {
    if (name === 'gridex_claim_e66_qualification_v1') return {data:{kind:'claimed',phase:'qualification',sourceId,leaseToken}}
    if (name !== 'gridex_commit_e66_qualification_v1') return original(name,args)
    if (mode === 'error') return {error:{message:'conflict'}}
    const {assessmentId,transactionId} = args.p_transactions
    return {data:{kind,sourceId,assessmentId,transactionId,
     reason:'UTILTS_MISSING_PEAK_REVIEW',replayed:mode === 'replay', [mode]:mode === 'kind' ? (combined ? 'missing_peak_review' : 'peak_energy_review') : 'wrong'}}
   })
   const run = qualifyNextDurableE66(scope)
   if (mode === 'first' || mode === 'replay') await expect(run).resolves.toEqual({state:kind,sourceId})
   else await expect(run).rejects.toThrow(mode === 'error' ? `e66_${kind}_failed` : `e66_${kind}_receipt_invalid`)
   expect(io.rpc).toHaveBeenCalledWith('gridex_commit_e66_qualification_v1',{
    p_source:sourceId,p_lease:leaseToken,p_company:scope.companyId,p_environment:scope.environment,
    p_mailbox:scope.mailboxId,p_actor:scope.actorUserId,
    p_transactions:{operation:`hold_${kind}`,transactionId:'GRIDEX2607E66001',assessmentId:expect.any(String)},
   })
   expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
   expect(io.ack).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    ackFamily:'CONTRL',outcome:'positive',sourceMessage:expect.objectContaining({id:sourceId}),
   }))
   expect(io.meter).not.toHaveBeenCalled()
   expect(io.bill).not.toHaveBeenCalled()
  })
}

it.each([
 ['impossible peak date',peakDetail.replace("42:NULL'", "42:NULL'DTM+597:202602300000:203'")],
 ['impossible second peak date',energyWithPeak.replace("42:NULL'", "42:NULL'DTM+597:202602300000:203'")],
 ['same SEQ',peakDetail + "QTY+136:500'"],
 ['duplicate SEQ',peakDetail + "SEQ++1'QTY+136:500'"],
 ['three observations',peakWithEnergy + "SEQ++3'QTY+42:NULL'CCI+++E07::260'CAV+E12::260'"],
 ['two missing peaks',peakDetail + "SEQ++2'" + peakDetail],
] as const)('F521 combined does not take %s', async (_,detail) => {
 const message = missingPeakSource(false,false,detail)
 const hold = vi.fn(), combined = vi.fn(), commit = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:commit,holdDurableE66MissingPeakReview:hold,holdDurableE66PeakEnergyReview:combined,
 })).rejects.toThrow('e66_durable_qualification_scope_unsupported')
 expect(hold).not.toHaveBeenCalled()
 expect(combined).not.toHaveBeenCalled()
 expect(commit).not.toHaveBeenCalled()
})

function mixedPeakSource(sibling: boolean) {
 const message = incoming(false,sibling,'2026-10-21')
 message.raw_payload = recountEdifactUnt(message.raw_payload!.replace('8716867000030','8716867000016')
   .replace('++KWH','++KWT').replace("QTY+136:500'\nDTM+597:202607010000:203'\nSTS+7++21::260'",
     "QTY+42:NULL'CCI+++E07::260'CAV+E12::260'SEQ++2'QTY+136:500'"))
 io.get.mockResolvedValue(declaredTestSource(message))
 return message
}

it.each([false,true])('F521 mixed direct reception never stores the conflicting IDE, sibling %s', async sibling => {
 const message = mixedPeakSource(sibling)
 results = [{transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none',persistenceStatus:'not_applicable'},
   ...(sibling ? [accepted('GRIDEX2607E66002')] : [])]
 const result = await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id})
 expect(result.internalReviewRequired).toBe(true)
 const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1]
 expect(persisted.p_transactions[0]).toMatchObject({
  transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none',quantities:[],
  issueCodes:expect.arrayContaining(['UTILTS_MISSING_PEAK_REVIEW']),
  consumptionContract:{observations:[],metering:{capability:'skip'},billing:{capability:'skip'}},
 })
 const aperaks = io.ack.mock.calls.filter(([call]) => call.ackFamily === 'APERAK')
 expect(aperaks).toHaveLength(sibling ? 1 : 0)
 if (sibling) {
  expect(persisted.p_transactions[1]).toMatchObject({disposition:'accepted',quantities:[{value:'7'}]})
  const draft = JSON.stringify(aperaks[0][0].draft)
  expect(draft).not.toContain('GRIDEX2607E66001')
  expect(draft).toContain('GRIDEX2607E66002')
 }
 expect(io.ack.mock.calls.some(([call]) => call.ackFamily === 'UTILTS_ERR')).toBe(false)
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it('F521 mixed cannot claim the durable single-QTY receipt', async () => {
 const message = mixedPeakSource(false)
 const hold = vi.fn(), commit = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:commit,holdDurableE66MissingPeakReview:hold,
 })).rejects.toThrow('e66_durable_qualification_scope_unsupported')
 expect(hold).not.toHaveBeenCalled()
 expect(commit).not.toHaveBeenCalled()
})

it.each([peakWithEnergy,energyWithPeak])('F521 combined DGI requires its own assignment for %s', async detail => {
 const message = missingPeakSource(false,false,detail,true)
 const hold = vi.fn(), combined = vi.fn(), commit = vi.fn()
 const result = await processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:commit,holdDurableE66MissingPeakReview:hold,holdDurableE66PeakEnergyReview:combined,
 })
 expect(result.internalReviewRequired).toBe(true)
 expect(io.rpc).toHaveBeenCalledWith('gridex_read_periodic_dgi_e66_reason_v1',
  {p_company_id:message.company_id,p_message_id:message.id})
 expect(combined).toHaveBeenCalledWith(expect.any(String),'GRIDEX2607E66001')
 expect(hold).not.toHaveBeenCalled()
 expect(commit).not.toHaveBeenCalled()
})

it.each([false,true])('F521 deadline persists before the queue hold, combined=%s', async combined => {
 const message = missingPeakSource(false,false,combined ? peakWithEnergy : undefined)
 const hold = vi.fn()
 const result = await processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66MissingPeakReview:hold,holdDurableE66PeakEnergyReview:hold,
 })
 expect(io.timers).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({
  company_id:message.company_id,ediel_message_id:message.id,created_by:UTILTS_FIXTURE_ACTOR,
  timer_type:'contrl_normal_due',status:'open',due_at:new Date(Date.parse(message.message_received_at!)+180000).toISOString(),
  payload:expect.objectContaining({anchorKind:'local_ingress_at',anchorCertainty:'observed'}),
 })]),{onConflict:'ediel_message_id,timer_type',ignoreDuplicates:true})
 expect(io.timers).toHaveBeenCalledBefore(io.ack)
 expect(io.ack).toHaveBeenCalledBefore(hold)
 expect(result.ackIds).toEqual(['77777777-7777-4777-8777-777777777779'])
 expect(io.from.mock.calls.some(([name])=>name==='ediel_outbox')).toBe(false)
 expect(hold).toHaveBeenCalledTimes(1)
})

it('F521 deadline failure leaves the queue claim recoverable', async () => {
 const message = missingPeakSource(false,false,peakWithEnergy)
 io.timers.mockResolvedValueOnce({error:new Error('timer unavailable')})
 const hold = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66PeakEnergyReview:hold,
 })).rejects.toThrow('timer unavailable')
 expect(hold).not.toHaveBeenCalled()
 const retry = await processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66PeakEnergyReview:hold,
 })
 expect(retry.internalReviewRequired).toBe(true)
 expect(io.timers).toHaveBeenCalledTimes(2)
 expect(io.timers.mock.calls[1]).toEqual(io.timers.mock.calls[0])
 expect(hold).toHaveBeenCalledTimes(1)
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it('F521 misplaced peak time fails at initial policy resolution before holding the source', async () => {
 const detail = peakWithEnergy.replace("SEQ++2'", "DTM+597:202607010000:203'SEQ++2'")
 const message = missingPeakSource(false,false,detail)
 const hold = vi.fn(), commit = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,commitDurableE66Qualification:commit,
  holdDurableE66MissingPeakReview:hold,holdDurableE66PeakEnergyReview:hold,
 })).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
 expect(hold).not.toHaveBeenCalled()
 expect(commit).not.toHaveBeenCalled()
 expect(io.timers).not.toHaveBeenCalled()
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it.each(['company','environment'])('F521 deadline refuses wrong claimed %s', async mismatch => {
 const { qualifyNextDurableE66 } = await import('@/lib/inbound-mail/qualifyDurableE66')
 const message = missingPeakSource(false,false,peakWithEnergy)
 const other = '99999999-9999-4999-8999-999999999999'
 io.rpc.mockResolvedValueOnce({data:{kind:'claimed',phase:'qualification',
  sourceId:message.id,leaseToken:'77777777-7777-4777-8777-777777777777'}})
 await expect(qualifyNextDurableE66({
  actorUserId:UTILTS_FIXTURE_ACTOR,mailboxId:'55555555-5555-4555-8555-555555555555',
  companyId:mismatch === 'company' ? other : message.company_id!,
  environment:mismatch === 'environment' ? 'production' : message.environment,
 })).rejects.toThrow('e66_technical_rejection_source_scope_changed')
 expect(io.rpc).toHaveBeenCalledTimes(1)
 expect(io.timers).not.toHaveBeenCalled()
 expect(io.ack).not.toHaveBeenCalled()
})

it('F521 combined keeps the peak timestamp with the second observation', async () => {
 const detail = energyWithPeak.replace("42:NULL'", "42:NULL'DTM+597:202607010000:203'")
 const message = missingPeakSource(false,false,detail)
 const combined = vi.fn()
 const result = await processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66PeakEnergyReview:combined,
 })
 expect(result.internalReviewRequired).toBe(true)
 expect(combined).toHaveBeenCalledWith(expect.any(String),'GRIDEX2607E66001')
 expect(io.timers).toHaveBeenCalledBefore(combined)
})

it.each(['company_id','environment','direction','related_message_id','message_family','ack_outcome','raw_payload','id'])(
 'F521 refuses a mismatched technical original (%s) before parking', async key => {
  const message = missingPeakSource()
  const original = io.ack.getMockImplementation()!
  io.ack.mockImplementationOnce(async input => ({...await original(input),[key]:null}))
  const hold = vi.fn(), commit = vi.fn()
  await expect(processInboundUtiltsMessage({
   actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
   commitDurableE66Qualification:commit,holdDurableE66MissingPeakReview:hold,
  })).rejects.toThrow('e66_peak_review_ack_unqualified')
  expect(hold).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
 })

it('F521 does not park a combined source on technical draft failure', async () => {
 const message = missingPeakSource(false,false,energyWithPeak)
 io.ack.mockRejectedValueOnce(new Error('technical_route_unavailable'))
 const hold = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66PeakEnergyReview:hold,
 })).rejects.toThrow('technical_route_unavailable')
 expect(hold).not.toHaveBeenCalled()
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it('F521 reuses the physical CONTRL if the hold failed after storing the original', async () => {
 const message = missingPeakSource()
 const hold = vi.fn().mockRejectedValueOnce(new Error('interrupted hold')).mockResolvedValue(undefined)
 const run = () => processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66MissingPeakReview:hold,
 })
 await expect(run()).rejects.toThrow('interrupted hold')
 const retained = await io.ack.mock.results[0].value
 const original = io.rpc.getMockImplementation()!
 io.rpc.mockImplementation((name,args) => {
  const reply = original(name,args)
  if (name !== 'gridex_read_outbound_acks_for_source_v2' || args.p_ack_family !== 'CONTRL') return reply
  return Promise.resolve(reply).then(row=>({data:{...row.data, originals:[{status:'qualified',message:retained,payloadHash:hash(retained.raw_payload)}]}}))
 })
 const retry = await run()
 expect(io.reuse).toHaveBeenCalledTimes(1)
 expect(retry.ackIds).toEqual([retained.id])
 expect(io.ack).toHaveBeenCalledTimes(1)
 expect(hold).toHaveBeenCalledTimes(2)
 expect(io.timers.mock.calls[1]).toEqual(io.timers.mock.calls[0])
 expect(io.meter).not.toHaveBeenCalled()
 expect(io.bill).not.toHaveBeenCalled()
})

it.each([
 ['same UNB in a different mail',{data:[{id:'44444444-4444-4444-8444-444444444444'},{id:'other'}],error:null}],
 ['missing original',{data:[],error:null}],
 ['unavailable lookup',{data:null,error:{message:'unavailable'}}],
] as const)('F521 withholds a new positive CONTRL for %s', async (_,response) => {
 const message = missingPeakSource()
 io.reuse.mockResolvedValueOnce(response)
 const hold = vi.fn()
 await expect(processInboundUtiltsMessage({
  actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:message.id,
  commitDurableE66Qualification:vi.fn(),holdDurableE66MissingPeakReview:hold,
 })).rejects.toThrow('e66_peak_review_interchange')
 expect(io.ack).not.toHaveBeenCalled()
 expect(io.timers).not.toHaveBeenCalled()
 expect(hold).not.toHaveBeenCalled()
 expect(io.rpc.mock.calls.some(([name])=>name==='ediel_record_technical_syntax_facet_v2')).toBe(false)
})

it.each([false,true])('F521 stale claim retains a draft for a new prepare-only claim, combined=%s', async combined => {
 const { qualifyNextDurableE66 } = await import('@/lib/inbound-mail/qualifyDurableE66')
 const message = missingPeakSource(false,false,combined ? peakWithEnergy : undefined)
 const sourceId = message.id
 const kind = combined ? 'peak_energy_review' : 'missing_peak_review'
 const scope = {actorUserId:UTILTS_FIXTURE_ACTOR,companyId:message.company_id!,environment:message.environment,
  mailboxId:'55555555-5555-4555-8555-555555555555'}
 const stale = '77777777-7777-4777-8777-777777777777'
 const fresh = '77777777-7777-4777-8777-777777777778'
 const leases = [stale,fresh]
 const attempts: string[] = []
 const original = io.rpc.getMockImplementation()!
 let reused = 0
 io.rpc.mockImplementation((name,args)=>{
  if(name==='gridex_claim_e66_qualification_v1')return {data:{kind:'claimed',phase:'qualification',sourceId,leaseToken:leases.shift()}}
  if(args?.p_phase==='send')return {error:{code:'42501'}}
  if(name==='gridex_commit_e66_qualification_v1'){
   attempts.push(args.p_lease)
   expect(args.p_transactions.operation).toBe(`hold_${kind}`)
   if(args.p_lease!==fresh)return {error:{code:'55000',message:'e66_missing_peak_stale_claim'}}
   const {assessmentId,transactionId}=args.p_transactions
   return {data:{kind,sourceId,assessmentId,transactionId,reason:'UTILTS_MISSING_PEAK_REVIEW',replayed:false}}
  }
  const reply=original(name,args)
  if(name!=='gridex_read_outbound_acks_for_source_v2'||args.p_ack_family!=='CONTRL'||!io.ack.mock.results.length)return reply
  reused++
  return Promise.all([reply,io.ack.mock.results[0].value]).then(([row,retained])=>({
   data:{...row.data,originals:[{status:'qualified',message:retained,payloadHash:hash(retained.raw_payload)}]}}))
 })
 const assertDraftOnly = async () => {
  expect(io.ack).toHaveBeenCalledTimes(1)
  await expect(io.ack.mock.results[0].value).resolves.toMatchObject({
   related_message_id:sourceId,status:'draft',message_family:'CONTRL',ack_outcome:'positive',
  })
  expect(io.from).not.toHaveBeenCalledWith('ediel_outbox')
  expect(io.rpc.mock.calls.some(([,args])=>args?.p_phase==='send')).toBe(false)
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
 }
 await expect(qualifyNextDurableE66(scope)).rejects.toThrow(`e66_${kind}_failed:e66_missing_peak_stale_claim`)
 expect(attempts).toEqual([stale])
 await assertDraftOnly()
 await expect(qualifyNextDurableE66(scope)).resolves.toEqual({state:kind,sourceId})
 expect(attempts).toEqual([stale,fresh])
 expect(reused).toBe(1)
 await assertDraftOnly()
})

it.each([[true, false, true], [false, false, true], [true, true, true], [true, false, false]])(
  'S02 agreement review logs only unmatched indices, daily first %s, all matched %s, current %s', async (first, allMatched, current) => {
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const agreements = await import('@/lib/ediel/operations/reviewReferredS02')
  const history = vi.spyOn(await import('@/lib/ediel/utilts/dokumentIdHistorik'), 'forhamtaUtiltsDokumentIdHistorik').mockResolvedValue(0)
  const lookup = vi.spyOn(agreements, 'reviewRegisteredS02').mockResolvedValue(allMatched ? [0, 1] : [first ? 1 : 0])
  try {
    const source = declaredTestSource(s02PlanningFixture({ company: 'fixture', transactions: s02PlanningPair('clean', first) }))
    io.get.mockResolvedValue(source)
    results = current ? s02PlanningPair('clean', first).map(tx => ({ ...accepted(tx.reference), versionState: 'current' })) : undefined
    const response = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id })
    expect(lookup).toHaveBeenCalledOnce()
    expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([
      ['CONTRL', 'positive'], ['APERAK', 'positive'], ['APERAK', 'positive'],
    ])
    const event = io.event.mock.calls.find(([row]) => row.eventType === 'validated' && row.payload?.canonicalPolicy)?.[0]
    expect(event.eventStatus).toBe(allMatched ? 'success' : 'warning')
    const saved = io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime.s02Review
    expect(saved.agreementReferral).toEqual(allMatched || !current ? undefined : {
      version: 1, sourceMessageId: source.id, companyId: source.company_id, environment: source.environment,
      transactionCount: 2, unmatched: [first ? 0 : 1],
    })
    if (allMatched) expect(event.payload).not.toHaveProperty('s02UnmatchedAgreementIndices')
    else {
      expect(event.payload.s02UnmatchedAgreementIndices).toEqual([first ? 0 : 1])
      expect(event.message).toContain(`avtalsträff för transaktion ${first ? 1 : 2}.`)
      expect(event.message).not.toContain('bytesdatum')
    }
    expect(response.internalReviewRequired).toBe(false)
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
  } finally { lookup.mockRestore(); history.mockRestore() }
})

describe('R04 AV10 – a separate numeric peak never supplies energy or a partial bill', () => {
  function peakMessage(timed: boolean, first: boolean) {
    const message = incoming(false, true, '2026-10-21')
    const peak = "QTY+42:7.5'" + (timed ? "DTM+597:202607010000:203'" : '') + "CCI+++E07::260'CAV+E12::260'"
    const raw = message.raw_payload!.replace('8716867000030', '8716867000016')
      .replace('++KWH', '++KWT').replace("QTY+136:500'\nDTM+597:202607010000:203'\nSTS+7++21::260'", peak)
    const one = raw.indexOf('IDE+24'), two = raw.indexOf('IDE+24', one + 1), end = raw.indexOf('UNT+')
    message.raw_payload = recountEdifactUnt(first ? raw :
      raw.slice(0, one) + raw.slice(two, end) + raw.slice(one, two) + raw.slice(end))
    return message
  }

  it.each([
    ['point', '735999260731000007', '735999260731000014'],
    ['period', '202607010000202607010015', '202606302345202607010000'],
  ])('keeps the conflict for a different %s', async (_, original, other) => {
    const message = peakMessage(false, true)
    message.raw_payload = message.raw_payload!.replace(original, other)
    io.get.mockResolvedValue(declaredTestSource(message))
    results = undefined
    await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
      .rejects.toThrow('billing_context_mismatch')
    for (const effect of [io.meter, io.readiness, io.bill, io.ack]) expect(effect).not.toHaveBeenCalled()
  })

  it.each([true, false])('holds a meter_values pair with mixed processing enabled=%s', async mixed => {
    const message = durablePeakSource(peakMessage(true, false), false, false, { request_scope: 'meter_values' })
    const hold = vi.fn().mockResolvedValue(null), commit = vi.fn()
    const result = await processInboundUtiltsMessage({
      actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id,
      commitDurableE66Qualification: commit, holdDurableE66SeparatePeakReview: hold,
      ...(mixed ? { commitDurableE66MixedQualification: commit } : {}),
    })
    expect(result.internalReviewRequired).toBe(true)
    expect(result.separatePeakReview).toBe('held')
    expect(hold).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'GRIDEX2607E66001', 'GRIDEX2607E66002', [
      expect.objectContaining({ transactionId: 'GRIDEX2607E66002', consumptionContract: expect.objectContaining({
        metering: expect.objectContaining({ capability: 'write' }),
        billing: expect.objectContaining({ requestScope: 'meter_values', capability: 'skip' }),
      }) }),
      expect.objectContaining({ transactionId: 'GRIDEX2607E66001', consumptionContract: expect.objectContaining({
        metering: expect.objectContaining({ capability: 'skip' }), observations: [],
      }) }),
    ])
    expect(io.timers).toHaveBeenCalledBefore(io.ack)
    expect(io.ack).toHaveBeenCalledBefore(hold)
    for (const effect of [commit, io.meter, io.readiness, io.bill]) expect(effect).not.toHaveBeenCalled()
  })

  it.each(['first', 'replay', 'held', 'meterValueId', 'unexpectedMeter', 'sourceId', 'assessmentId', 'transactionId', 'energyTransactionId', 'kind', 'replayed', 'error'])(
    'holds the separate pair in the durable queue, receipt %s', async mode => {
      const { qualifyNextDurableE66 } = await import('@/lib/inbound-mail/qualifyDurableE66')
      const message = peakMessage(mode === 'replay', mode !== 'replay')
      durablePeakSource(message)
      results = undefined
      const sourceId = message.id, leaseToken = '77777777-7777-4777-8777-777777777777'
      const scope = { actorUserId: UTILTS_FIXTURE_ACTOR, companyId: message.company_id!, environment: message.environment,
        mailboxId: '55555555-5555-4555-8555-555555555555' }
      // The durable queue matches both IDEs in one registry read. Supply the point and site
      // of the declared E73 request and let the actual matchE66Points resolve them.
      const point = { id: 'point-a', company_id: scope.companyId, meter_point_id: '735999260731000007',
        site_id: 'site-a', grid_owner_id: 'owner-a' }
      const site = { id: point.site_id, company_id: scope.companyId, customer_id: 'customer-a' }
      const from = io.from.getMockImplementation()!
      io.from.mockImplementation(table => {
        if (table !== 'metering_points' && table !== 'customer_sites') return from(table)
        const bySite = { in(column: string, ids: string[]) {
          expect([column, ids]).toEqual(['id', [site.id]])
          return { data: [site], count: 1, error: null }
        } }
        const byPoint = { or(filter: string) {
          expect(filter).toContain(`meter_point_id.in.("${point.meter_point_id}")`)
          return { order: () => ({ range: () => ({ data: [point], count: 1, error: null }) }) }
        } }
        const eq = (key: string, company: string) => {
          expect([key, company]).toEqual(['company_id', scope.companyId])
          return table === 'customer_sites' ? bySite : byPoint
        }
        return { select(_columns: string, options: { count: string }) {
          expect(options.count).toBe('exact')
          return { eq }
        } }
      })
      const meterValueId = '44444444-4444-4444-8444-444444444441'
      const original = io.rpc.getMockImplementation()!
      io.rpc.mockImplementation((name, args) => {
        if (name === 'gridex_claim_e66_qualification_v1') return { data: { kind: 'claimed', phase: 'qualification', sourceId, leaseToken } }
        if (name !== 'gridex_commit_e66_qualification_v1') return original(name, args)
        expect(args).toMatchObject({
          p_source: sourceId, p_lease: leaseToken, p_company: scope.companyId, p_actor: scope.actorUserId,
          p_mailbox: scope.mailboxId, p_environment: scope.environment,
          p_transactions: { operation: 'apply_separate_energy_review', assessmentId: expect.any(String),
            transactionId: 'GRIDEX2607E66001', energyTransactionId: 'GRIDEX2607E66002' },
        })
        const ids = args.p_transactions.transactions.map((tx: { transactionId: string }) => tx.transactionId)
        expect(ids).toEqual(mode === 'replay' ? ['GRIDEX2607E66002', 'GRIDEX2607E66001'] : ['GRIDEX2607E66001', 'GRIDEX2607E66002'])
        for (const tx of args.p_transactions.transactions) {
          expect(tx).toMatchObject({ meteringPointId: point.id, externalMeteringPointId: point.meter_point_id })
        }
        if (mode === 'error') return { error: { message: 'stale' } }
        const { assessmentId, transactionId, energyTransactionId } = args.p_transactions
        const held = mode === 'held' || mode === 'unexpectedMeter'
        return { data: { kind: held ? 'separate_peak_review' : 'separate_energy_review', sourceId, assessmentId, transactionId, energyTransactionId,
          ...(mode === 'held' ? {} : { meterValueId }),
          replayed: mode === 'replay', [mode]: 'wrong' } }
      })
      const run = qualifyNextDurableE66(scope)
      if (mode === 'first' || mode === 'replay') await expect(run).resolves.toEqual({ state: 'separate_energy_review', sourceId, meterValueId })
      else if (mode === 'held') await expect(run).resolves.toEqual({ state: 'separate_peak_review', sourceId })
      else await expect(run).rejects.toThrow(mode === 'error' ? 'e66_separate_peak_review_failed:stale' : 'e66_separate_peak_review_receipt_invalid')
      expect(io.from).toHaveBeenCalledWith('metering_points')
      expect(io.from).toHaveBeenCalledWith('customer_sites')
      const decisions = io.from.mock.calls.flatMap(([table],index)=>table === 'ediel_inbound_business_decisions'
        ? [io.from.mock.results[index].value] : [])
      const confirmed = mode === 'first' || mode === 'replay' || mode === 'held'
      expect(decisions).toHaveLength(confirmed ? 1 : 0)
      if (confirmed) {
        expect(decisions[0].update).toHaveBeenCalledWith(expect.objectContaining({ decision_status: 'pending_review' }))
        expect(Object.fromEntries(decisions[0].eq.mock.calls)).toEqual({ company_id: message.company_id,
          ediel_message_id: message.id, message_family: 'UTILTS', message_code: 'E66', decision_status: 'ready_to_answer' })
        expect(decisions[0].is).toHaveBeenCalledExactlyOnceWith('metadata->>e66PeakDecision', null)
      }
      expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_commit_e66_qualification_v1')).toHaveLength(1)
      expect(io.ack).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ackFamily: 'CONTRL', outcome: 'positive' }))
      expect(io.timers).toHaveBeenCalledBefore(io.ack)
      for (const effect of [io.meter, io.readiness, io.bill]) expect(effect).not.toHaveBeenCalled()
    },
  )

  it('R04 shows AV10 to the operator after storing only the separate energy', async () => {
    const message = declaredTestSource(peakMessage(true, false), { request_scope: 'meter_values' })
    io.get.mockResolvedValue(message)
    results = undefined
    const rpc = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name, args) => name === 'gridex_sync_current_e66_request_v1'
      ? Promise.resolve({ data: { status: 'received' }, error: null }) : rpc(name, args))
    const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
    const result = await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(result).toMatchObject({ processed: false, summary: expect.stringContaining('maxeffekt') })
    const decisions = io.from.mock.calls.flatMap(([table],index)=>table === 'ediel_inbound_business_decisions'
      ? [io.from.mock.results[index].value] : [])
    expect(decisions).toHaveLength(1)
    expect(decisions[0].update).toHaveBeenCalledWith(expect.objectContaining({ decision_status: 'pending_review' }))
    expect(Object.fromEntries(decisions[0].eq.mock.calls)).toEqual({ company_id: message.company_id,
      ediel_message_id: message.id, message_family: 'UTILTS', message_code: 'E66', decision_status: 'ready_to_answer' })
    expect(io.meter).toHaveBeenCalledTimes(1)
    expect(io.bill).not.toHaveBeenCalled()
  })

  it.each([['approved', 'godkänd'], ['rejected', 'avslagen']] as const)(
    'R04 a later run keeps the saved operator answer %s without a new question', async (answer, label) => {
      const message = declaredTestSource(peakMessage(false, true), { request_scope: 'meter_values' })
      io.get.mockResolvedValue(message)
      results = undefined
      const rpc = io.rpc.getMockImplementation()!
      const id = '44444444-4444-4444-8444-444444444449'
      io.rpc.mockImplementation((name, args) => {
        if (name === 'gridex_sync_current_e66_request_v1') return Promise.resolve({ data: { status: 'received' }, error: null })
        if (name !== 'gridex_read_e66_peak_reviews_v1') return rpc(name, args)
        expect(args).toEqual({ p_company_id: message.company_id, p_environment: message.environment,
          p_actor_user_id: UTILTS_FIXTURE_ACTOR, p_source_id: message.id })
        return Promise.resolve({ data: [{ sourceId: message.id, receivedAt: null, status: 'held', missing: ['agreement'],
          series: null, terms: [], permission: null, decision: { id, decision: answer, reason: 'Prövat', agreementId: null,
            decidedBy: UTILTS_FIXTURE_ACTOR, decidedAt: '2026-12-21T10:00:00Z' } }], error: null })
      })
      const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
      expect(await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }))
        .toMatchObject({ processed: true, summary: expect.stringContaining(label) })
      expect(io.bill).not.toHaveBeenCalled()
    })

  for (const timed of [false, true]) for (const first of [false, true]) {
    for (const scope of ['meter_values', 'billing_underlay'] as const) it(`keeps the separate energy and holds billing, request=${scope} timed=${timed} first=${first}`, async () => {
      const message = peakMessage(timed, first)
      io.get.mockResolvedValue(declaredTestSource(message, { request_scope: scope }))
      results = undefined
      const rpc = io.rpc.getMockImplementation()!
      io.rpc.mockImplementation((name, args) => {
        if (name !== 'gridex_sync_current_e66_request_v1') return rpc(name, args)
        expect(args).toMatchObject({
          p_company_id: message.company_id, p_source_message_id: message.id,
          p_meter_value_ids: ['meter-value'], p_response_patch: {
            billingUnderlayId: null,
            billingUnderlayCandidate: scope === 'meter_values' ? null : { status: 'not_created', reason: 'separate_peak_billing_review' },
          },
        })
        return Promise.resolve({ data: { status: 'received' }, error: null })
      })
      const outcome = await processInboundUtiltsMessage({actorUserId:UTILTS_FIXTURE_ACTOR, edielMessageId:message.id})
      const tx = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')![1].p_transactions
      expect(tx[first ? 0 : 1]).toMatchObject({
        responseType: 'positive_aperak', quantities: [expect.objectContaining({qualifier:'42'})],
        consumptionContract: { observations: [], billing: { capability: 'skip' } },
      })
      expect(io.meter).toHaveBeenCalledTimes(1)
      expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'GRIDEX2607E66002', quantityKwh: '7' }))
      expect(io.readiness).toHaveBeenCalledTimes(1)
      expect(io.ack.mock.calls.map(([a]) => [a.ackFamily, a.outcome])).toEqual([
        ['CONTRL', 'positive'], ['APERAK', 'positive'], ['APERAK', 'positive'],
      ])
      expect(io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime.separatePeakBillingReview).toBe(true)
      expect(io.bill).not.toHaveBeenCalled()
      expect(outcome).toMatchObject({ internalReviewRequired: true, separatePeakReview: 'energy_recorded', billingUnderlayId: null })
      const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
      const state = await applyInboundBusinessStateMachine({
        actorUserId: UTILTS_FIXTURE_ACTOR, message, utiltsInternalReviewRequired: outcome.internalReviewRequired,
        separatePeakReview: outcome.separatePeakReview,
      })
      expect(state).toMatchObject({
        outcome: 'manual_review_required', reviewRequired: true,
        metadata: { reason: 'AV10', billingConsumptionAllowed: false, energyRecorded: true },
      })
      expect(state.metadata).not.toHaveProperty('sideEffectsApplied', false)
      expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
        eventStatus: 'warning', payload: expect.objectContaining({ separatePeakBillingReview: true }),
      }))
    })
  }
})

it.each([
  ['23-DDK-E31-S', 'DDK'],
  ['23-DDQ-E31-S', 'DDK'],
  ['23-DDK-E31-S', 'DDQ'],
] as const)('E33 keeps own BRP separate from DDQ for %s / %s', async (app, role) => {
  const message = e31Receipt(app, role)
  io.get.mockResolvedValue(message)
  results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const rows = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1].p_transactions
  expect(rows).toMatchObject([{ transactionId: 'OWN', disposition: 'internal_review', responseType: 'none', quantities: [] }])
  expect(result.manualReviewReason).toBe('E33')
  expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([['CONTRL', 'positive']])
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1')).toBe(false)
  const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
  expect(await applyInboundBusinessStateMachine({
    message, actorUserId: UTILTS_FIXTURE_ACTOR, utiltsInternalReviewRequired: result.internalReviewRequired,
    utiltsManualReviewReason: result.manualReviewReason,
  })).toMatchObject({ outcome: 'manual_review_required', updated: [],
    metadata: { reason: 'E33', sideEffectsApplied: false, billingConsumptionAllowed: false } })
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

// E33, row 196. Two distinct original envelopes, same company, area, period and IDE.
it.each([true, false])('E33 isolates DDQ from own DDK across two E31 sources, DDK first %s', async first => {
  const ddk = e31Receipt('23-DDK-E31-S', 'DDK', '-1900', false, undefined,
    { id: '22222222-2222-4222-8222-222222222201', interchange: 'E33DDK' })
  const ddq = e31Receipt('23-DDQ-E31-S', 'DDQ', '-1204', false, undefined,
    { id: '22222222-2222-4222-8222-222222222202', interchange: 'E33DDQ' })
  expect(ddq.company_id).toBe(ddk.company_id)
  expect(ddq.id).not.toBe(ddk.id)
  results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  for (const message of first ? [ddk, ddq] : [ddq, ddk]) {
    const held = message === ddk
    io.get.mockResolvedValue(message)
    const rpcStart = io.rpc.mock.calls.length, ackStart = io.ack.mock.calls.length
    const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(result.internalReviewRequired).toBe(held)
    if (held) expect(result.manualReviewReason).toBe('E33')
    const calls = io.rpc.mock.calls.slice(rpcStart)
    const writes = calls.filter(([name]) => name === 'gridex_persist_utilts_consumption_v1')
    expect(writes.map(([,args]) => args)).toMatchObject([{
      p_company_id: message.company_id, p_source_message_id: message.id, p_environment: message.environment,
      p_raw_payload: message.raw_payload, p_transactions: [held
        ? { transactionId: 'OWN', disposition: 'internal_review', responseType: 'none', quantities: [] }
        : { transactionId: 'OWN', disposition: 'accepted', responseType: 'positive_aperak',
            quantities: [{ qualifier: '136', value: '-1204' }] }],
    }])
    expect(io.ack.mock.calls.slice(ackStart).map(([a]) => [a.ackFamily, a.outcome])).toEqual(
      held ? [['CONTRL','positive']] : [['CONTRL','positive'],['APERAK','positive']])
    expect(calls.filter(([name]) => name === 'gridex_finalize_utilts_transaction_ack_v1').map(([,args]) => args))
      .toMatchObject(held ? [] : [{ p_company_id: ddq.company_id, p_source_message_id: ddq.id,
        p_transaction_id: 'OWN', p_response_type: 'positive_aperak' }])
  }
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it('E33 preserves the actual field 516 error on a separate IDE', async () => {
  const message = e31Receipt('23-DDK-E31-S', 'DDK', undefined, false, [
    { id: 'GOOD', values: ['QTY+136:-1204'] }, { id: 'BAD', values: [] },
  ])
  io.get.mockResolvedValue(message)
  results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const rows = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1].p_transactions
  expect(result.manualReviewReason).toBe('E33')
  expect(rows).toMatchObject([
    { transactionId: 'GOOD', disposition: 'internal_review', responseType: 'none', quantities: [] },
    { transactionId: 'BAD', disposition: 'guide_rejected', responseType: 'negative_aperak' },
  ])
  expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome]))
    .toEqual([['CONTRL', 'positive'], ['APERAK', 'negative']])
})

it.each([
  ['23-DDK-S01-S', 'DDK'],
  ['23-DEA-S01-T', 'DDK'],
  ['23-DEA-S01-T', 'DEA'],
])('E33 checks both S01 process %s and own role %s in production', async (app, role) => {
  const message = incoming(false, false, '2026-10-01')
  message.environment = 'production'
  message.message_code = 'S01'
  message.application_reference = app
  message.customer_id = null
  message.site_id = null
  message.metering_point_id = null
  message.raw_payload = s01L359AggregateWire(message.raw_payload!, [
    { transactionId: 'AREA01', latestUpdateDate: '202607010040', quantity: '500' },
  ]).replace('23-DDK-S01-S', app).replace("NAD+DDK'", `NAD+${role}'`)
  io.get.mockResolvedValue(declaredTestSource(message))
  results = undefined
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  const persisted = io.rpc.mock.calls.find(([name]) => name === 'gridex_persist_utilts_consumption_v1')?.[1]
  if (role === 'DEA') {
    expect(persisted.p_transactions).toMatchObject([{ transactionId: 'AREA01', disposition: 'accepted' }])
    return
  }
  expect(persisted.p_transactions).toMatchObject([
    { transactionId: 'AREA01', disposition: 'internal_review', responseType: 'none', quantities: [] },
  ])
  expect(result.manualReviewReason).toBe('E33')
  expect(result.internalReviewRequired).toBe(true)
  expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([['CONTRL', 'positive']])
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it('R18 keeps ambiguous supply periods out of date comparisons regardless of row order', async () => {
  const { utiltsTransactionSupplyPeriods } = await import('@/lib/ediel/utiltsEngine.part-1')
  const row = { transactionReference: 'SWITCH', meteringPointId: 'POINT', supplyFrom: '2027-01-01T00:00:00+01:00' }
  const other = { ...row, transactionReference: 'OTHER' }
  for (const change of [{ supplyFrom: '2027-01-02T00:00:00+01:00' }, { supplyTo: '2027-02-01T00:00:00+01:00' }, { meteringPointId: 'OTHER' }]) {
    const conflicting = { ...row, ...change }
    for (const candidates of [[row, conflicting, row], [conflicting, row], [row, conflicting]]) {
      const message = incoming()
      message.parsed_payload = { utiltsTransactionMatches: [...candidates, other, other] }
      const periods = utiltsTransactionSupplyPeriods(message)
      expect(periods.has('SWITCH')).toBe(false)
      expect(periods.get('OTHER')).toEqual({ fran: row.supplyFrom, till: null })
    }
  }
})

it.each([[true, true], [false, true], [true, false]])('R18 trusts only registered conflicts, own first %s, conflict %s', async (first, conflict) => {
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const agreements = await import('@/lib/ediel/operations/reviewReferredS02')
  const history = vi.spyOn(await import('@/lib/ediel/utilts/dokumentIdHistorik'), 'forhamtaUtiltsDokumentIdHistorik').mockResolvedValue(0)
  const lookup = vi.spyOn(agreements, 'reviewRegisteredS02').mockImplementation(async (...args) => {
    if (conflict) args[6]?.(first ? 0 : 1)
    return []
  })
  try {
    const source = s02PlanningFixture({ company: 'fixture', transactions: s02PlanningPair('clean', first) })
    const match = { transactionReference: 'S02-OWN', meteringPointId: 'POINT', supplyFrom: '2026-10-01T00:00:00+02:00' }
    source.parsed_payload = { utiltsTransactionMatches: [match, { ...match, supplyFrom: '2026-10-02T00:00:00+02:00' }] }
    io.get.mockResolvedValue(declaredTestSource(source))
    results = undefined
    await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id })
    expect(io.event.mock.calls.filter(([row]) => row.payload?.s02ConflictingSupplyIndices).map(([row]) => row.payload.s02ConflictingSupplyIndices))
      .toEqual(conflict ? [[first ? 0 : 1]] : [])
    expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([
      ['CONTRL', 'positive'], ['APERAK', 'positive'], ['APERAK', 'positive'],
    ])
    expect(io.bill).not.toHaveBeenCalled()
    expect(io.meter).not.toHaveBeenCalled()
    expect(lookup).toHaveBeenCalledOnce()
  } finally { lookup.mockRestore(); history.mockRestore() }
})

it.each(['conflict', 'unavailable'] as const)('R18 preserves %s in the stored review and final event even with matching terms', async kind => {
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const agreements = await import('@/lib/ediel/operations/reviewReferredS02')
  const history = vi.spyOn(await import('@/lib/ediel/utilts/dokumentIdHistorik'), 'forhamtaUtiltsDokumentIdHistorik').mockResolvedValue(0)
  const lookup = vi.spyOn(agreements, 'reviewRegisteredS02').mockImplementation(async (...args) => {
    const report = kind === 'conflict' ? args[6] : args[7]
    report?.(1)
    report?.(1)
    report?.(999)
    return [0, 1]
  })
  try {
    const source = declaredTestSource(s02PlanningFixture({ company: 'fixture', transactions: s02PlanningPair('clean', true) }))
    io.get.mockResolvedValue(source)
    results = undefined
    const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id })
    expect(result).toMatchObject({internalReviewRequired:true, manualReviewReason:'S02_SWITCH_DATE'})
    const { applyInboundBusinessStateMachine } = await import('@/lib/ediel/flows/inboundBusinessStateMachine')
    expect(await applyInboundBusinessStateMachine({
      actorUserId:UTILTS_FIXTURE_ACTOR, message:source, utiltsInternalReviewRequired:result.internalReviewRequired,
      utiltsManualReviewReason:result.manualReviewReason,
    })).toMatchObject({ outcome:'manual_review_required', reviewRequired:true, updated:[],
      metadata:{ reason:'S02_SWITCH_DATE', owner:'metering', billingConsumptionAllowed:false } })
    expect(io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime).toMatchObject({
      internalReviewRequired:true, manualReviewReason:'S02_SWITCH_DATE',
    })
    const event = io.event.mock.calls.find(([row]) => row.eventType === 'validated' && row.payload?.canonicalPolicy)?.[0]
    expect(event.eventStatus).toBe('warning')
    const key = kind === 'conflict' ? 's02ConflictingSupplyIndices' : 's02UnavailableSupplyIndices'
    const other = kind === 'conflict' ? 's02UnavailableSupplyIndices' : 's02ConflictingSupplyIndices'
    expect(event.payload[key]).toEqual([1])
    expect(event.message).toContain(kind === 'conflict'
      ? 'motstridiga bytesdatum omgående för transaktion 2.'
      : 'inte kontrolleras för transaktion 2.')
    expect(event.message).not.toContain('transaktion 1')
    expect(event.payload).not.toHaveProperty(other)
    expect(event.payload).not.toHaveProperty('s02UnmatchedAgreementIndices')
    expect(event.message).toContain('Ursprunglig tidsfrist gäller')
    const review = io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime.s02Review
    expect(review).toMatchObject({ [key]: [1], matchedAgreementIndices: [0, 1] })
    expect(review).not.toHaveProperty(other)
    expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([
      ['CONTRL', 'positive'], ['APERAK', 'positive'], ['APERAK', 'positive'],
    ])
    expect(io.bill).not.toHaveBeenCalled()
    expect(io.meter).not.toHaveBeenCalled()
  } finally { lookup.mockRestore(); history.mockRestore() }
})

it.each(['conflict','unavailable'] as const)('R18 flags %s for the operator before any ready decision', async kind => {
  const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
  const history = vi.spyOn(await import('@/lib/ediel/utilts/dokumentIdHistorik'), 'forhamtaUtiltsDokumentIdHistorik').mockResolvedValue(0)
  const lookup = vi.spyOn(await import('@/lib/ediel/operations/reviewReferredS02'), 'reviewRegisteredS02')
    .mockImplementation(async (...args) => { args[kind === 'conflict' ? 6 : 7]?.(1); return [0,1] })
  try {
    const source = declaredTestSource(s02PlanningFixture({ company:'fixture', transactions:s02PlanningPair('clean',true) }))
    io.get.mockResolvedValue(source)
    results = undefined
    const result = await processEdielOperationalMessage({ actorUserId:UTILTS_FIXTURE_ACTOR, edielMessageId:source.id })
    expect(result).toMatchObject({ processed:false, summary:expect.stringContaining('bytesdatum') })
    const decisions = io.from.mock.calls.flatMap(([table],index)=>table === 'ediel_inbound_business_decisions'
      ? [io.from.mock.results[index].value] : [])
    expect(decisions).toHaveLength(1)
    expect(decisions[0].update).toHaveBeenCalledWith(expect.objectContaining({ decision_status:'pending_review' }))
    expect(Object.fromEntries(decisions[0].eq.mock.calls)).toEqual({company_id:source.company_id,ediel_message_id:source.id,
      message_family:'UTILTS',message_code:'S02',decision_status:'ready_to_answer'})
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
    expect(io.ack.mock.calls.map(([call]) => call.ackFamily)).toEqual(['CONTRL','APERAK','APERAK'])
  } finally { lookup.mockRestore(); history.mockRestore() }
})

it('R18 does not clear a prior date referral when document history is unavailable on retry', async()=>{
  const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
  const history=vi.spyOn(await import('@/lib/ediel/utilts/dokumentIdHistorik'),'forhamtaUtiltsDokumentIdHistorik').mockRejectedValue(Error('offline'))
  try {
    const source=declaredTestSource(s02PlanningFixture({company:'fixture',transactions:s02PlanningPair('clean',true)}))
    source.validation_report={utiltsRuntime:{s02Review:{s02ConflictingSupplyIndices:[1],
      transactions:[{transactionIndex:1,reason:'AV11',importAllowed:false,internalReviewRequired:true}]}}}
    io.get.mockResolvedValue(source)
    results=undefined
    const result=await processEdielOperationalMessage({actorUserId:UTILTS_FIXTURE_ACTOR,edielMessageId:source.id})
    expect(result.processed).toBe(false)
    expect(io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime.s02Review.s02UnavailableSupplyIndices).toEqual([1])
    expect(io.bill).not.toHaveBeenCalled()
  } finally { history.mockRestore() }
})

it.each([false,true])('R18 retains a structural hold on retry without a new IDE match, prior date referral %s', async prior => {
  const { processEdielOperationalMessage } = await import('@/lib/ediel/operationalBridge')
  const structure = await import('@/lib/ediel/utilts/qualifyReceivedStructure')
  const receipt = vi.spyOn(await import('@/lib/ediel/operations/s02ReceiptReview'), 's02ReceiptReview').mockReturnValue(undefined)
  const qualify = structure.qualifyReceivedUtiltsStructure
  const qualification = vi.spyOn(structure, 'qualifyReceivedUtiltsStructure').mockImplementation(async input =>
    ({ ...await qualify(input), hasInternalReview: true }))
  try {
    const source = declaredTestSource(s02PlanningFixture({ company:'fixture', transactions:s02PlanningPair('clean',true) }))
    if (prior) source.validation_report={utiltsRuntime:{s02Review:{s02ConflictingSupplyIndices:[1],
      transactions:[{transactionIndex:1,reason:'AV11',importAllowed:false,internalReviewRequired:true}]}}}
    io.get.mockResolvedValue(source)
    results = undefined
    const result = await processEdielOperationalMessage({actorUserId:UTILTS_FIXTURE_ACTOR, edielMessageId:source.id})
    expect(result.processed).toBe(false)
    const report = io.update.mock.calls.at(-1)?.[0].validationReport.utiltsRuntime
    expect(report.s02Review?.matchedAgreementIndices).toBeUndefined()
    expect(report.s02Review?.s02UnavailableSupplyIndices).toEqual(prior ? [1] : undefined)
    expect(io.bill).not.toHaveBeenCalled()
  } finally { receipt.mockRestore(); qualification.mockRestore() }
})

it('R18 keeps internal structure holds ahead of S02 agreement and date reads', async () => {
  const { processInboundUtiltsMessageByCanonicalPolicy } = await import('@/lib/ediel/flows/utiltsInboundPolicyProcessor')
  const structure = await import('@/lib/ediel/utilts/qualifyReceivedStructure')
  const qualify = structure.qualifyReceivedUtiltsStructure
  const qualification = vi.spyOn(structure, 'qualifyReceivedUtiltsStructure').mockImplementation(async input => {
    const result = await qualify(input)
    result.hasInternalReview = true
    return result
  })
  const lookup = vi.spyOn(await import('@/lib/ediel/operations/reviewReferredS02'), 'reviewRegisteredS02')
  try {
    const source = declaredTestSource(s02PlanningFixture({ company: 'fixture', transactions: s02PlanningPair('clean', true) }))
    io.get.mockResolvedValue(source)
    results = undefined
    await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id })
    expect(lookup).not.toHaveBeenCalled()
    const event = io.event.mock.calls.find(([row]) => row.eventType === 'validated' && row.payload?.canonicalPolicy)?.[0]
    expect(event.eventStatus).toBe('warning')
    expect(event.message).toContain('strukturunderlag')
    expect(event.payload).not.toHaveProperty('s02ConflictingSupplyIndices')
    expect(event.payload).not.toHaveProperty('s02UnavailableSupplyIndices')
    expect(io.bill).not.toHaveBeenCalled()
    expect(io.meter).not.toHaveBeenCalled()
  } finally { qualification.mockRestore(); lookup.mockRestore() }
})
