import {
  extractUtiltsMeteringSeries, flattenUtiltsTransactionSeries, itemToUtiltsSeriesItem, totalQuantityFromMeteringSeries,
} from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { reviewTransactionReadings } from '@/lib/ediel/utilts/e66ReadingReview'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { resolveUtiltsProcessabilityPolicy, utiltsProcessabilityPolicyForRevision } from '@/lib/ediel/rulebook/utilts25A4'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { storeMeteringValueBatch } from '@/lib/ediel/metering/meteringValueStorage'
import { evaluateEdielProductionSendLock } from '@/lib/ediel/core/productionGuards'
import { preflightEdielMessageRow, preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { runUtiltsOperationsEngine } from '@/lib/ediel/utilts/engine'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { rebuildUtiltsRuntimeResult, runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { readPeriodicReasonAuthority } from '@/lib/ediel/utilts/periodicReasonAuthority'
import { qualifyReceivedUtiltsStructure } from '@/lib/ediel/utilts/qualifyReceivedStructure'
import { compareUtiltsStructure } from '@/lib/ediel/utilts/structuralComparison'
import { receivedUtiltsOwnerFixture } from './helpers/utiltsCanonicalOwnerIo'
import { comparisonInput, structureVersion, utiltsStructureWire } from './helpers/structuralComparisonFixtures'
import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { parseE66Observations } from '@/lib/ediel/utilts/e66'
import { ingestUtiltsE66MeteringValues } from '@/lib/ediel/metering/meteringValueEngine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { utiltsQuantityUnitGuideIssues } from '@/lib/ediel/utilts/quantityUnitScope'
import { utiltsDecimalGuideIssues } from '@/lib/ediel/utilts/quantityPrecision'
import { reviewE66Consumption, matchesE66Consumption } from '@/lib/ediel/utilts/e66ReadingReview'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { bindingRpcRows, boundFixtureContract } from './helpers/utiltsBoundFixture'
import {
  buildUtiltsTransactionPersistencePayload,
  prepareUtiltsPersistenceRpcArguments,
  validateUtiltsPersistenceResults,
  type UtiltsBoundPersistenceInput,
} from '@/lib/ediel/utilts/transactionPersistence'
import { normalizeAndStoreMeteringValue } from '@/lib/metering/normalizeMeteringValues'
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({
  normalizeAndStoreMeteringValue: vi.fn(async () => ({ status: 'stored', meteringValue: { id: 'stored-row' } })),
}))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: vi.fn() }))
const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
beforeEach(() => {
  vi.clearAllMocks()
  io.from.mockReset()
  io.rpc.mockReset()
})
function persistedSource(raw: string) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(
      async (): Promise<{ data: { immutable_payload_hash: string | null } | null; error: Error | null }> => ({
        error: null,
        data: { immutable_payload_hash: createHash('sha256').update(raw).digest('hex') },
      }),
    ),
  }
  io.from.mockReturnValue(query)
  return query
}
const tx = 'GRIDEX2607E66001'
const point = '735999260731000007'

describe('FK-U-F-056-1-08/E66 F245 calendar volumes through the RPC boundary', () => {
  async function prepare(format: string, end: string) {
    const message = observationHandoffMessage(end.startsWith('2028') ? '2028-08-20' : '2027-10-20')
    const rawPayload = message.raw_payload!.replaceAll('202608010000', end).replace('1:802', '1:' + format)
    message.raw_payload = rawPayload
    const runtime = runUtiltsRuntimeForMessage(message)
    expect(runtime.transactionDispositions.map(item => item.disposition)).toEqual(['accepted'])
    const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
    const matches = [{ ...fallback, transactionReference: tx, externalMeteringPointId: point,
      externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
    const contracts = await prepareUtiltsConsumptionContracts({
      message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, dataRequest: null,
      fallback, allowConsumption: true,
    })
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions, matches, rawPayload,
    })
    return { actorUserId: '11111111-1111-4111-8111-111111111111', companyId: message.company_id!,
      sourceMessageId: message.id, environment: message.environment, messageCode: 'E66', rawPayload, transactions, contracts }
  }

  it.each([
    ['802', '202607180000', '2026-07-17T22:00:00.000Z'],
    ['802', '202608010000', '2026-07-31T22:00:00.000Z'],
    ['801', '202608010000', '2026-07-31T22:00:00.000Z'],
    ['801', '202707010000', '2027-06-30T22:00:00.000Z'],
    ['801', '202709010000', '2027-08-31T22:00:00.000Z'],
    ['801', '202807010000', '2028-06-30T22:00:00.000Z'],
  ])('binds one 1:%s volume to its own DTM+324 ending %s', async (format, end, periodEnd) => {
    const input = await prepare(format, end)
    const { p_transactions } = prepareUtiltsPersistenceRpcArguments(input)
    const periodStart = '2026-06-30T22:00:00.000Z'
    expect(p_transactions).toMatchObject([{ transactionId: tx, periodStart, periodEnd,
      consumptionContract: { metering: { capability: 'write', meteringPointId: 'point' },
        observations: [{ sourceOrdinal: 2, periodStart, periodEnd, readAt: periodEnd, resolution: format === '801' ? 'P1Y' : 'P1M' }] },
    }])
    expect(matchesE66Consumption(reviewE66Consumption(tokenizeEdifact(input.rawPayload)), input.contracts[0])).toBe(true)
  })

  it.each(['periodStart', 'periodEnd', 'readAt'] as const)('rejects a shifted %s before the RPC', async field => {
    const input = await prepare('802', '202608010000')
    input.contracts[0].observations[0][field] = '2026-07-17T22:00:00.000Z'
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('observation_interval_unresolved')
  })
})

it('uses the common E66 field matrix without choosing a guide from E5SE5A', () => {
  const prior = resolveUtiltsProcessabilityPolicy('2026-09-30')
  const original = utiltsProcessabilityPolicyForRevision('25-A-4')
  const current = resolveUtiltsProcessabilityPolicy('2026-10-01')
  expect([prior, original, current].map(p => p.guideRevision)).toEqual(['25-A-3', '25-A-4', '25-A-5'])
  const rules = getUtiltsFieldRules('E66')
  for (const policy of [prior, original, current]) {
    expect(policy).toMatchObject({
      associationAssignedCode: 'E5SE5A', fieldMatrixBase: '25-A-3', fieldMatrixOverlayCertified: true,
    })
    for (const field of ['309', '530a', '259', '530b']) {
      expect(policy.removedFieldNumbers).not.toContain(field)
      expect(rules.find(r => r.fieldNo === field)).toMatchObject({
        sourceGuide: policy.fieldMatrixBase, requirements: { E66: 'D' },
      })
    }
  }
})

// U pp.91, 127, 132. The expected meter comes from the independently
// selected structure. A valid SE and an MG both identify a physical meter.
describe('E66 receipt F224 F527 structural comparison', () => {
  it.each(['SE', 'MG'])('compares %s with the meter of the selected register', qualifier => {
    const meter = '7300011000017'
    const raw = utiltsStructureWire({ ids: ['101'], meter }).replace('RFF+MG:', 'RFF+' + qualifier + ':')
    const compare = (expected: string, register: string) =>
      compareUtiltsStructure(comparisonInput(raw, [structureVersion(1, expected, [register])]))
    expect(compare(meter, '101')).toMatchObject({ status: 'matched', codes: [] })
    expect(compare('OTHER', '101')).toMatchObject({ status: 'mismatch', codes: ['E61'] })
    expect(compare(meter, '201')).toMatchObject({ status: 'mismatch', codes: ['E62'] })
  })
})

describe.each(['DDQ', 'DGI'])('E66 %s', (profile) => {
  const asRole = (payload: string) =>
    profile === 'DDQ'
      ? payload
      : payload
          .replace('23-DDQ-', '23-DGI-')
          .replace('NAD+DDQ', 'NAD+DGI')
          .replace('STS+7++E88::260', 'STS+7++E23::260')
  const raw = asRole(energyHandoffMessage('2026-10-21').raw_payload!)
  function body(detail: string) {
    return recountEdifactUnt(raw.slice(0, raw.indexOf('SEQ++1')) + detail + "'\n" + raw.slice(raw.indexOf('UNT+')))
  }
  function custom(text: string) {
    const wire = EdifactEnvelopeCodec.decode(text)
    return EdifactEnvelopeCodec.encode({
      sender: wire.sender!,
      receiver: wire.receiver!,
      senderQualifier: wire.senderQualifier,
      receiverQualifier: wire.receiverQualifier,
      interchangeReference: wire.interchangeReference!,
      environment: 'test',
      applicationReference: '23-' + profile + '-E66-T',
      acknowledgementRequest: true,
      una: {
        componentDataElementSeparator: '*',
        dataElementSeparator: ';',
        releaseCharacter: '!',
        segmentTerminator: '~',
      },
      messages: [
        {
          messageReference: '1',
          messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
          businessSegments: wire.segments
            .filter((segment) => !['UNB', 'UNH', 'UNT', 'UNZ'].includes(segment.tag))
            .map(segmentUntrimmedRaw),
        },
      ],
    })
  }
  const batch = (rawPayload: string, persist = false) =>
    ingestUtiltsE66MeteringValues({
      companyId: 'tenant-a',
      meteringPointId: 'point-a',
      utiltsMessageId: 'message-a',
      rawPayload,
      persist,
    })
  const quantities = body("SEQ++1'QTY+136:0'STS+8+56'SEQ++2'QTY+136:NULL'STS+8+46'SEQ++3'QTY+136:4").replace(
    '202607010015:719',
    '202607010045:719',
  )
  it('FK-U-F-059-3-06/E66', async ({ task }) => {
    for (const text of [quantities, custom(quantities)]) {
      const result = await batch(text)
      const quality = result.observations.map((v) => [v.quantity, v.qualityStatus])
      const normalized = result.normalized.values.map((v) => v.quality)
      Object.assign(task.meta, { profile, field: '520', quality, normalized })
      expect(quality).toEqual([
        [0, '56'],
        [null, '46'],
        [4, null],
      ])
      expect(normalized).toEqual(['estimated', 'missing', 'measured'])
    }
    expect(() => parseE66Observations(body("SEQ++1'QTY+136:5'STS+8+56'STS+8+21"))).toThrow(
      'utilts_quantity_quality_ambiguous',
    )
    expect(() => parseE66Observations(body("SEQ++1'QTY+136:NULL'SEQ++2'QTY+136:NULL'STS+8+46"))).toThrow()
  })
  // Two quarter-hour observations need a half-hour delivery period.
  const twoQuarters = (detail: string) => body(detail).replace('202607010015:719', '202607010030:719')
  describe('E66 receipt', () => {
    // Only the protected I/O is modeled. Bind the real periodic reason reader
    // to the synthetic original, its retained receipt and its actual IDE order.
    async function receive(payload: string, qualified = true, received = '2026-10-21') {
      const base = payload.includes('E66-S') ? observationHandoffMessage(received) : energyHandoffMessage(received)
      const message = receivedUtiltsOwnerFixture({ ...base, application_reference: asRole(base.application_reference!),
        raw_payload: recountEdifactUnt(payload) })
      const policy = resolveCanonicalMessagePolicy(message)!
      expect(policy.guide.guideRevision).toBe('25-A-5')
      if (profile === 'DGI' && qualified) {
        const ids = [...message.raw_payload!.matchAll(/IDE\+24\+([^']+)'/g)].map(match => match[1])
        io.rpc.mockResolvedValueOnce({ error: null, data: {
          version: 1, companyId: message.company_id, environment: message.environment, sourceMessageId: message.id,
          sourcePayloadHash: createHash('sha256').update(message.raw_payload!).digest('hex'),
          status: 'qualified', holdReason: null, expectedReasons: ids.map((transactionId, transactionIndex) => ({
            transactionIndex, transactionId, reasonCode: 'E23', receivedReasonCode: 'E23', scopeHash: 'a'.repeat(64),
            agreementReviewIds: ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'],
          })),
        } })
      }
      const periodicReasonAuthority = qualified ? await readPeriodicReasonAuthority({ message, policy }) : undefined
      if (profile === 'DGI' && qualified) expect(periodicReasonAuthority).toBeDefined()
      const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy, periodicReasonAuthority })
      expect(runtime.validation.syntaxOk).toBe(true)
      return { message, policy, runtime, periodicReasonAuthority }
    }

    const halfHour = (content: string) => twoQuarters(content).replace('202607010020:203', '202607010035:203')
    const missing = "QTY+136:NULL'STS+8+46"
    // U pp.59, 95, 97. The status belongs to one preceding QTY in SG11.
    it.each([
      ['175', missing, 'QTY+136:0'],
      ['175', 'QTY+136:9', missing],
      ['172', missing, 'QTY+136:0'],
      ['175', 'QTY+136:9', 'QTY+136:0'],
    ])('F516 F520 LOC+%s retains %s then %s', async (loc, first, last) => {
      const wire = halfHour("SEQ++1'" + first + "'SEQ++2'" + last).replace('LOC+172', 'LOC+' + loc)
      const { runtime } = await receive(wire)
      expect(runtime.ackPlan.utiltsErrCodes).not.toContain('E90')
      expect(runtime.transactionDispositions).toMatchObject([{ transactionId: tx, disposition: 'accepted', responseType: 'positive_aperak' }])
    })
    it('F516 F520 LOC+175 does not borrow missing status from the next measurement', async () => {
      const bad = halfHour("SEQ++1'QTY+136:0'STS+8+46'SEQ++2'QTY+136:9").replace('LOC+172', 'LOC+175')
      const { runtime } = await receive(bad)
      expect(runtime.ackPlan.utiltsErrCodes).not.toContain('E90')
      expect(runtime.transactionDispositions).toMatchObject([{ transactionId: tx, disposition: 'internal_review', responseType:'none',
        issueCodes:expect.arrayContaining(['UTILTS_E66_MISSING_STATUS_WITH_VALUE']) }])
      expect(runtime.ackPlan.shouldSendAperak).toBe(false)
    })
    it('F516 F520 keeps numeric 46 out of energy while its sibling stays eligible', async () => {
      const wire = body("SEQ++1'QTY+136:0'STS+8+46")
      const good = wire.slice(wire.indexOf('IDE+24'), wire.indexOf('UNT+')).replace(tx, 'GOOD')
        .replace(point, '735999260731000014').replace("STS+8+46'", '')
      const { message, runtime } = await receive(wire.replace('UNT+', good + 'UNT+'))
      expect(reviewE66Consumption(tokenizeEdifact(message.raw_payload!)).permitted).toEqual(new Set(['GOOD']))
      expect(runtime.transactionDispositions[0]).toMatchObject({ transactionId: tx, disposition: 'internal_review', responseType: 'none' })
      expect(runtime.transactionDispositions[1]).toMatchObject({ transactionId: 'GOOD', disposition: 'accepted' })
      expect(runtime.ackPlan.utiltsErrDetails.some(error => error.referenceNumber === 'GOOD')).toBe(false)
    })
    if (profile === 'DGI') it('F520 keeps DGI on hold without a qualified periodic reason', async () => {
      const { runtime } = await receive(halfHour("SEQ++1'" + missing + "'SEQ++2'QTY+136:0"), false)
      expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'internal_review', responseType: 'none',
        issueCodes: expect.arrayContaining(['UTILTS_PERIODIC_REASON_SOURCE_UNAVAILABLE']) }])
    })

    // U pp.60, 82, 127–128, 132. 42 is a peak for the whole interval.
    const power = halfHour("SEQ++1'QTY+42:7.5'CCI+++E07::260'CAV+E12::260").replace('++KWH', '++KWT').replace('8716867000030', '8716867000016')
    const noStep = (wire: string) => wire.replace("DTM+354:15:806'", '')
    const peakProjection = { transactionId: tx, quantities: [{ value: 7.5 }] }
    it.each([false, true])('AV10 excludes numeric power from energy projections and fallbacks, timed %s', timed => {
      const wire = timed ? power.replace("CCI+++E07", "DTM+597:202607010010:203'CCI+++E07") : power
      const message = { ...energyHandoffMessage('2026-10-21'), raw_payload: recountEdifactUnt(noStep(wire)) }
      const fallback = { quantity: 7.5, readAt: '2026-07-01T00:30:00Z' }
      expect.soft(flattenUtiltsTransactionSeries({ transactions: [peakProjection] }, message)).toEqual([])
      expect.soft(itemToUtiltsSeriesItem({ message, item: fallback, fallback, index: 0 })).toBeNull()
      expect.soft(extractUtiltsMeteringSeries({ ...fallback, series: [fallback] }, message)).toEqual([])
      expect.soft(totalQuantityFromMeteringSeries(fallback, message)).toBeNull()
    })
    it.each([false, true])('AV10 preserves the physical 136 sibling and its interval, peak first %s', first => {
      const energy = body("SEQ++1'QTY+136:9")
      const sibling = energy.slice(energy.indexOf('IDE+24'), energy.indexOf('UNT+')).replace(tx, 'GOOD')
        .replace(point, '735999260731000014')
      const peak = noStep(power)
      const split = peak.indexOf(first ? 'UNT+' : 'IDE+24')
      const message = { ...energyHandoffMessage('2026-10-21'),
        raw_payload: recountEdifactUnt(peak.slice(0, split) + sibling + peak.slice(split)) }
      const good = { transactionId: 'GOOD', quantities: [{ qualifier: '136', value: 9 }],
        deliveryPeriodStart: '2026-06-30T22:00:00.000Z', resolution: 'PT15M' }
      const payload = { transactions: first ? [peakProjection, good] : [good, peakProjection], quantity: 16.5 }
      expect.soft(extractUtiltsMeteringSeries(payload, message)).toMatchObject([{ transactionReference: 'GOOD',
        quantity: 9, sourceOrder: first ? 10000 : 0, periodStart: good.deliveryPeriodStart,
        periodEnd: '2026-06-30T22:15:00.000Z' }])
      expect.soft(totalQuantityFromMeteringSeries(payload, message)).toBe(9)
    })
    it('AV10 excludes explicit projected peaks without shifting 136 or recovering an aggregate', () => {
      const message = { ...energyHandoffMessage('2026-10-21'), raw_payload: null }
      const peak = { value: 7.5, qualifier: '42' }
      const transaction = { transactionId: tx, deliveryPeriodStart: '2026-06-30T22:00:00.000Z', resolution: 'PT15M' }
      const payload = { quantity: 7.5, transactions: [{ ...transaction, quantities: [peak] }] }
      expect.soft(totalQuantityFromMeteringSeries(payload, message)).toBeNull()
      expect.soft(totalQuantityFromMeteringSeries({ ...payload, series: [{ value: 7.5 }] }, message)).toBeNull()
      expect.soft(totalQuantityFromMeteringSeries({ quantity: 7.5, series: [peak] }, message)).toBeNull()
      expect.soft(totalQuantityFromMeteringSeries({ series: [peak, { qualifier: "136", value: 9 }] }, message)).toBe(9)
      expect.soft(totalQuantityFromMeteringSeries({ quantity: 7.5, qualifier: '42' }, message)).toBeNull()
      const quantities = [peak, { qualifier: '136', value: 9 }]
      expect.soft(flattenUtiltsTransactionSeries({ transactions: [{ ...transaction, quantities }] }, message))
        .toMatchObject([{ sourceOrder: 1, quantity: 9, periodStart: transaction.deliveryPeriodStart }])
    })
    it.each([true, false])('AV10 requires 136 across projected paths and preserves gaps, peak in transaction %s', inside => {
      const message = { ...energyHandoffMessage('2026-10-21'), raw_payload: null }
      const peak = { qualifier: '42', value: 7.5 }
      const unknown = { value: 7.5 }
      const quantities = inside ? [peak, unknown] : [unknown]
      const transaction = { transactionId: tx, deliveryPeriodStart: '2026-06-30T22:00:00.000Z', resolution: 'PT15M' }
      const payload = { series: inside ? [] : [peak], transactions: [{ ...transaction, quantities }] }
      expect.soft(flattenUtiltsTransactionSeries(payload, message)).toEqual([])
      expect.soft(totalQuantityFromMeteringSeries(payload, message)).toBeNull()
      const extended = { ...payload, transactions: [{ ...transaction, quantities: [...quantities, { qualifier: '136', value: 9 }] }] }
      expect.soft(extractUtiltsMeteringSeries(extended, message)).toMatchObject([{ quantity: 9,
        sourceOrder: quantities.length, periodStart: '2026-06-30T22:15:00.000Z', periodEnd: '2026-06-30T22:30:00.000Z' }])
      expect.soft(totalQuantityFromMeteringSeries(extended, message)).toBe(9)
    })
    it('AV10 detects a peak in later aliases and at message level without summing duplicate series', () => {
      const message = { ...energyHandoffMessage('2026-10-21'), raw_payload: null }
      const peak = { qualifier: '42', value: 7.5 }
      const values = [{ value: 7.5 }]
      expect.soft(totalQuantityFromMeteringSeries({ values, series: [peak] }, message)).toBeNull()
      expect.soft(totalQuantityFromMeteringSeries({ ...peak, transactions: [{ transactionId: tx, quantities: values }] }, message)).toBeNull()
      const energy = [{ qualifier: '136', value: 9 }]
      expect.soft(totalQuantityFromMeteringSeries({ values: energy, readings: energy, series: [peak] }, message)).toBe(9)
    })
    it('F521 numeric peak with missing status stays out of persistence and has no E90', async () => {
      const { runtime, message } = await receive(noStep(power).replace("QTY+42:7.5'", "QTY+42:7.5'STS+8+46'"))
      expect(runtime.ackPlan).toMatchObject({shouldSendAperak:false, utiltsErrCodes:[]})
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
      const rows = buildUtiltsTransactionPersistencePayload({
        messageCode:'E66',transactions:runtime.facts.transactions,dispositions:runtime.transactionDispositions,
        matches:[],rawPayload:message.raw_payload,
      })
      expect(rows).toMatchObject([{transactionId:tx,disposition:'internal_review',quantities:[]}])
    })
    it('F508 F521 requires DTM+354 for energy and permits a standalone peak without it', async () => {
      const energy = await receive(noStep(body("SEQ++1'QTY+136:9")))
      expect(energy.runtime.ackPlan.aperakApplicationErrors).toContainEqual(
        expect.objectContaining({ ercCode: '41', fieldCode: '508', referenceNumber: tx }))
      const peak = await receive(noStep(power))
      expect(peak.runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted', responseType: 'positive_aperak' }])
      expect(peak.runtime.ackPlan.aperakApplicationErrors).toEqual([])
    })
    it('F521 D37 does not claim a register mismatch for a standalone peak without DTM+354', async () => {
      const { message, policy, runtime, periodicReasonAuthority } = await receive(noStep(power).replaceAll('20260701', '20261002'))
      expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
      const version = structureVersion(1, 'M-GRIDEX-2607-01', ['101'])
      version.wire.object.objectId = point
      version.wire.legalSender = version.wire.transportSender = '91100'
      version.wire.legalReceiver = version.wire.transportReceiver = '21660'
      const input = comparisonInput(message.raw_payload!, [version])
      // A real register mismatch still requires a register-bearing observation.
      const reading = observationHandoffMessage('2026-10-21').raw_payload!
        .replaceAll('202607010000', '202610020000').replaceAll('202608010000', '202610030000')
        .replaceAll('RFF+AES:101', 'RFF+AES:201')
      expect(compareUtiltsStructure({ ...input, raw: reading })).toMatchObject({ status: 'mismatch', codes: ['E62'] })
      expect(compareUtiltsStructure(input)).toMatchObject({ status: 'unavailable', codes: [] })
      const monthly = recountEdifactUnt(power.replaceAll('20260701', '20261002').replace('15:806', '1:802'))
      expect(compareUtiltsStructure({ ...input, raw: monthly })).toMatchObject({ status: 'unavailable', codes: [] })
      const decision = await qualifyReceivedUtiltsStructure({ message, runtime, canonicalPolicy: policy, periodicReasonAuthority })
      expect(decision).toMatchObject({ hasInternalReview: true, hasNationalMismatch: false,
        runtime: { transactionDispositions: [{ transactionId: tx, disposition: 'internal_review', responseType: 'none' }],
          ackPlan: { shouldSendAperak: false, utiltsErrCodes: [] } } })
    })
    // U pp.25 fig.14, 82 and 96. VU-04 p.48, product 8716867000016.
    // Time belongs to each peak. A monthly registration cannot replace it.
    const first = '202610281700'
    const second = '202610301115'
    const firstUtc = '2026-10-28T16:00:00.000Z'
    const secondUtc = '2026-10-30T10:15:00.000Z'
    async function peaks(times: readonly (string | null)[], monthly: boolean, emptyTail = false) {
      const base = observationHandoffMessage('2026-11-02')
      const raw = base.raw_payload!
      const header = asRole(raw.slice(0, raw.indexOf('SEQ++1')))
        .replace('260831:1811', '261102:1811').replace('?+0200:406', '?+0100:406')
        .replace('8716867000030', '8716867000016').replace('++KWH', '++KWT')
        .replace('202607010000202608010000:719', '202610010000202611010000:719')
        .replace('597:202608010000:203', '597:202611010100:203')
        .replace("DTM+354:1:802'", monthly ? "DTM+354:1:802'" : '')
      const details = times.map((time, index) => [
        'SEQ++' + (index + 1), 'QTY+42:' + (index + 100),
        ...(time ? ['DTM+597:' + time + ':203'] : []), 'CCI+++E07::260', 'CAV+E12::260',
      ].join("'\n") + "'\n").join('')
      const payload = recountEdifactUnt(header + details + (emptyTail ? "SEQ++3'\n" : "") + raw.slice(raw.indexOf('UNT+')))
      const result = await receive(payload, true, '2026-11-02')
      const parsed = parseUtilts(payload)
      const readings = reviewTransactionReadings(parsed.utiltsObservedTransactions![0], parsed.una, parsed.observationTimezone)
      const version = structureVersion(1, 'M-GRIDEX-2607-01', ['101'])
      version.wire.object.objectId = point
      version.wire.legalSender = version.wire.transportSender = '91100'
      version.wire.legalReceiver = version.wire.transportReceiver = '21660'
      const structure = compareUtiltsStructure(comparisonInput(payload, [version]))
      return { ...result, readings, structure }
    }
    it.each([
      { monthly: true, times: [first, second], expected: [firstUtc, secondUtc] },
      { monthly: false, times: [first, second], expected: [firstUtc, secondUtc] },
      { monthly: true, times: [null], expected: [null] },
      { monthly: false, times: [null], expected: [null] },
    ])('F508 F521 F530b binds own times $times, monthly DTM+354=$monthly', async ({ monthly, times, expected }) => {
      const { message, policy, runtime, periodicReasonAuthority, readings, structure } = await peaks(times, monthly)
      expect(readings).toMatchObject(expected.map((instant, i) => ({
        qualifier: '42', sequence: String(i + 1), value: String(100 + i), characteristic: 'E12', instant,
        reportedTimes: instant ? [instant] : [], issues: [],
      })))
      expect.soft(structure).toMatchObject({ status: 'unavailable', codes: [] })
      expect.soft(runtime.ackPlan.aperakApplicationErrors).toEqual([])
      expect.soft(runtime.ackPlan.utiltsErrCodes).not.toContain('E87')
      expect(runtime.transactionDispositions).toMatchObject([{ transactionId: tx, disposition: 'accepted' }])
      // Unknown measurement method. No automatic register rejection or AV10 grant.
      const decision = await qualifyReceivedUtiltsStructure({ message, runtime, canonicalPolicy: policy, periodicReasonAuthority })
      expect(decision).toMatchObject({ hasInternalReview: true, hasNationalMismatch: false,
        runtime: { transactionDispositions: [{ transactionId: tx, disposition: 'internal_review', responseType: 'none' }],
          ackPlan: { shouldSendAperak: false, utiltsErrCodes: [] } } })
    })

    it.each([
      { times: [null, second], expected: [null, secondUtc] },
      { times: [first, null], expected: [firstUtc, null] },
      { times: [null, null], expected: [null, null] },
    ])('F521 F530b does not borrow a missing time from SG5 or another SG8 for $times', async ({ times, expected }) => {
      // Physical observation placement only. Do not prescribe an external error
      // code for ambiguous mixtures of timed and whole-period peaks.
      const { readings, structure } = await peaks(times, true)
      expect(readings.map(r => r.instant)).toEqual(expected)
      expect(readings.map(r => r.reportedTimes)).toEqual(expected.map(time => time ? [time] : []))
      expect(structure.codes).not.toContain('E62')
    })

    it('F521 F530b does not infer a register mismatch from an empty trailing SG8', async () => {
      const { message, policy, runtime, periodicReasonAuthority, structure } = await peaks([first, second], false, true)
      expect(structure).toMatchObject({ status: 'unavailable', codes: [] })
      const decision = await qualifyReceivedUtiltsStructure({ message, runtime, canonicalPolicy: policy, periodicReasonAuthority })
      expect(decision.runtime.transactionDispositions).toMatchObject([{ disposition: 'internal_review', responseType: 'none' }])
      expect(decision.runtime.ackPlan.utiltsErrCodes).toEqual([])
    })
    it('F521 E87 counts missing energy intervals and excludes a single peak', async () => {
      const energy = await receive(halfHour("SEQ++1'QTY+136:9"))
      expect(energy.runtime.ackPlan.utiltsErrCodes).toContain('E87')
      const peak = await receive(power)
      expect(peak.runtime.ackPlan.utiltsErrCodes).not.toContain('E87')
      expect(peak.runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
    })
    // U 25.A-5 p.127 permits literal NULL. No registered quality is inferred.
    const missingPeak = noStep(power).replaceAll('20260701', '20261002').replace('42:7.5', '42:NULL')
    it.each(['', "'STS+8+46", "'STS+8+21"])('F521 NULL holds a missing peak locally with %s', async status => {
      const { message, policy, runtime, periodicReasonAuthority } = await receive(missingPeak.replace('42:NULL', '42:NULL' + status))
      expect(runtime.transactionDispositions).toMatchObject([{ transactionId: tx, disposition: 'internal_review', responseType: 'none' }])
      expect(runtime.ackPlan).toMatchObject({ shouldSendAperak: false, aperakApplicationErrors: [], utiltsErrCodes: [] })
      const guide = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy, guideOnly: true })
      expect(guide.transactionDispositions).toMatchObject([{ disposition: 'internal_review', responseType: 'none' }])
      const fields = validateCanonicalPolicyFields({ policy, rawPayload: message.raw_payload })
      expect(fields.some(issue => issue.code === 'UTILTS_DECIMAL_FIELD_INVALID')).toBe(false)
      expect(fields).toContainEqual(expect.objectContaining({ blocking: true, severity: 'warning', fieldPath: '521' }))
      const decision = await qualifyReceivedUtiltsStructure({ message, runtime, canonicalPolicy: policy, periodicReasonAuthority })
      expect(decision).toMatchObject({ hasInternalReview: true, hasNationalMismatch: false,
        runtime: { transactionDispositions: [{ disposition: 'internal_review', responseType: 'none' }] } })
      const rows = buildUtiltsTransactionPersistencePayload({
        messageCode: 'E66', transactions: decision.runtime.facts.transactions, dispositions: decision.runtime.transactionDispositions,
        matches: [], rawPayload: message.raw_payload,
      })
      expect(rows).toMatchObject([{ transactionId: tx, disposition: 'internal_review', responseType: 'none', quantities: [] }])
    })
    it('F521 NULL preserves the qualified source and original lexical boundaries', async () => {
      const { message, policy } = await receive(missingPeak)
      const wire = message.raw_payload!
      expect(utiltsDecimalGuideIssues(wire, policy)).toEqual([])
      expect(utiltsDecimalGuideIssues(custom(wire), policy)).toEqual([])
      for (const other of [undefined, { ...policy, direction: 'outbound' }, { ...policy, code: 'E30' },
        { ...policy, guide: { ...policy.guide, guideRevision: '25-A-3' } }, { ...policy, applicationReference: 'OTHER' }]) {
        expect(utiltsDecimalGuideIssues(wire, other)).toContainEqual(expect.objectContaining({ aperakFieldCode: '521' }))
      }
      for (const value of ['BAD', 'null', 'NULL:KWT', "NULL'QTY+220:1", 'NULL+EXTRA']) {
        expect(utiltsDecimalGuideIssues(wire.replace('42:NULL', '42:' + value), policy)).toContainEqual(
          expect.objectContaining({ aperakFieldCode: '521', aperakErcCode: '42' }))
      }
    })
    // U p.127 permits literal NULL independently of the adjacent energy.
    it.each(['136:9:KWH','136'])('F521 mixed isolates malformed QTY+%s', async energy => {
      const raw = body("SEQ++1'QTY+42:NULL'CCI+++E07::260'CAV+E12::260'SEQ++2'QTY+" + energy)
        .replace('++KWH','++KWT').replace('8716867000030','8716867000016').replaceAll('20260701','20261002')
      if (energy === '136') {
        // A missing component also fails syntax. Inspect the decimal projection
        // separately without expecting an application response to invalid syntax.
        const { message, policy } = await receive(missingPeak)
        expect(utiltsDecimalGuideIssues(raw,policy)).toMatchObject([{aperakFieldCode:'516',aperakErcCode:'41'}])
        const invalid = runUtiltsRuntimeForMessage({...message,raw_payload:raw},{canonicalPolicy:policy,guideOnly:true})
        expect(invalid.validation.syntaxOk).toBe(false)
        expect(invalid.ackPlan.shouldSendAperak).toBe(false)
        return
      }
      const { runtime, policy } = await receive(raw)
      expect(utiltsDecimalGuideIssues(raw,policy).some(i => i.aperakFieldCode === '521')).toBe(false)
      expect(runtime.ackPlan.aperakApplicationErrors.some(i => i.fieldCode === '521')).toBe(false)
      expect(runtime.validation.issues).toContainEqual(expect.objectContaining({
        aperakFieldCode:'QTY/C186/6411',aperakErcCode:'42',
      }))
    })
    it.each(['7.5','NULL'])('F521 precedence keeps F245 after registration for %s', async value => {
      const raw = missingPeak.replace('597:202610020035', '597:202610020010').replace('42:NULL','42:' + value)
      const { runtime } = await receive(raw)
      expect(runtime.ackPlan.utiltsErrCodes).toContain('E50')
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'processability_rejected',responseType:'utilts_err',
        issueCodes:expect.arrayContaining(['UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION'])}])
    })
    it('F521 precedence preserves a future F512 rejection', async () => {
      const { runtime } = await receive(missingPeak.replace('597:202610020035', '597:202611010035'))
      expect(runtime.ackPlan.aperakApplicationErrors).toContainEqual(expect.objectContaining({fieldCode:'512',ercCode:'42'}))
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'guide_rejected',responseType:'negative_aperak'}])
    })
    if (profile === 'DGI') {
      it.each([
        ['object_not_assigned','E10'],['object_period_not_assigned','E50'],
        ['assignment_pending_approval',null],
      ] as const)('F521 precedence preserves the DGI decision %s', async (reason,err) => {
        const { message,policy } = await receive(missingPeak,false)
        io.rpc.mockResolvedValueOnce({error:null,data:{
          version:1,companyId:message.company_id,environment:message.environment,sourceMessageId:message.id,
          sourcePayloadHash:createHash('sha256').update(message.raw_payload!).digest('hex'),
          status:'held',holdReason:'ediel_periodic_reason_' + reason,expectedReasons:[],
        }})
        const periodicReasonAuthority = await readPeriodicReasonAuthority({message,policy})
        const runtime = runUtiltsRuntimeForMessage(message,{canonicalPolicy:policy,periodicReasonAuthority})
        if (err) {
          expect(runtime.ackPlan.utiltsErrCodes).toContain(err)
          expect(runtime.transactionDispositions).toMatchObject([{disposition:'processability_rejected',responseType:'utilts_err'}])
        } else {
          expect(runtime.ackPlan.utiltsErrCodes).toEqual([])
          expect(runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none',
            issueCodes:expect.arrayContaining(['UTILTS_PERIODIC_REASON_SOURCE_UNAVAILABLE'])}])
        }
      })
    }

    it.each([true,false])('F521 mixed retains F264 in either order, peak first %s', async first => {
      const peak = "QTY+42:NULL'CCI+++E07::260'CAV+E12::260"
      const energy = 'QTY+136:9'
      const detail = first ? peak + "'SEQ++2'" + energy : energy + "'SEQ++2'" + peak
      const { runtime, message, policy } = await receive(body("SEQ++1'" + detail).replaceAll('20260701', '20261002'))
      const wire = message.raw_payload!
      for (const encode of [(s: string) => s, custom]) {
        expect(utiltsDecimalGuideIssues(encode(wire), policy)).toEqual([])
        expect(utiltsDecimalGuideIssues(encode(wire.replace('136:9', '136:BAD')), policy).map(i => i.aperakFieldCode)).toEqual(['516'])
        expect(utiltsDecimalGuideIssues(encode(wire.replace('136:9', '136:NULL').replace('42:NULL', '42:BAD')), policy)
          .map(i => i.aperakFieldCode)).toEqual(['521'])
      }
      expect(runtime.ackPlan.aperakApplicationErrors).toContainEqual(expect.objectContaining({fieldCode:'264',ercCode:'42'}))
      expect(runtime.ackPlan.aperakApplicationErrors.some(i => i.fieldCode === '521')).toBe(false)
      expect(runtime.transactionDispositions).toMatchObject([{ disposition:'guide_rejected', responseType:'negative_aperak' }])
    })
    it('F521 mixed same SEQ keeps the energy out of an unqualified peak', async () => {
      const { message, policy } = await receive(missingPeak)
      const wire = recountEdifactUnt(message.raw_payload!.replace('42:NULL', "42:NULL'QTY+136:1"))
      const { runtime } = await receive(wire)
      expect(utiltsDecimalGuideIssues(wire, policy)).toEqual([])
      expect(runtime.transactionDispositions[0].disposition).not.toBe('accepted')
      expect(runtime.ackPlan.aperakApplicationErrors.some(i => i.fieldCode === '521')).toBe(false)
    })
    it.each(['9','BAD','NULL'])('F521 mixed preserves energy checks for %s', async value => {
      const raw = body("SEQ++1'QTY+42:NULL'CCI+++E07::260'CAV+E12::260'SEQ++2'QTY+136:" + value)
        .replace('++KWH', '++KWT').replaceAll('20260701', '20261002')
      const { runtime } = await receive(raw)
      const errors = runtime.ackPlan.aperakApplicationErrors
      expect(errors.some(i => i.fieldCode === '521')).toBe(false)
      if (value === '9') expect(runtime.ackPlan.utiltsErrCodes).toContain('E73')
      else expect(errors).toContainEqual(expect.objectContaining({fieldCode:value === 'BAD' ? '516' : '520'}))
    })
    it.each(['172','175'])('F521 mixed retains the E90 policy for LOC+%s', async loc => {
      const raw = body("SEQ++1'QTY+136:0'STS+8+46'SEQ++2'QTY+42:NULL'CCI+++E07::260'CAV+E12::260")
        .replace('++KWH','++KWT').replace('8716867000030','8716867000016').replaceAll('20260701','20261002')
        .replace('LOC+172','LOC+' + loc)
      const { runtime } = await receive(raw)
      expect(runtime.ackPlan.utiltsErrCodes).not.toContain('E90')
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none',
        issueCodes:expect.arrayContaining(['UTILTS_MISSING_PEAK_REVIEW','UTILTS_E66_MISSING_STATUS_WITH_VALUE'])}])
    })
    it('F521 mixed never persists energy under the peak product', async () => {
      const raw = body("SEQ++1'QTY+42:NULL'CCI+++E07::260'CAV+E12::260'SEQ++2'QTY+136:9")
        .replace('++KWH','++KWT').replace('8716867000030','8716867000016').replaceAll('20260701','20261002')
      const { runtime, message, policy } = await receive(raw)
      expect(runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
      const guide = runUtiltsRuntimeForMessage(message,{canonicalPolicy:policy,guideOnly:true})
      expect(guide.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
      const rows = buildUtiltsTransactionPersistencePayload({
        messageCode:'E66',transactions:runtime.facts.transactions,dispositions:runtime.transactionDispositions,
        matches:[],rawPayload:message.raw_payload,
      })
      expect(rows).toMatchObject([{transactionId:tx,quantities:[],responseType:'none'}])
    })
    it.each([true, false])('F521 NULL stays held after a sibling rejection, peak first %s', async firstPeak => {
      const energy = body("SEQ++1'QTY+136:9").replaceAll('20260701', '20261002')
      const sibling = energy.slice(energy.indexOf('IDE+24'), energy.indexOf('UNT+')).replace(tx, 'GOOD')
        .replace(point, '735999260731000014')
      const split = missingPeak.indexOf(firstPeak ? 'UNT+' : 'IDE+24')
      const { message, runtime } = await receive(missingPeak.slice(0, split) + sibling + missingPeak.slice(split))
      const held = firstPeak ? 0 : 1
      expect(runtime.transactionDispositions[held]).toMatchObject({ transactionId: tx, disposition: 'internal_review', responseType: 'none' })
      expect(runtime.transactionDispositions[1-held]).toMatchObject({ transactionId: 'GOOD', disposition: 'accepted' })
      const rebuilt = rebuildUtiltsRuntimeResult({ message, result: runtime, issues: [...runtime.validation.issues, {
        severity: 'error', kind: 'functional', code: 'UTILTS_RECEIVED_STRUCTURE_E62', title: 'E62', description: 'fixture',
        referenceQualifier: 'TN', referenceNumber: 'GOOD', lineItemReference: 'GOOD', utiltsErrCode: 'E62',
      }] })
      expect(rebuilt.transactionDispositions[held]).toMatchObject({ transactionId: tx, disposition: 'internal_review', responseType: 'none' })
      expect(rebuilt.transactionDispositions[1-held]).toMatchObject({ transactionId: 'GOOD', disposition: 'processability_rejected' })
    })
    it('F521 rejects an invalid number on the peak field', () => {
      const invalid = utiltsDecimalGuideIssues(power.replace('42:7.5', '42:BAD'))
      expect(invalid).toContainEqual(expect.objectContaining({ aperakFieldCode: '521', aperakErcCode: '42' }))
    })

    // U pp.91, 121, 127. 1153 is the unknown qualifier. Never assign
    // an invented meter or register to ZZZ. Preserve the unaffected IDE.
    it.each([
      ['F527', "RFF+ZZZ:101'", true], ['F527', "RFF+ZZZ:101'", false],
      ['F224', "RFF+AES:101'RFF+ZZZ:X'", true], ['F224', "RFF+AES:101'RFF+ZZZ:X'", false],
    ] as const)('%s invalid SG8 qualifier %s first=%s', async (_, replacement, first) => {
      const base = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
      const start = base.indexOf('IDE+24'), stop = base.indexOf('UNT+')
      const source = base.slice(start, stop)
      const bad = replacement.startsWith('RFF+AES:')
        ? source.replace(/RFF[+]MG:[^']+'/, "RFF+ZZZ:X'")
        : source.replace("RFF+AES:101'", replacement)
      const good = source.replace(tx, 'GOOD').replace(point, '735999260731000014')
      const context = await receive(base.slice(0, start) + (first ? bad + good : good + bad) + base.slice(stop))
      const { runtime, message } = context
      const original = tokenizeEdifact(message.raw_payload!).segments.find(s => s.raw.startsWith('RFF+ZZZ:'))!
      const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
      const matches = [{ ...fallback, transactionReference: 'GOOD', externalMeteringPointId: '735999260731000014',
        externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
      const contracts = await prepareUtiltsConsumptionContracts({ ...context, matches, dataRequest: null, fallback, allowConsumption: true })
      const rejected = first ? 0 : 1, accepted = 1 - rejected
      expect(contracts[rejected]).toMatchObject({ transactionId: tx, observations: [], metering: { capability: 'skip' }, billing: { capability: 'skip' } })
      expect(contracts[accepted]).toMatchObject({ transactionId: 'GOOD', observations: [{ quantity: '500' }], metering: { capability: 'write' } })
      expect(runtime.transactionDispositions[accepted]).toMatchObject({ disposition: 'accepted', responseType: 'positive_aperak' })
      expect(runtime.transactionDispositions[rejected]).toMatchObject({ disposition: 'guide_rejected', responseType: 'negative_aperak' })
      expect(runtime.validation.issues).toContainEqual(expect.objectContaining({
        aperakErcCode: '42', referenceQualifier: 'ACW', referenceNumber: tx,
        aperakInvalidOccurrence: { segmentIndex: original.index, elementIndex: 1, componentIndex: 0 },
      }))
      expect(runtime.ackPlan.aperakApplicationErrors).toMatchObject([{ ercCode: '42', referenceNumber: tx,
        referenceQualifier: 'ACW', fieldCode: expect.stringMatching(/^(SG8\/)?RFF\/1153$/), text: expect.stringContaining('ZZZ') }])
      expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(false)
    })
  })
  it('binds only the own SG11 status across two quantities in one SEQ', () => {
    const date = "DTM+597:202607010000:203'"
    for (const gap of ['', date]) {
      const payload = twoQuarters("SEQ++1'QTY+136:NULL'" + gap + "STS+8+46'QTY+136:0'" + gap + 'STS+8+56')
      for (const text of [payload, custom(payload)]) {
        expect(parseE66Observations(text)).toMatchObject([
          { quantity: null, qualityStatus: '46', sourceOrder: 0 },
          { quantity: 0, qualityStatus: '56', sourceOrder: 1 },
        ])
      }
    }
    expect(parseE66Observations(twoQuarters("SEQ++1'QTY+136:0'QTY+136:NULL'STS+8+46"))).toMatchObject([
      { quantity: 0, qualityStatus: null },
      { quantity: null, qualityStatus: '46' },
    ])
    expect(() => parseE66Observations(twoQuarters("SEQ++1'QTY+136:0'STS+8+56'MOA+9:10'STS+8+21"))).toThrow(
      'utilts_quantity_quality_ambiguous',
    )
  })
  it.each([
    "PRI+CAL:5'",
    "MOA+9:10'",
    "CCI+++E07::260'",
    "CAV+E12::260'",
    "DTM+597:202607010000:203'DTM+597:202607010015:203'",
  ])('refuses a quality after %s before metering', async (gap) => {
    for (const detail of [
      "QTY+136:NULL'" + gap + "STS+8+46'QTY+136:0'STS+8+56",
      "QTY+136:NULL'STS+8+46'QTY+136:0'" + gap + 'STS+8+56',
    ]) {
      const payload = body("SEQ++1'" + detail)
      for (const text of [payload, custom(payload)]) {
        expect(() => parseE66Observations(text)).toThrow('utilts_quantity_quality_scope_unavailable')
        await expect(batch(text)).rejects.toThrow('utilts_quantity_quality_scope_unavailable')
      }
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  })
  it.each(['8+46 ', '8+46:EXTRA', '8:EXTRA+46', '8::260+46', '8+46+EXTRA'])(
    'does not normalize a malformed SG11 quality %s into a missing reading',
    (fields) => {
      const valid = body("SEQ++1'QTY+136:NULL'STS+8+46")
      const plain = valid.replace("STS+8+46'", 'STS+' + fields + "'")
      const alternate = custom(valid).replace(
        'STS;8;46~',
        'STS;' + fields.replaceAll('+', ';').replaceAll(':', '*') + '~',
      )
      for (const text of [plain, alternate]) {
        expect(() => parseE66Observations(text)).toThrow('utilts_quantity_quality_unsupported')
      }
    },
  )
  it('FK-U-F-059-3-05/E66', ({ task }) => {
    const obs = parseE66Observations(asRole(observationHandoffMessage().raw_payload!))
    expect(obs).toMatchObject([
      { quantity: 500, unit: 'KWH', sourceOrder: 2, registerCode: null, meterNumber: null, qualityStatus: null },
    ])
    expect(parseE66Observations(body("SEQ++1'QTY+42:10'STS+8+56'SEQ++2'QTY+136:0"))).toMatchObject([
      { quantity: 0, qualityStatus: null, sourceOrder: 1 },
    ])
    Object.assign(task.meta, { profile, field: '516', obs })
  })
  it('FK-U-F-058-1-04/E66', ({ task }) => {
    // Decoding and isolation only. This does not certify GIAI on the first register reading.
    const samples = []
    for (const [qualifier, meter] of [
      ['MG', 'M?+B'],
      ['SE', '123456789012345675'],
    ]) {
      const text = twoQuarters("SEQ++1'RFF+AES:201'RFF+" + qualifier + ':' + meter + "'QTY+136:7'SEQ++2'QTY+136:8")
      const obs = parseE66Observations(text)
      expect(obs.map((o) => [o.registerCode, o.meterNumber])).toEqual([
        ['201', meter.replace('?', '')],
        [null, null],
      ])
      samples.push([qualifier, obs[0].meterNumber])
    }
    Object.assign(task.meta, { profile, field: '224', samples })
  })
  it.each([
    'RFF+MG:M1+EXTRA',
    'RFF+SE:123456789012345675+EXTRA',
    'RFF+AES:101+EXTRA',
    'RFF+MG:M1 ',
    'RFF+AES:' + 'A'.repeat(71),
  ])('does not attribute malformed SG8 identities to energy values (%s)', async (ref) => {
    const payload = body("SEQ++1'" + ref + "'QTY+136:7")
    for (const text of [payload, custom(payload)]) {
      expect(() => parseE66Observations(text)).toThrow('utilts_observation_reference_ambiguous')
      await expect(batch(text)).rejects.toThrow('utilts_observation_reference_ambiguous')
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  })
  it('preserves released data within a full length C506 identity', () => {
    const value = 'A'.repeat(68) + '?+1'
    const payload = body("SEQ++1'RFF+MG:" + value + "'RFF+AES:201'QTY+136:7")
    for (const text of [payload, custom(payload)]) {
      expect(parseE66Observations(text)).toMatchObject([{ meterNumber: value.replace('?', ''), registerCode: '201' }])
    }
  })
  it('rejects duplicate or misplaced meter identities rather than attributing one', () => {
    for (const data of [
      "RFF+MG:OTHER'RFF+SE:123456789012345675'QTY+136:1",
      "QTY+136:1'RFF+MG:OTHER",
      "RFF+AES:A'RFF+AES:B'QTY+136:3",
    ]) {
      expect(() => parseE66Observations(body("SEQ++1'" + data))).toThrow()
    }
  })
  function sibling() {
    const a = body("SEQ++1'RFF+AES:201'RFF+MG:OTHER'QTY+136:99'STS+8+56")
    const b = raw
      .slice(raw.indexOf('IDE+24'), raw.indexOf('UNT+'))
      .replace(tx, 'TWO')
      .replace(point, '735999260731000014')
      .replace("LOC+239+TES:SVK:260'", '')
    return recountEdifactUnt(a.replace('UNT+', b + 'UNT+'))
  }
  it('keeps metadata and quantities on their own IDE and refuses a combined single-point batch', async () => {
    const both = sibling()
    expect(parseE66Observations(both)[1]).toMatchObject({
      transactionReference: 'TWO',
      meteringPointExternalId: '735999260731000014',
      registerCode: null,
      meterNumber: null,
      gridAreaId: null,
      qualityStatus: null,
    })
    await expect(batch(both)).rejects.toThrow()
    await expect(batch(both, true)).rejects.toThrow()
    expect(io.from).not.toHaveBeenCalled()
  })
  it('never creates a metering batch without an accepted transaction binding', async () => {
    await expect(batch(raw, true)).rejects.toThrow()
    expect(io.from).not.toHaveBeenCalled()
  })
  it('FK-U-F-060-1-05/E66', ({ task }) => {
    const power = body("SEQ++1'QTY+42:7.5'STS+8+56'CCI+++E07::260'CAV+E12::260").replace('++KWH', '++KWT').replace('8716867000030', '8716867000016')
    expect(parseE66Observations(power)).toEqual([])
    expect(utiltsQuantityUnitGuideIssues(power)).toEqual([])
    const wrong = utiltsQuantityUnitGuideIssues(power.replace('++KWT', '++KWH'))
    expect(wrong).toContainEqual(expect.objectContaining({ aperakFieldCode: '264', referenceNumber: tx }))
    expect(utiltsDecimalGuideIssues(power.replace('42:7.5', '42:BAD'))).toContainEqual(
      expect.objectContaining({ aperakFieldCode: '521', referenceNumber: tx }),
    )
    Object.assign(task.meta, { profile, field: '521', wrong })
  })
  it('FK-U-F-060-1-07/E66', ({ task }) => {
    const status = body("SEQ++1'QTY+42:7.5'STS+8+56'STS+8+56'CCI+++E07::260'CAV+E12::260").replace('++KWH', '++KWT').replace('8716867000030', '8716867000016')
    const wrong = utiltsQuantityUnitGuideIssues(status)
    expect(wrong).toContainEqual(expect.objectContaining({ aperakFieldCode: '520', referenceNumber: tx }))
    Object.assign(task.meta, { profile, field: '520', wrong })
  })
  it('FK-U-F-060-1-06/E66', ({ task }) => {
    const check = (dtm: string) =>
      utiltsRegisterKontroll({
        at: '2026-10-21T11:00:00Z',
        mottagenAt: '2026-10-21T11:00:00Z',
        messageCode: 'E66',
        rawPayload: body("SEQ++1'QTY+42:7.5'" + dtm + "CCI+++E07::260'CAV+E12::260").replace('++KWH', '++KWT').replace('8716867000030', '8716867000016'),
      }).loggade.filter((m) => m.falt === '530b')
    expect(check('')).toEqual([])
    expect(check("DTM+597:202607010000:203'")).toEqual([])
    const future = check("DTM+597:202612010000:203'")
    expect(future).toEqual([expect.objectContaining({ transaktion: tx })])
    Object.assign(task.meta, { profile, field: '530b', future })
  })
  function authorised(versionState: 'current' | 'late_older_history' = 'current', source = raw) {
    const contract = boundFixtureContract(tx, 500)
    const start = '2026-06-30T22:00:00.000Z',
      end = '2026-06-30T22:15:00.000Z'
    Object.assign(contract.observations[0], {
      externalPoint: point,
      sourceLineReference: point,
      gridArea: 'TES',
      periodStart: start,
      periodEnd: end,
      readAt: end,
      resolution: '15',
    })
    const input: UtiltsBoundPersistenceInput = {
      companyId: 'tenant-a',
      environment: 'test',
      sourceMessageId: 'message-a',
      rawPayload: source,
      messageCode: 'E66',
      contracts: [contract],
      transactions: [
        {
          transactionId: tx,
          disposition: 'accepted',
          responseType: 'positive_aperak',
          seriesKind: 'actual',
          issueCodes: [],
          meteringPointId: 'point-a',
          externalMeteringPointId: point,
          gridAreaId: 'TES',
          periodStart: start,
          periodEnd: end,
          registrationDate: null,
          latestUpdateDate: null,
          resolution: '15',
          unit: 'KWH',
          reasonForTransaction: null,
          quantities: [{ qualifier: '136', value: 500, raw: source.match(/QTY\+136:[^']*/)![0], observationId: '1' }],
        },
      ],
    }
    const [outcome] = validateUtiltsPersistenceResults(
      input,
      bindingRpcRows(input).map((row) => ({ ...(row as object), versionState })),
    )
    const message = {
      ...energyHandoffMessage('2026-10-21'),
      id: 'message-a',
      metering_point_id: 'point-a',
      raw_payload: source,
      application_reference: '23-' + profile + '-E66-T',
    }
    return {
      companyId: input.companyId,
      utiltsMessageId: message.id,
      meteringPointId: 'point-a',
      rawPayload: source,
      binding: { outcome, message, actorUserId: 'agent-a' },
    }
  }
  it.each([
    ['F245', '202607010000202607010015', '202607010015202607010030'],
    ['F206', '?+0200:406', '?+0100:406'],
    ['F508', '15:806', '60:806'],
  ])('E66 interval binding rejects a changed %s before the first write', async (_, original, replacement) => {
    const source = raw.replace(original, replacement)
      .replace('202607010020:203', '202607010105:203')
      .replace('202607010015:719', original === '15:806' ? '202607010100:719' : '202607010015:719')
    expect(source).not.toContain(original)
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it('E66 interval binding accepts equivalent instants across offsets', async () => {
    const source = raw.replace('?+0200:406', '?+0100:406')
      .replace('202607010000202607010015', '202606302300202606302315')
      .replace('202607010020:203', '202606302320:203').replace('202607010000:203', '202606302300:203')
    persistedSource(source)
    await storeMeteringValueBatch(authorised('current', source))
    expect(normalizeAndStoreMeteringValue).toHaveBeenCalledWith(expect.objectContaining({
      periodStart: '2026-06-30T22:00:00.000Z', periodEnd: '2026-06-30T22:15:00.000Z',
    }))
  })

  it.each([
    ['1:802', '202607180000', '2026-07-17T22:00:00.000Z', 'P1M'],
    ['1:802', '202608010000', '2026-07-31T22:00:00.000Z', 'P1M'],
    ['1:801', '202709010000', '2027-08-31T22:00:00.000Z', 'P1Y'],
    ['1:804', '202607020000', '2026-07-01T22:00:00.000Z', 'P1D'],
  ])('E66 interval binding checks %s through %s including custom UNA', (step, end, utc, resolution) => {
    const source = raw.replace('15:806', step).replace('202607010015:719', end + ':719')
    for (const original of [source, custom(source)]) {
      const review = reviewE66Consumption(tokenizeEdifact(original))
      const contract = boundFixtureContract(tx)
      const row = contract.observations[0]
      Object.assign(row, { resolution, periodStart: '2026-06-30T22:00:00.000Z', periodEnd: utc, readAt: utc })
      expect(matchesE66Consumption(review, contract)).toBe(true)
      row.readAt = row.periodEnd = '2026-07-01T12:00:00.000Z'
      expect(matchesE66Consumption(review, contract)).toBe(false)
    }
  })

  it('E66 interval binding retains NULL time and physical ordinal before a preliminary value', () => {
    const text = body("SEQ++1'QTY+136:NULL'STS+8+46'SEQ++2'QTY+136:500'STS+8+21")
      .replace('202607010015:719', '202607010030:719')
    const contract = boundFixtureContract(tx)
    const row = contract.observations[0]
    Object.assign(row, { sourceOrdinal: 1, resolution: 'PT15M', quality: '21',
      periodStart: '2026-06-30T22:15:00.000Z', periodEnd: '2026-06-30T22:30:00.000Z', readAt: '2026-06-30T22:30:00.000Z' })
    const check = (original: string) => matchesE66Consumption(reviewE66Consumption(tokenizeEdifact(original)), contract)
    expect(check(text)).toBe(true)
    expect(check(text.replace('0200:406', '0100:406'))).toBe(false)
    expect(check(text.replace("DTM+354", "DTM+324:202607010000202607010030:719'DTM+354"))).toBe(false)
    expect(check(text.replace("DTM+354", "DTM+735:?+0200:406'DTM+354"))).toBe(false)
    row.sourceOrdinal = 0
    expect(check(text)).toBe(false)
  })

  it.each(['', "RFF+AES:202'"])('E66 interval binding continues through a register change to %s', ref => {
    const text = twoQuarters("SEQ++1'RFF+AES:201'QTY+136:500'SEQ++2'" + ref + 'QTY+136:500')
    const check = (original: string) => matchesE66Consumption(reviewE66Consumption(tokenizeEdifact(original)), contract)
    const contract = boundFixtureContract(tx)
    const first = contract.observations[0]
    Object.assign(first, { resolution: 'PT15M', registerCode: '201', periodStart: '2026-06-30T22:00:00.000Z',
      periodEnd: '2026-06-30T22:15:00.000Z', readAt: '2026-06-30T22:15:00.000Z' })
    const next = { ...first, ordinal: 1, sourceOrdinal: 1, registerCode: ref ? '202' : null,
      periodStart: first.periodEnd, periodEnd: '2026-06-30T22:30:00.000Z', readAt: '2026-06-30T22:30:00.000Z' }
    contract.observations.push(next)
    contract.billingContributionOrdinals.push(1)
    expect(parseE66Observations(text).map(row => row.periodStart)).toEqual([first.periodStart, next.periodStart])
    expect(check(text)).toBe(true)
    Object.assign(next, { periodStart: first.periodStart, periodEnd: first.periodEnd, readAt: first.readAt })
    expect(check(text)).toBe(false)
  })

  it('E66 interval binding refuses multiple monthly volumes across registers in a single IDE', () => {
    const text = body("SEQ++1'RFF+AES:201'QTY+136:500'SEQ++2'RFF+AES:202'QTY+136:500")
      .replace('15:806', '1:802').replace('202607010015:719', '202608010000:719')
    const contract = boundFixtureContract(tx)
    const first = contract.observations[0]
    Object.assign(first, { resolution: 'P1M', registerCode: '201', periodStart: '2026-06-30T22:00:00.000Z',
      periodEnd: '2026-07-31T22:00:00.000Z', readAt: '2026-07-31T22:00:00.000Z' })
    contract.observations.push({ ...first, ordinal: 1, sourceOrdinal: 1, registerCode: '202' })
    contract.billingContributionOrdinals.push(1)
    expect(() => parseE66Observations(text)).toThrow('utilts_energy_period_scope_unavailable')
    expect(matchesE66Consumption(reviewE66Consumption(tokenizeEdifact(text)), contract)).toBe(false)
  })

  it('E66 preliminary review identifies only the affected energy slots in both local projections', async () => {
    const text = body("SEQ++1'QTY+136:6'STS+8+56'SEQ++2'QTY+136:0'STS+8+21")
      .replace('202607010015:719', '202607010030:719')
    for (const source of [text, custom(text)]) {
      const result = await batch(source)
      for (const view of [result.normalized, preview(source)]) {
        expect(view.values.map(v => v.quality)).toEqual(['estimated', 'unknown'])
        expect(view.issues).toContainEqual(expect.objectContaining({
          code: 'manual_review', severity: 'warning', sourceOrders: [1],
        }))
      }
      const ordinary = await batch(source.replace('8+21', '8+56').replace('8;21', '8;56'))
      expect(ordinary.normalized.issues).not.toContainEqual(expect.objectContaining({ code: 'manual_review' }))
    }
  })

  it('E66 reading identity checks direct storage of a previously authorised batch', async () => {
    const source = body("SEQ++1'QTY+136:500'SEQ++2'RFF+AES:101'RFF+SE:7300011000018'QTY+220:10000")
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it('delegates exactly the current persisted contract and refuses copied, mixed or historical inputs', async () => {
    vi.clearAllMocks()
    const input = authorised(),
      { binding } = input
    for (const bad of [
      { ...input, permissionId: 'untrusted' },
      {
        ...input,
        companyId: 'tenant-b',
        binding: { ...binding, message: { ...binding.message, company_id: 'tenant-b' } },
      },
      {
        ...input,
        meteringPointId: 'point-b',
        binding: { ...binding, message: { ...binding.message, metering_point_id: 'point-b' } },
      },
      { ...input, binding: { ...binding, outcome: { ...binding.outcome } } },
      { ...input, binding: { ...binding, message: { ...binding.message, environment: 'production' as const } } },
      {
        ...input,
        rawPayload: raw.replace('136:500', '136:600'),
        binding: { ...binding, message: { ...binding.message, raw_payload: raw.replace('136:500', '136:600') } },
      },
      authorised('late_older_history'),
    ])
      await expect(ingestUtiltsE66MeteringValues(bad)).rejects.toThrow()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
    expect(io.from).not.toHaveBeenCalled()
    const source = persistedSource(raw)
    const result = await ingestUtiltsE66MeteringValues(input)
    expect(result.batch).toEqual({ transactionId: tx, values: [{ id: 'stored-row' }] })
    expect(normalizeAndStoreMeteringValue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        companyId: 'tenant-a',
        meteringPointId: 'point-a',
        sourceMessageId: 'message-a',
        quantityKwh: 500,
        sourceTransactionReference: tx,
        immutableAttribution: true,
      }),
    )
    expect(updateMeterValueBillingReadiness).toHaveBeenCalledExactlyOnceWith({ meterValue: { id: 'stored-row' } })
    expect(io.from).toHaveBeenCalledExactlyOnceWith('ediel_messages')
    expect(source.select).toHaveBeenCalledWith('immutable_payload_hash', undefined)
    expect(source.eq.mock.calls).toEqual(
      expect.arrayContaining([
        ['company_id', 'tenant-a'],
        ['id', 'message-a'],
        ['environment', 'test'],
        ['direction', 'inbound'],
        ['message_family', 'UTILTS'],
        ['message_code', 'E66'],
        ['metering_point_id', 'point-a'],
      ]),
    )
  })
  it('refuses a rewritten response hash and payload that no longer match the original', async () => {
    const input = authorised()
    const altered = raw.replace('136:500', '136:600')
    input.binding.outcome.sourceBinding!.rawHash = createHash('sha256').update(altered).digest('hex')
    input.binding.message.raw_payload = altered
    persistedSource(raw)
    await expect(ingestUtiltsE66MeteringValues({ ...input, rawPayload: altered })).rejects.toThrow(
      'utilts_metering_source_mismatch',
    )
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })
  it('stops before the sink when the original cannot be established', async () => {
    for (const result of [
      { data: null, error: null },
      { data: { immutable_payload_hash: null }, error: null },
      { data: null, error: new Error('unavailable') },
    ]) {
      const query = persistedSource(raw)
      query.maybeSingle.mockImplementationOnce(async () => result)
      await expect(ingestUtiltsE66MeteringValues(authorised())).rejects.toThrow('utilts_metering_source_mismatch')
    }
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })
  it('never promotes preliminary, aggregate or unsupported quality to approved consumption', async () => {
    const result = await batch(body("SEQ++1'QTY+136:6'STS+8+21"))
    expect(result.observations[0].qualityStatus).toBe('21')
    expect(result.normalized.values[0].quality).toBe('unknown')
    for (const code of ['113', '125', '46', 'INVALID'])
      expect(() => parseE66Observations(body("SEQ++1'QTY+136:6'STS+8+" + code))).toThrow()
    expect(() => parseE66Observations(raw.replace("MEA+AAZ++KWH'", ''))).toThrow()
    expect(() => parseE66Observations(raw.replace('136:500', '136:BAD'))).toThrow()
  })

  it('refuses to take a location from a measurement or an ambiguous transaction', () => {
    for (const payload of [
      raw.replace('LOC+172+' + point + "::9'", '').replace("SEQ++1'", "SEQ++1'LOC+172+" + point + "::9'"),
      raw.replace('LIN+++', "LOC+239+OTH:SVK:260'LIN+++"),
    ]) {
      expect(() => parseE66Observations(payload)).toThrow()
    }
  })
  const preview = (rawPayload: string) =>
    runUtiltsOperationsEngine({
      rawPayload,
      companyId: 'tenant-a',
      sourceMessageId: 'message-a',
      evaluationAt: '2026-10-21T11:00:00Z',
    }).meteringPreview

  // T §7.5 and U pp.70,78,85. The receiver can ignore unused UN fields.
  // An outbound E5SE5A message still has to omit them.
  const outbound = recountEdifactUnt(
    asRole(energyHandoffMessage('2026-10-21', 'tenant-a', 'test', 'outbound').raw_payload!),
  )
  const send = (payload: string) =>
    preflightEdielPayload({ rawPayload: payload.replace(/[\r\n]/g, ''), messageStandard: 'edifact', mode: 'send' })

  // U 25.A-5 pp.38,95,97. The status belongs to this physical SG11 only.
  const energyWire = (detail: string) => recountEdifactUnt(
    outbound.slice(0, outbound.indexOf('SEQ++1')) + detail + "'" + outbound.slice(outbound.indexOf('UNT+')),
  )
  const qualityIssue = 'UTILTS_OUTBOUND_E66_QUALITY_INVALID'
  // U p.95. 6411 is unused on SG11. Even a matching unit must stay
  // out of QTY. The transaction's unit belongs to SG5 MEA.
  const unitIssue = 'UTILTS_QUANTITY_UNIT_NOT_USED'
  const readingWire = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
  const peakWire = energyWire("SEQ++1'QTY+42:12'DTM+597:202607010000:203'CCI+++E07::260'CAV+E12::260")
    .replace('8716867000030', '8716867000016').replace('++KWH', '++KWT')
  // U §3.6.4 and D3. The original scale matters, including trailing zeros.
  const precisionIssue = 'UTILTS_QUANTITY_PRECISION_INVALID'
  it.each([
    ['516', 'quarter', outbound, '136:500', '136:500.0000'],
    ['516', 'month', readingWire, '136:500', '136:500.0'],
    ['516', 'year', readingWire.replace('1:802', '1:801'), '136:500', '136:500.5'],
    ['517', 'first reading', readingWire, '220:10000', '220:10000.0'],
    ['517', 'second reading', readingWire, '220:11000', '220:11000.1'],
  ])('E66 precision F%s blocks %s before send', (_, __, source, original, changed) => {
    const wire = source.replace(original, changed)
    for (const text of [wire, custom(wire)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === precisionIssue)).toMatchObject([
        { severity: 'error', segment: text === wire ? 'QTY+' + changed : 'QTY;' + changed.replace(':', '*') },
      ])
      expect(result.blocking).toBe(true)
    }
  })
  it.each([
    ['516', 'quarter upper limit', outbound.replace('136:500', '136:9007199254740993.001')],
    ['516', 'reactive energy', outbound.replace('8716867000030', '8716867000047').replace('++KWH', '++K3').replace('136:500', '136:9.1234')],
    ['516', 'individual hour', outbound.replace('15:806', '60:806').replace('136:500', '136:1.1234')],
    ['516', 'missing', energyWire("SEQ++1'QTY+136:NULL'STS+8+46")],
    ['517', 'quarter meter', readingWire.replace('1:802', '15:806').replace('220:10000', '220:10000.12345')],
    ['517', 'hour meter', readingWire.replace('1:802', '60:806').replace('220:10000', '220:10000.12345')],
    ['521', 'peak', peakWire.replace('15:806', '1:802').replace('42:12', '42:12.12345')],
  ])('E66 precision F%s keeps %s separate', (_, __, wire) => {
    for (const text of [wire, custom(wire)]) expect(send(text).issues.map(i => i.code)).not.toContain(precisionIssue)
  })
  it('E66 precision F517 separates annual meter review from energy scale', () => {
    const annual = readingWire.replace('1:802', '1:801')
    const issue = 'UTILTS_OUTBOUND_E66_READING_PRECISION_REVIEW'
    const both = annual.replace('220:10000', '220:10000.0').replace('136:500', '136:500.5')
    for (const text of [both, custom(both)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === issue)).toMatchObject([
        { severity: 'error', segment: text === both ? 'QTY+220:10000.0' : 'QTY;220*10000.0' },
      ])
      expect(result.issues.filter(i => i.code === precisionIssue)).toMatchObject([
        { segment: text === both ? 'QTY+136:500.5' : 'QTY;136*500.5' },
      ])
    }
    const onlyReading = annual.replace('220:10000', '220:10000.0')
    expect(send(onlyReading).blocking).toBe(true)
    expect(send(onlyReading).issues.map(i => i.code)).not.toContain(precisionIssue)
    for (const other of [annual, annual.replace('220:10000', '220:NULL')]) {
      expect(send(other).issues.map(i => i.code)).not.toContain(issue)
    }
  })
  it('E66 inbound precision F517 holds annual reading until meter type is known', async () => {
    const annual = readingWire.replace('1:802', '1:801')
    expect(parseE66Observations(annual)).toMatchObject([{ quantity: 500 }])
    const wire = annual.replace('220:10000', '220:10000.0')
    for (const text of [wire, custom(wire)]) {
      expect(() => parseE66Observations(text)).toThrow('utilts_reading_precision_review')
      expect(preview(text)).toMatchObject({ ok: false, values: [] })
      await expect(batch(text, true)).rejects.toThrow('utilts_reading_precision_review')
    }
    expect(io.from).not.toHaveBeenCalled()
  })

  it('E66 precision F516 isolates IDEs and SG11 and holds the production send lock', () => {
    const first = energyWire("SEQ++1'QTY+136:4.123'QTY+136:5.1234").replace('202607010015:719', '202607010030:719')
    const second = readingWire.slice(readingWire.indexOf('IDE+24'), readingWire.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace('136:500', '136:4.1')
    const raw_payload = recountEdifactUnt(first.replace('UNT+', second + 'UNT+')).replace(/[\r\n]/g, '')
    const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
      application_reference: '23-' + profile + '-E66-T', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === precisionIssue)).toMatchObject([
      { segment: 'QTY+136:5.1234' }, { segment: 'QTY+136:4.1' },
    ])
    expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
      expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + precisionIssue }),
    )
    expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === precisionIssue)).toBe(false)
    for (const other of [raw_payload.replace('E5SE5A', 'OTHER'), raw_payload.replace('BGM+E66', 'BGM+E30')]) {
      expect(send(other).issues.some(i => i.code === precisionIssue)).toBe(false)
    }
    expect(io.from).not.toHaveBeenCalled()
  })

  it.each([
    ['516', 'quarter', raw.replace('136:500', '136:500.0000')],
    ['516', 'month', readingWire.replace('136:500', '136:500.0')],
    ['517', 'reading before energy', readingWire.replace('220:10000', '220:10000.0')],
  ])('E66 inbound precision F%s holds %s before normalizing', async (_, __, wire) => {
    for (const text of [wire, custom(wire)]) {
      expect(() => parseE66Observations(text)).toThrow('utilts_quantity_precision_invalid')
      expect(preview(text)).toMatchObject({ ok: false, values: [] })
      await expect(batch(text, true)).rejects.toThrow('utilts_quantity_precision_invalid')
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })
  it('E66 inbound precision F516 checks the sealed scale on direct replay', async () => {
    const source = raw.replace('136:500', '136:500.0000')
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it.each([
    ['516', 'KWH', '136:500', outbound],
    ['516', 'MWH', '136:500', outbound],
    ['517', 'KWH', '220:11000', readingWire],
    ['517', 'MWH', '220:11000', readingWire],
    ['521', 'KWT', '42:12', peakWire],
    ['521', 'KWH', '42:12', peakWire],
  ])('E66 C186 F%s excludes unit %s on QTY+%s', (_field, unit, value, source) => {
    const quantity = 'QTY+' + value
    expect(source).toContain(quantity + "'")
    const changed = source.replace(quantity, quantity + ':' + unit)
    for (const text of [source, custom(source)]) {
      expect(send(text).issues.map(i => i.code)).not.toContain(unitIssue)
    }
    for (const text of [changed, custom(changed)]) {
      const result = send(text)
      expect(result.ok).toBe(false)
      expect(result.issues.filter(i => i.code === unitIssue)).toMatchObject([{ severity: 'error' }])
    }
  })

  it('E66 C186 F516 isolates the second IDE and holds the send only', () => {
    const valid = outbound.replace(/[\r\n]/g, '')
    const second = valid.slice(valid.indexOf('IDE+24'), valid.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace('QTY+136:500', 'QTY+136:500:KWH')
    const raw_payload = recountEdifactUnt(valid.replace('UNT+', second + 'UNT+'))
    const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
      application_reference: '23-' + profile + '-E66-T', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === unitIssue)).toMatchObject([{ segment: 'QTY+136:500:KWH' }])
    expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
      expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + unitIssue }),
    )
    expect(preflightEdielMessageRow(message, 'parse').issues.map(i => i.code)).not.toContain(unitIssue)
    expect(send(raw_payload.replace('E5SE5A', 'OTHER')).issues.map(i => i.code)).not.toContain(unitIssue)
    expect(io.from).not.toHaveBeenCalled()
  })

  // U pp.59–60,96,98–99. A following QTY cannot supply a missing
  // reading time or an origin. Peak demand can cover the entire period.
  const sourceIssue = 'UTILTS_OUTBOUND_E66_READING_DETAIL_INVALID'
  const readingTime = "DTM+597:202607010000:203'"
  // U pp.56–57,60,80,85. VU-04 / example 37 p.48.
  const peakProduct = "LIN+++8716867000016:::9'"
  const peakMeasure = "MEA+AAZ++KWT'"
  const productIssue = 'UTILTS_OUTBOUND_E66_PRODUCT_INVALID'
  const measureIssue = 'UTILTS_OUTBOUND_E66_UNIT_INVALID'
  // U §§3.6.4 and 3.6.11, F506/F264, example 2f. The SG5 unit and
  // product belong to the same IDE for both energy and register readings.
  const energyProduct = "LIN+++8716867000030:::9'"
  const productWire = (source: string, suffix: string, unit: string) =>
    source.replace('8716867000030', '871686700' + suffix).replace('++KWH', '++' + unit)
  const onlyReadings = recountEdifactUnt(readingWire.replace(/SEQ\+\+3'[\s\S]*?UNT\+/, 'UNT+'))
  it.each([
    ['264', '0030', 'K3'], ['264', '0030', 'KWT'], ['264', '0030', 'XYZ'],
    ['264', '0047', 'KWH'], ['264', '0047', 'KVR'], ['264', '0047', 'MWH'],
    ['264', '0139', 'KWH'], ['264', '0146', 'GWH'],
    ['506', '0016', 'KWT'], ['506', '0023', 'K3'], ['506', '9999', 'KWH'],
  ])('E66 pair F%s holds %s with %s on energy and readings', (field, product, unit) => {
    const code = field === '264' ? measureIssue : productIssue
    expect(onlyReadings).not.toContain('QTY+136')
    for (const source of [outbound, readingWire, onlyReadings]) {
      const wire = productWire(source, product, unit)
      for (const text of [wire, custom(wire)]) {
        const result = send(text)
        expect(result.blocking).toBe(true)
        expect(result.issues.filter(i => i.code === code)).toMatchObject([{ severity: 'error' }])
      }
    }
  })
  it.each(['0047', '0139', '0146'])('E66 pair F506 retains reactive %s with K3', product => {
    for (const source of [outbound, readingWire]) {
      const wire = productWire(source, product, 'K3')
      for (const text of [wire, custom(wire)]) {
        expect(send(text).issues.filter(i => [productIssue, measureIssue].includes(i.code))).toEqual([])
      }
    }
  })
  it.each(['MWH', 'GWH'])('E66 pair F264 keeps %s drafts but requires an exception before send', unit => {
    const rawPayload = productWire(outbound, '0030', unit).replace(/[\r\n]/g, '')
    const draft = preflightEdielPayload({ rawPayload, messageStandard: 'edifact', mode: 'send', validationPurpose: 'render' })
    expect(draft.ok).toBe(true)
    const result = send(rawPayload)
    expect(result.issues.filter(i => i.code === measureIssue)).toMatchObject([{ severity: 'error' }])
    expect(result.blocking).toBe(true)
    expect(parseE66Observations(rawPayload)[0].unit).toBe(unit)
  })
  it('E66 pair F264 follows Stockholm admission across U5 with the same UNH and document date', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const wire = productWire(outbound, '0030', 'MWH')
      vi.setSystemTime(new Date('2026-09-30T21:59:59Z'))
      expect(send(wire).issues.some(i => i.code === measureIssue)).toBe(false)
      vi.setSystemTime(new Date('2026-09-30T22:00:00Z'))
      for (const text of [wire, wire.replace('202610211811', '202609011811')]) {
        expect(send(text).issues.some(i => i.code === measureIssue)).toBe(true)
      }
    } finally { vi.useRealTimers() }
  })
  it('E66 pair F264 holds only the affected IDE through the send lock and never parse', () => {
    const active = outbound.replace(/[\r\n]/g, '')
    const reactive = active.slice(active.indexOf('IDE+24'), active.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace('8716867000030', '8716867000047')
    const raw_payload = recountEdifactUnt(active.replace('UNT+', reactive + 'UNT+'))
    const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
      application_reference: '23-' + profile + '-E66-T', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === measureIssue)).toMatchObject([{ segment: 'IDE+24+GRIDEX2607E66002' }])
    expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
      expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + measureIssue }),
    )
    expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === measureIssue)).toBe(false)
    expect(io.from).not.toHaveBeenCalled()
  })
  it('E66 pair F264 prevents a reading sharing the peak header alone', () => {
    const conflict = productWire(onlyReadings, '0016', 'KWT')
    const mixed = recountEdifactUnt(conflict.replace('UNT+', "SEQ++3'QTY+42:12'CCI+++E07::260'CAV+E12::260'UNT+"))
    for (const text of [mixed, custom(mixed)]) {
      expect(send(text).issues.filter(i => i.code === measureIssue)).toMatchObject([{ severity: 'error' }])
    }
  })
  it.each([
    ['reactive', raw.replace('8716867000030', '8716867000047')],
    ['power', raw.replace('8716867000030', '8716867000016')],
    ['unknown', raw.replace('8716867000030', '8716867009999')],
    ['wrong agency', raw.replace(energyProduct, "LIN+++8716867000030:::260'")],
    ['missing', recountEdifactUnt(raw.replace(energyProduct, ''))],
    ['duplicate', recountEdifactUnt(raw.replace(energyProduct, energyProduct + energyProduct))],
    ['outside SG5', recountEdifactUnt(raw.replace(energyProduct, '').replace("SEQ++1'", "SEQ++1'" + energyProduct))],
  ])('E66 projection F506 rejects %s before active consumption', async (_, source) => {
    for (const text of [source, custom(source)]) {
      expect(() => parseE66Observations(text)).toThrow('utilts_energy_product_unsupported')
      expect(preview(text)).toMatchObject({ ok: false, values: [] })
      await expect(batch(text, true)).rejects.toThrow('utilts_energy_product_unsupported')
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })
  // U pp.19,38,82,97. The IDE supplies F508. Neither application
  // reference nor period alone establishes high-resolution settlement.
  it.each([
    ['1:801', '202707010000'], ['1:802', '202608010000'], ['1:804', '202607020000'],
  ])('E66 inbound F520 F508 holds temporary energy at %s', async (resolution, end) => {
    const interval = (detail: string) => body("SEQ++1'QTY+136:" + detail)
      .replace('15:806', resolution).replace('202607010015:719', end + ':719')
      .replace('202607010020:203', end + ':203')
    for (const value of ['0', '500']) {
      const source = interval(value + "'STS+8+21")
      for (const text of [source, custom(source)]) {
        expect(() => parseE66Observations(text)).toThrow('utilts_quantity_quality_unsupported')
        expect(preview(text)).toMatchObject({ ok: false, values: [] })
        await expect(batch(text, true)).rejects.toThrow('utilts_quantity_quality_unsupported')
      }
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it.each([
    ['1:801', '202707010000'], ['1:802', '202608010000'], ['1:804', '202607020000'],
    ['15:806', '202607010015'], ['60:806', '202607010100'],
  ])('E66 inbound F520 F508 retains other qualities at %s', async (resolution, end) => {
    const cases = [['0', null], ["500'STS+8+56", '56'], ["NULL'STS+8+46", '46']]
    if (resolution.endsWith(':806')) cases.push(["0'STS+8+21", '21'])
    for (const [detail, qualityStatus] of cases) {
      const source = body("SEQ++1'QTY+136:" + detail)
        .replace('15:806', resolution).replace('202607010015:719', end + ':719')
        .replace('202607010020:203', end + ':203')
      for (const text of [source, custom(source)]) {
        const result = await batch(text)
        expect(result.observations).toMatchObject([{ qualityStatus }])
        if (qualityStatus === '21') expect(result.normalized.values[0].quality).toBe('unknown')
      }
    }
    expect(io.from).not.toHaveBeenCalled()
  })

  it.each([
    ['day', "DTM+354:1:804'"], ['month', "DTM+354:1:802'"], ['year', "DTM+354:1:801'"],
    ['missing', ''], ['duplicate', "DTM+354:15:806'DTM+354:15:806'"], ['unknown', "DTM+354:5:806'"],
  ])('E66 inbound F520 F508 refuses a bound quarter replay with %s resolution', async (_, dtm) => {
    const source = recountEdifactUnt(body("SEQ++1'QTY+136:500'STS+8+21").replace("DTM+354:15:806'", dtm))
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it.each([
    ["500'STS+8+21'STS+8+21", 'ambiguous'],
    ["500'DTM+597:202607010000:203'DTM+597:202607010000:203'STS+8+21", 'scope_unavailable'],
    ["500'STS+8+21:BAD", 'unsupported'],
    ["NULL'STS+8+21", 'unsupported'],
    ["500'STS+8+46", 'unsupported'],
    ["500'STS+8+113", 'unsupported'],
  ])('E66 inbound F520 F508 holds the same invalid quality on replay %s', async (detail, error) => {
    const source = body("SEQ++1'QTY+136:" + detail)
    expect(() => parseE66Observations(source)).toThrow('utilts_quantity_quality_' + error)
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it.each([
    "ABC'STS+8+21", "'STS+8+21", " NULL'STS+8+21", "500:EXTRA'STS+8+21", "500+'STS+8+21",
    "5,01'STS+8+21", "500:KWH'STS+8+56", '500+EXTRA', '50A', "NULL:KWH'STS+8+46",
  ])('E66 inbound F516 F520 rechecks original quantity on replay %s', async detail => {
    const source = body("SEQ++1'QTY+136:" + detail)
    expect(() => parseE66Observations(source)).toThrow(/utilts_(decimal_invalid|quantity_scope_unavailable)/)
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it('E66 temporary F520 refuses a direct replay that lost the original mark', async () => {
    const source = body("SEQ++1'QTY+136:500'STS+8+21")
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it('E66 projection F506 binds the original product on direct replay', async () => {
    const source = raw.replace('8716867000030', '8716867000047')
    const input = authorised('current', source)
    persistedSource(source)
    await expect(storeMeteringValueBatch(input)).rejects.toThrow('utilts_metering_binding_mismatch')
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })
  it('E66 projection F506 ignores qualified unused LIN elements only on receipt', async () => {
    const unused = "LIN+1++8716867000030:EN::9'"
    const received = raw.replace(energyProduct, unused)
    for (const text of [received, custom(received)]) {
      expect(preview(text)).toMatchObject({ ok: true, values: [expect.objectContaining({})] })
      expect((await batch(text)).observations).toMatchObject([{ quantity: 500, unit: 'KWH' }])
    }
    expect(send(outbound.replace(energyProduct, unused)).issues.filter(i => i.code === productIssue)).toHaveLength(1)
  })

  it.each([
    ['264', 'absent', ''],
    ['264', 'duplicate', peakMeasure + peakMeasure],
    ['264', 'conflicting', peakMeasure + "MEA+AAZ++KWH'"],
    ['264', 'wrong purpose', "MEA+ABC++KWT'"],
    ['264', 'qualified purpose', "MEA+AAZ:X++KWT'"],
    ['264', 'misplaced value', "MEA+AAZ+KWT'"],
    ['264', 'energy', "MEA+AAZ++KWH'"],
    ['264', 'megawatts', "MEA+AAZ++MAW'"],
    ['264', 'reactive energy', "MEA+AAZ++K3'"],
    ['264', 'trailing space', "MEA+AAZ++KWT '"],
    ['264', 'unknown', "MEA+AAZ++XYZ'"],
    ['506', 'absent', ''],
    ['506', 'duplicate', peakProduct + peakProduct],
    ['506', 'active energy', "LIN+++8716867000030:::9'"],
    ['506', 'wrong agency', "LIN+++8716867000016:::260'"],
    ['506', 'missing agency', "LIN+++8716867000016'"],
    ['506', 'extra classification', "LIN+++8716867000016:X::9'"],
    ['506', 'unused value', "LIN+1++8716867000016:::9'"],
  ])('E66 VU04 F%s blocks %s for instant and period peaks', (field, _, replacement) => {
    const source = field === '264' ? peakMeasure : peakProduct
    const code = field === '264' ? measureIssue : productIssue
    expect(peakWire).toContain(source)
    for (const payload of [peakWire, peakWire.replace(readingTime, '')]) {
      const changed = recountEdifactUnt(payload.replace(source, replacement))
      for (const text of [changed, custom(changed)]) {
        const result = send(text)
        expect(result.blocking).toBe(true)
        expect(result.issues.filter(i => i.code === code)).toMatchObject([{ severity: 'error' }])
      }
    }
  })
  it.each([['264', peakMeasure, measureIssue], ['506', peakProduct, productIssue]])(
    'E66 VU04 F%s rejects observation data and borrowing across IDEs', (_, segment, code) => {
      const first = peakWire.replace(/[\r\n]/g, '')
      const second = first.slice(first.indexOf('IDE+24'), first.indexOf('UNT+'))
        .replace(tx, 'GRIDEX2607E66002').replace(segment, '')
      for (const detail of [second, second.replace("SEQ++1'", "SEQ++1'" + segment)]) {
        const raw_payload = recountEdifactUnt(first.replace('UNT+', detail + 'UNT+'))
        const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
          application_reference: '23-' + profile + '-E66-T', raw_payload }
        const result = preflightEdielMessageRow(message, 'send')
        expect(result.issues.filter(i => i.code === code)).toMatchObject([{ segment: 'IDE+24+GRIDEX2607E66002' }])
        expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
          expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + code }),
        )
        expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === code)).toBe(false)
        for (const other of [raw_payload.replace('E5SE5A', 'OTHER'), raw_payload.replace('BGM+E66', 'BGM+E30')]) {
          expect(send(other).issues.some(i => i.code === code)).toBe(false)
        }
      }
      expect(io.from).not.toHaveBeenCalled()
    },
  )
  it('E66 VU04 F264 keeps distinct active, reactive and peak IDEs', () => {
    const active = outbound.replace(/[\r\n]/g, '')
    const reactive = active.slice(active.indexOf('IDE+24'), active.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace('8716867000030', '8716867000047').replace('++KWH', '++K3')
    const peak = peakWire.slice(peakWire.indexOf('IDE+24'), peakWire.indexOf('UNT+')).replace(tx, 'GRIDEX2607E66003')
    const joined = recountEdifactUnt(active.replace('UNT+', reactive + peak + 'UNT+'))
    for (const wire of [joined, custom(joined)]) expect(send(wire).ok).toBe(true)
    const wrong = joined.replace('++KWT', '++KWH')
    expect(send(wrong).issues.filter(i => i.code === measureIssue)).toMatchObject([{ segment: 'IDE+24+GRIDEX2607E66003' }])
  })
  it.each([
    ['264', "MEA+AAZ++KWH'", measureIssue],
    ['506', "LIN+++8716867000030:::9'", productIssue],
  ])('E66 VU04 F%s requires own SG5 for energy and readings too', (_, segment, code) => {
    for (const wire of [outbound, readingWire]) {
      for (const replacement of ['', segment + segment]) {
        const changed = recountEdifactUnt(wire.replace(segment, replacement))
        for (const text of [changed, custom(changed)]) {
          expect(send(text).issues.filter(i => i.code === code)).toMatchObject([{ severity: 'error' }])
        }
      }
    }
  })
  it('E66 VU04 F264 cannot assign kW to energy sharing the peak IDE', () => {
    const mixed = recountEdifactUnt(peakWire.replace('UNT+', "SEQ++2'QTY+136:500'UNT+"))
    for (const text of [mixed, custom(mixed)]) {
      expect(send(text).issues.filter(i => i.code === measureIssue)).toMatchObject([{ severity: 'error' }])
    }
  })
  it('E66 VU04 F506 preserves correct peak headers without inferring an agreement', () => {
    for (const wire of [peakWire, recountEdifactUnt(peakWire.replace(readingTime, ''))]) {
      for (const text of [wire, custom(wire)]) expect(send(text).ok).toBe(true)
    }
  })

  // U pp.38,60,97. F520 is a child of this QTY+42 only. The source
  // does not resolve 46 on a missing peak or temporary energy status on power.
  const peakReview = 'UTILTS_OUTBOUND_E66_PEAK_QUALITY_REVIEW'
  const peakWith = (value: string, status: string) => recountEdifactUnt(
    peakWire.replace('42:12', '42:' + value).replace(readingTime, readingTime + status),
  )
  it.each([
    "STS+8+46'", "STS+8+113'", "STS+8+125'", "STS+8+56'STS+8+56'", "STS+8+56:OTHER'", "STS+7++21::260'",
  ])('E66 peak F520 rejects %s on numeric zero', status => {
    const wire = peakWith('0', status)
    for (const text of [wire, custom(wire)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === qualityIssue)).toMatchObject([
        { severity: 'error', segment: text === wire ? 'QTY+42:0' : 'QTY;42*0' },
      ])
      expect(result.blocking).toBe(true)
    }
  })
  it.each([
    ['12', "STS+8+21'"], ['NULL', ''], ['NULL', "STS+8+46'"], ['NULL', "STS+8+56'"],
  ])('E66 peak F520 holds %s with %s for local review', (value, status) => {
    const wire = peakWith(value, status)
    for (const text of [wire, custom(wire)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === peakReview)).toMatchObject([{ severity: 'error' }])
      expect(result.issues.map(i => i.code)).not.toContain(qualityIssue)
      expect(result.blocking).toBe(true)
    }
  })
  it.each(['', "STS+8+56'"])('E66 peak F520 allows an own status %s with or without a time', status => {
    const timed = peakWith('0', status)
    for (const wire of [timed, recountEdifactUnt(timed.replace(readingTime, ''))]) {
      for (const text of [wire, custom(wire)]) expect(send(text).ok).toBe(true)
    }
  })
  it('E66 peak F520 rejects misplaced status and never borrows from adjacent peaks', () => {
    const valid = peakWith('12', "STS+8+56'")
    const misplaced = valid.replace(readingTime + "STS+8+56'", "STS+8+56'" + readingTime)
    const details = misplaced.slice(misplaced.indexOf('QTY+42'), misplaced.indexOf('UNT+')).replace('42:12', '42:33')
    const pair = recountEdifactUnt(valid.replace('UNT+', details + 'UNT+'))
    expect(send(pair).issues.filter(i => i.code === qualityIssue)).toMatchObject([{ segment: 'QTY+42:33' }])
  })
  it('E66 peak F520 isolates IDEs and propagates only the outbound hold', () => {
    const peak = peakWith('12', "STS+8+46'")
    const second = peak.slice(peak.indexOf('IDE+24'), peak.indexOf('UNT+')).replace(tx, 'GRIDEX2607E66002')
    const first = energyWire("SEQ++1'QTY+136:NULL'STS+8+46")
    const raw_payload = recountEdifactUnt(first.replace('UNT+', second + 'UNT+')).replace(/[\r\n]/g, '')
    const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
      application_reference: '23-' + profile + '-E66-T', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === qualityIssue)).toMatchObject([{ segment: 'QTY+42:12' }])
    expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
      expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + qualityIssue }),
    )
    expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === qualityIssue)).toBe(false)
    expect(io.from).not.toHaveBeenCalled()
  })

  const origin = "CCI+++E22::260'\nCAV+E27::260'"
  const noReading = readingWire.replace('220:10000', '220:NULL')
  it.each([
    ['309', 'NULL marked as estimated', noReading.replace('E27', 'E28')],
    ['309', 'NULL read by customer', noReading.replace('E27', 'E26')],
    ['309', 'missing origin', readingWire.replace(origin, '')],
    ['309', 'peak instead of origin', readingWire.replace('E22', 'E07').replace('E27', 'E12')],
    ['309', 'duplicate origin', readingWire.replace(origin, origin + origin)],
    ['530a', 'missing reading time', readingWire.replace(readingTime, '')],
    ['530a', 'duplicate time', readingWire.replace(readingTime, readingTime + readingTime)],
    ['530a', 'wrong format', readingWire.replace(readingTime, "DTM+597:20260701:102'")],
    ['530a', 'invalid date', readingWire.replace(readingTime, "DTM+597:202602300000:203'")],
    ['259', 'missing peak indicator', peakWire.replace("CCI+++E07::260'CAV+E12::260'", '')],
    ['259', 'wrong peak indicator', peakWire.replace('CAV+E12', 'CAV+E27')],
    ['530b', 'invalid peak date', peakWire.replace(readingTime, "DTM+597:202602300000:203'")],
    ['530b', 'duplicate peak date', peakWire.replace(readingTime, readingTime + readingTime)],
  ])('E66 detail F%s holds %s', (_field, _case, raw) => {
    const wire = recountEdifactUnt(raw)
    for (const text of [wire, custom(wire)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === sourceIssue)).toMatchObject([{ severity: 'error' }])
      expect(result.ok).toBe(false)
    }
  })

  it.each([
    ['309', 'missing reading marked E27', noReading],
    ['309', 'calculated E28', readingWire.replace('E27', 'E28')],
    ['309', 'customer E26', readingWire.replace('E27', 'E26')],
    ['530a', 'own time per reading', readingWire],
    ['259', 'explicit peak indicator', peakWire],
    ['530b', 'no instant for whole period', peakWire.replace(readingTime, '')],
  ])('E66 detail F%s permits %s', (_field, _case, raw) => {
    const wire = recountEdifactUnt(raw)
    for (const text of [wire, custom(wire)]) expect(send(text).issues.map(i => i.code)).not.toContain(sourceIssue)
  })

  it.each([
    ['530a', 'DTM+597:202607010000:203'],
    ['309', "CCI+++E22::260'CAV+E27::260"],
    ['259', "CCI+++E07::260'CAV+E12::260"],
    ['309', 'CAV+E26::260'],
    ['259', 'CAV+E12::260'],
  ])('E66 detail F%s holds a misplaced energy child %s', (_field, child) => {
    const wire = energyWire("SEQ++1'QTY+136:500'" + child)
    for (const text of [wire, custom(wire)]) {
      const result = send(text)
      expect(result.issues.filter(i => i.code === sourceIssue)).toMatchObject([{ severity: 'error' }])
      expect(result.blocking).toBe(true)
      const parsed = preflightEdielPayload({ rawPayload: text, messageStandard: 'edifact', mode: 'parse' })
      expect(parsed.issues.map(i => i.code)).not.toContain(sourceIssue)
    }
  })

  it('E66 detail F530a leaves SG5 time and the next reading separate from energy', () => {
    const wire = energyWire("SEQ++1'RFF+AES:101'RFF+MG:M1'QTY+136:500'QTY+220:10000'" + readingTime + origin.slice(0, -1))
    for (const text of [wire, custom(wire)]) expect(send(text).issues.map(i => i.code)).not.toContain(sourceIssue)
    const misplaced = recountEdifactUnt(wire.replace("QTY+220:10000'", readingTime + "QTY+220:10000'"))
    expect(send(misplaced).issues.filter(i => i.code === sourceIssue)).toMatchObject([{ segment: 'QTY+136:500' }])
  })

  it('E66 detail F530a holds the second reading in one SEQ without borrowing a time', () => {
    const raw_payload = recountEdifactUnt(readingWire.replace("SEQ++2'\nRFF+AES:101'", '')
      .replace("DTM+597:202608010000:203'\nCCI+++E22", 'CCI+++E22'))
    const message = { ...observationHandoffMessage('2026-10-21', 'tenant-a', 'production'),
      direction: 'outbound' as const, application_reference: '23-' + profile + '-E66-S', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === sourceIssue)).toMatchObject([{ segment: 'QTY+220:11000' }])
    expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
      expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + sourceIssue }),
    )
    expect(preflightEdielMessageRow(message, 'parse').issues.map(i => i.code)).not.toContain(sourceIssue)
    for (const other of [raw_payload.replace('E5SE5A', 'OTHER'), raw_payload.replace('BGM+E66', 'BGM+S07')]) {
      expect(send(other).issues.map(i => i.code)).not.toContain(sourceIssue)
    }
    expect(io.from).not.toHaveBeenCalled()
  })

  // U §§3.7.2, SG11/STS. F508 is a resolution, MKS is a phase and
  // neither a receiver profile nor cached JSON qualifies the sender's basis.
  const settlementReview = 'UTILTS_OUTBOUND_E66_SETTLEMENT_REVIEW'
  it.each([
    ['15:806', '202607010015', '0'],
    ['15:806', '202607010015', '500'],
    ['60:806', '202607010100', '500'],
  ])('E66 settlement F520 F508 holds %s energy %s / %s without independent evidence', (res, end, amount) => {
    const wire = energyWire("SEQ++1'QTY+136:" + amount + "'STS+8+21")
      .replace('15:806', res).replace('202607010015:719', end + ':719')
    for (const raw of [wire, custom(wire)]) {
      const raw_payload = raw.replace(/[\r\n]/g, '')
      const message = {
        ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
        application_reference: '23-' + profile + '-E66-T', raw_payload,
        parsed_payload: { settlementMethod: 'Z32', dailySettlement: true },
      }
      const result = preflightEdielMessageRow(message, 'send')
      expect(result.issues.filter(i => i.code === settlementReview)).toMatchObject([{ severity: 'error' }])
      expect(result.issues.map(i => i.code)).not.toContain(qualityIssue)
      expect(result.blocking).toBe(true)
      expect(evaluateEdielProductionSendLock(message, result).issues).toContainEqual(
        expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + settlementReview }),
      )
      expect(preflightEdielMessageRow(message, 'parse').issues.map(i => i.code)).not.toContain(settlementReview)
    }
    expect(io.from).not.toHaveBeenCalled()
  })

  it.each([0, 1])('E66 settlement F520 allows review of a rendered draft without authorizing dispatch, flag %i', testFlag => {
    const draft = (quality: string) => buildEdifactEnvelope({
      senderEdielId: '91100', receiverEdielId: '21660', senderQualifier: 'ZZ', receiverQualifier: 'ZZ',
      applicationReference: '23-' + profile + '-E66-T', acknowledgementRequest: true,
      testFlag, interchangeReference: '260831181101', messageReference: '1',
      createdAt: new Date('2026-10-21T11:00:00Z'), messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
      segments: (outbound.slice(outbound.indexOf('BGM+'), outbound.indexOf('SEQ++1')) +
        "SEQ++1'QTY+136:500'STS+8+" + quality + "'").replace(/[\r\n]/g, '').split("'").filter(Boolean),
    })
    expect(draft('56').payloadPreflight.blocking).toBe(false)
    expect(() => draft('46')).toThrow(qualityIssue)
    const result = draft('21')
    expect(result.payloadPreflight.blocking).toBe(false)
    expect(result.payloadPreflight.issues.filter(i => i.code === settlementReview)).toMatchObject([{ severity: 'warning' }])
    const check = send(result.raw)
    expect(check.blocking).toBe(true)
    expect(check.issues.filter(i => i.code === settlementReview)).toMatchObject([{ severity: 'error' }])
  })

  it('E66 settlement F520 separates each quantity and sequence in the same IDE', () => {
    const wire = energyWire("SEQ++1'QTY+136:2'STS+8+56'QTY+136:3'STS+8+21'SEQ++2'QTY+136:4'STS+8+21")
      .replace('202607010015:719', '202607010045:719')
    expect(send(wire).issues.filter(i => i.code === settlementReview)).toMatchObject([
      { segment: 'QTY+136:3' }, { segment: 'QTY+136:4' },
    ])
  })

  it('E66 settlement F520 F508 distinguishes missing evidence from invalid quality across IDEs', () => {
    const first = energyWire("SEQ++1'QTY+136:7'STS+8+21")
    const second = readingWire.slice(readingWire.indexOf('IDE+24'), readingWire.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace("QTY+136:500'", "QTY+136:500'STS+8+21'")
    const issues = send(recountEdifactUnt(first.replace('UNT+', second + 'UNT+'))).issues
    expect(issues.filter(i => i.code === qualityIssue)).toMatchObject([{ segment: 'QTY+136:500' }])
    expect(issues.filter(i => i.code === settlementReview)).toMatchObject([{ segment: 'QTY+136:7' }])
  })

  it('E66 settlement F520 leaves unrelated messages, peaks and unambiguous values alone', () => {
    const wire = energyWire("SEQ++1'QTY+136:500'STS+8+21")
    for (const example of [wire.replace('E5SE5A', 'OTHER'), wire.replace('BGM+E66', 'BGM+S07'),
      peakWith('12', "STS+8+21'"), wire.replace('8+21', '8+56'), outbound,
      energyWire("SEQ++1'QTY+136:NULL'STS+8+46"), energyWire("SEQ++1'QTY+136:NULL'STS+8+21"),
      energyWire("SEQ++1'QTY+136:500'STS+8+21'STS+8+21")]) {
      expect(send(example).issues.map(i => i.code)).not.toContain(settlementReview)
    }
  })

  it('F516 F520 send rejects temporary monthly energy and cannot borrow resolution from another IDE', () => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!).replace(/[\r\n]/g, '')
    const second = monthly.slice(monthly.indexOf('IDE+24'), monthly.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace("QTY+136:500'", "QTY+136:500'STS+8+21'")
    const first = energyWire("SEQ++1'QTY+136:9'STS+8+21").replace(/[\r\n]/g, '')
    const wire = recountEdifactUnt(first.replace('UNT+', second + 'UNT+'))
    const incompatible = send(wire).issues.filter(i => i.code === qualityIssue)
    expect(incompatible).toMatchObject([{ segment: 'QTY+136:500' }])
  })

  it('F517 send forbids an E66 reading status without affecting other UNH identifiers or E30', () => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    const misplaced = recountEdifactUnt(monthly.replace("CCI+++E22::260'", "STS+8+56'CCI+++E22::260'"))
    expect(send(misplaced).issues.filter(i => i.code === qualityIssue)).toMatchObject([{ segment: 'QTY+220:10000' }])
    for (const other of [monthly, misplaced.replace('E5SE5A', 'E5SE4A'), misplaced.replace('BGM+E66', 'BGM+E30')]) {
      expect(send(other).issues.some(i => i.code === qualityIssue)).toBe(false)
    }
  })

  it('F516 F520 send keeps valid statuses with their own energy within a repeated SG11', () => {
    const wire = energyWire("SEQ++1'QTY+136:NULL'STS+8+46'QTY+136:0'STS+8+56").replace(
      '202607010015:719', '202607010030:719',
    )
    for (const payload of [wire, custom(wire)]) expect(send(payload).ok).toBe(true)
  })

  it.each(['0', "0'STS+8+56", "NULL'STS+8+46"])('F516 F520 send preserves energy %s', (value) => {
    const wire = energyWire("SEQ++1'QTY+136:" + value)
    for (const payload of [wire, custom(wire)]) expect(send(payload).ok).toBe(true)
  })

  it.each([
    'NULL',
    "NULL'STS+8+56",
    "0'STS+8+46",
    "7'STS+8+113",
    "7'STS+8+125",
    "0'STS+8+56'STS+8+56",
    "0'STS+8+56:EXTRA",
    "0'STS+7++21::260",
    "NULL'QTY+136:0'STS+8+46",
    "NULL'SEQ++2'QTY+136:NULL'STS+8+46",
  ])('F516 F520 send blocks incompatible energy %s', (value) => {
    const wire = energyWire("SEQ++1'QTY+136:" + value)
    for (const payload of [wire, custom(wire)]) {
      const result = send(payload)
      expect(result.issues).toContainEqual(expect.objectContaining({ severity: 'error', code: qualityIssue }))
      expect(result.blocking).toBe(true)
    }
  })

  it('F516 F520 send isolates two IDEs and propagates the hold to the production guard', () => {
    const valid = energyWire("SEQ++1'QTY+136:NULL'STS+8+46").replace(/[\r\n]/g, '')
    const second = valid.slice(valid.indexOf('IDE+24'), valid.indexOf('UNT+'))
      .replace(tx, 'GRIDEX2607E66002').replace("QTY+136:NULL'STS+8+46'", "QTY+136:8'STS+8+46'")
    const raw_payload = recountEdifactUnt(valid.replace('UNT+', second + 'UNT+'))
    const message = { ...energyHandoffMessage('2026-10-21', 'tenant-a', 'production', 'outbound'),
      application_reference: '23-' + profile + '-E66-T', raw_payload }
    const result = preflightEdielMessageRow(message, 'send')
    expect(result.issues.filter(i => i.code === qualityIssue)).toMatchObject([{ segment: 'QTY+136:8' }])
    const lock = evaluateEdielProductionSendLock(message, result)
    expect(lock.issues).toContainEqual(expect.objectContaining({ severity: 'blocked', code: 'payload_preflight_' + qualityIssue }))
    expect(preflightEdielMessageRow(message, 'parse').issues.some(i => i.code === qualityIssue)).toBe(false)
    expect(io.from).not.toHaveBeenCalled()
  })

  it.each([
    ['209', "::9'", "::9:EXTRA'"],
    ['260a', 'TES:SVK:260', 'TES:SVK:260+EXTRA'],
    ['264', '++KWH', '++KWH:EXTRA'],
    ['264', '++KWH', '+AAA+KWH'],
    ['264', '++KWH', '++KWH+XYZ'],
  ])('F%s ignores unused incoming UN data but holds outgoing %s to %s', async (_field, before, after) => {
    const incoming = raw.replace(before, after)
    expect(incoming).not.toBe(raw)
    for (const text of [incoming, custom(incoming)]) {
      expect(preview(text)).toMatchObject({ ok: true, values: [expect.objectContaining({})] })
      expect((await batch(text)).observations).toMatchObject([
        { meteringPointExternalId: point, gridAreaId: 'TES', quantity: 500, unit: 'KWH' },
      ])
    }
    const outgoing = outbound.replace(before, after)
    expect(send(outbound).ok).toBe(true)
    for (const text of [outgoing, custom(outgoing)]) {
      const result = send(text)
      expect(result.ok).toBe(false)
      expect(result.issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_OUTBOUND_UNUSED_HEADER_DATA', severity: 'error' }))
    }
  })

  it('F224 F527 checks the outgoing SG8 qualifier and count within each SEQ', () => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    expect(send(monthly).ok).toBe(true)
    for (const payload of [
      monthly.replace('RFF+MG:', 'RFF+ZZZ:'),
      monthly.replace('RFF+MG:', 'RFF+AES:'),
      monthly.replace('RFF+AES:101', 'RFF+SE:123456789012345675'),
      recountEdifactUnt(monthly.replace("RFF+AES:101'", "RFF+AES:101'RFF+SE:123456789012345675'")),
      recountEdifactUnt(monthly.replace("RFF+AES:101'", "RFF+AES:101'RFF+ZZZ:X'")),
    ]) {
      const result = send(payload)
      expect(result.ok).toBe(false)
      expect(result.issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_OUTBOUND_OBSERVATION_REFERENCE_INVALID' }))
    }
  })

  it.each(['201:X', '201:1', '201:EXTRA'])('F224 F527 ignores qualified unused C506 components only on receipt (%s)', (value) => {
    const wire = body("SEQ++1'RFF+AES:" + value + "'QTY+136:7")
    for (const text of [wire, custom(wire)]) {
      expect(parseE66Observations(text)).toMatchObject([{ registerCode: '201', quantity: 7 }])
      expect(preview(text).ok).toBe(true)
      expect(send(text).ok).toBe(false)
    }
  })

  it.each(['201+EXTRA', '201:' + 'X'.repeat(34)])('F224 F527 rejects unqualified C506 extensions (%s)', (value) => {
    const wire = body("SEQ++1'RFF+AES:" + value + "'QTY+136:7")
    for (const text of [wire, custom(wire)]) {
      expect(() => parseE66Observations(text)).toThrow()
      expect(preview(text).values).toEqual([])
    }
  })

  // U pp.58,91,129. A later energy value must not hide an unresolved
  // meter on a reading. The same register can have several readings.
  const meter = "RFF+MG:M-GRIDEX-2607-01'"
  const secondRegister = "SEQ++2'\nRFF+AES:101'"
  const meterIssue = 'UTILTS_OUTBOUND_READING_METER_UNRESOLVED'
  it.each([
    ['bad check digit', meter, "RFF+SE:7300011000018'"],
    ['overlong GIAI', meter, "RFF+SE:" + '1'.repeat(31) + "'"],
    ['unresolved GIAI', meter, "RFF+SE:ABC123'"],
    ['missing meter', meter, ''],
    ['missing register', "RFF+AES:101'", ''],
    ['repeated meter', secondRegister, secondRegister + meter],
    ['new register without meter', secondRegister, "SEQ++2'RFF+AES:102'"],
    ['NULL without meter', meter + "\nQTY+220:10000'", "QTY+220:NULL'"],
  ])('E66 reading identity stops projection and writes for %s', async (_, before, after) => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    expect(monthly).toContain(before)
    const wire = recountEdifactUnt(monthly.replace(before, after))
    for (const text of [wire, custom(wire)]) {
      expect(preview(text)).toMatchObject({ ok: false, values: [] })
      expect(() => parseE66Observations(text)).toThrow('utilts_reading_meter_unresolved')
      await expect(batch(text, true)).rejects.toThrow('utilts_reading_meter_unresolved')
      expect(send(text).issues).toContainEqual(expect.objectContaining({ code: meterIssue, severity: 'error' }))
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it.each([
    ['local meter', meter, meter],
    ['valid GIAI', meter, "RFF+SE:7300011000017'"],
    ['second register', secondRegister, "SEQ++2'RFF+AES:102'RFF+MG:OTHER'"],
    ['two readings in one observation', secondRegister, ''],
  ])('E66 reading identity permits %s', (_, before, after) => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    expect(monthly).toContain(before)
    const wire = recountEdifactUnt(monthly.replace(before, after))
    for (const text of [wire, custom(wire)]) {
      expect(parseE66Observations(text)).toMatchObject([{ quantity: 500 }])
      expect(preview(text).ok).toBe(true)
      expect(send(text).issues.map(i => i.code)).not.toContain(meterIssue)
    }
  })

  it.each(['42', '136'])('E66 send holds a meter without a reading on QTY+%s', qualifier => {
    const value = "QTY+" + qualifier + ":12"
    for (const reference of ["RFF+MG:M1'", "RFF+SE:7300011000017'"]) {
      const wire = energyWire("SEQ++1'" + reference + value)
      for (const text of [wire, custom(wire)]) {
        expect(send(text).issues.map(i => i.code)).toContain(meterIssue)
        if (qualifier === '136') expect(parseE66Observations(text)).toMatchObject([{ quantity: 12 }])
      }
    }
    expect(send(energyWire("SEQ++1'" + value)).issues.map(i => i.code)).not.toContain(meterIssue)
  })

  it('E66 reading identity ignores qualified unused GIAI components only on receipt', () => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    const wire = monthly.replace(meter, "RFF+SE:7300011000017:2'")
    for (const text of [wire, custom(wire)]) {
      expect(parseE66Observations(text)).toMatchObject([{ quantity: 500 }])
      expect(send(text).issues.map(i => i.code)).toContain('UTILTS_OUTBOUND_OBSERVATION_REFERENCE_INVALID')
    }
  })

  it.each([
    ['unknown register', 'RFF+AES:101', 'RFF+ZZZ:101'],
    ['unknown meter', 'RFF+MG:', 'RFF+ZZZ:'],
    ['third reference', 'RFF+AES:101', "RFF+AES:101'RFF+ZZZ:X"],
    ['duplicate register', 'RFF+MG:', 'RFF+AES:'],
    ['two meters', 'RFF+AES:101', 'RFF+SE:7300011000017'],
    ['second reading', "SEQ++2'\nRFF+AES:101", "SEQ++2'\nRFF+ZZZ:101"],
    ['energy only', "SEQ++3'", "SEQ++3'RFF+ZZZ:101'"],
  ])('F224 F527 refuses ambiguous SG8 before projecting a later energy value (%s)', async (_, before, after) => {
    const monthly = asRole(observationHandoffMessage('2026-10-21').raw_payload!)
    const payload = recountEdifactUnt(monthly.replace(before, after))
    expect(monthly).toContain(before)
    expect(parseE66Observations(monthly)).toMatchObject([{ quantity: 500 }])
    for (const text of [payload, custom(payload)]) {
      expect(preview(text)).toMatchObject({ ok: false, values: [] })
      expect(() => parseE66Observations(text)).toThrow('utilts_observation_reference_ambiguous')
      await expect(batch(text, true)).rejects.toThrow('utilts_observation_reference_ambiguous')
      expect(send(text).ok).toBe(false)
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
    expect(updateMeterValueBillingReadiness).not.toHaveBeenCalled()
  })

  it('F264 qualifies the physical edition and checks a later IDE independently', () => {
    const extra = raw.replace('++KWH', '++KWH:EXTRA')
    expect(() => parseE66Observations(extra.replace('E5SE5A', 'OTHER'))).toThrow()
    const second = outbound.slice(outbound.indexOf('IDE+'), outbound.indexOf('UNT+')).replace(tx, 'OTHER')
    const pair = recountEdifactUnt(outbound.replace('UNT+', second + 'UNT+'))
    expect(send(pair).issues.map(i => i.code)).not.toContain('UTILTS_OUTBOUND_UNUSED_HEADER_DATA')
    const changed = pair.replace(second, second.replace('++KWH', '++KWH:EXTRA'))
    expect(send(changed).issues.map(i => i.code)).toContain('UTILTS_OUTBOUND_UNUSED_HEADER_DATA')
  })

  it('F209 F260a F264 F516 reject misplaced or malformed evidence before preview or storage', async () => {
    const late = (field: string) => raw.replace(field, '').replace("SEQ++1'", field + "SEQ++1'")
    for (const text of [
      late('LOC+172+' + point + "::9'"),
      late("LOC+239+TES:SVK:260'"),
      late("MEA+AAZ++KWH'"),
      raw.replace('LOC+172+', 'LOC+172:EXTRA+'),
      raw.replace("::9'", "::9:EXTRA:X'"),
      raw.replace('TES:SVK:260', 'TES:SVK:260+XXXXXXXXXXXXXXXXXXXXXXXXXX'),
      raw.replace('++KWH', '++KWH:XXXXXXXXXXXXXXXXXXX'),
      raw.replace('++KWH', '++KWH+EXTRA'),
      raw.replace('++KWH', '++KWH '),
      raw.replace('MEA+AAZ++', 'MEA+AAZ+OTHER+'),
      raw.replace('136:500', '136:500+EXTRA'),
      raw.replace('136:500', '136:500:'),
      raw.replace('136:500', '136:500::EXTRA'),
    ]) {
      expect(preview(text), text).toMatchObject({ ok: false, values: [] })
      await expect(batch(text, true), text).rejects.toThrow(
        /utilts_(location_scope_ambiguous|quantity_scope_unavailable|quantity_unit_unsupported)/,
      )
    }
    expect(io.from).not.toHaveBeenCalled()
  })
  it('F209 does not override runtime rejection of the point check digit in a preview', () => {
    const result = runUtiltsOperationsEngine({
      rawPayload: raw.replace(point, '735999260731000008'),
      companyId: 'tenant-a',
      evaluationAt: '2026-10-21T11:00:00Z',
    })
    expect(result.validation.issues.some((i) => i.aperakFieldCode === '209')).toBe(true)
    expect(result.meteringPreview.ok).toBe(false)
  })
  it('F245 honors the entire declared irregular yearly period for a single volume', async () => {
    for (const [end, utc] of [
      ['202608010000', '2026-07-31T22:00:00.000Z'],
      ['202709010000', '2027-08-31T22:00:00.000Z'],
    ]) {
      const message = raw.replace('15:806', '1:801').replace('202607010015:719', end + ':719')
      for (const text of [message, custom(message)]) {
        const result = await batch(text)
        expect(result.observations).toMatchObject([{ periodEnd: utc, timestamp: utc, measurementResolution: 'P1Y' }])
        expect(result.normalized.values[0].timestamp).toBe(utc)
      }
    }
  })
  it('F245 refuses ambiguous or out-of-period energy before storage', async () => {
    const two = body("SEQ++1'QTY+136:500'SEQ++2'QTY+136:4")
    const long = two.replace('202607010015:719', '202609010000:719')
    for (const text of [
      two,
      long.replace('15:806', '1:801'),
      long.replace('15:806', '1:802'),
      raw.replace('15:806', '1:802').replace('202607010015:719', '202609010000:719'),
      raw.replace('DTM+324:', 'DTM+3240:'),
      raw.replace(':719', ':002'),
      raw.replace('15:806', '1:801').replace(':719', ':999'),
    ]) {
      await expect(batch(text, true)).rejects.toThrow('utilts_energy_period_scope_unavailable')
    }
    expect(io.from).not.toHaveBeenCalled()
  })
  it('F508 preserves daily resolution through normalization and preview', async () => {
    const text = raw.replace('15:806', '1:804').replace('202607010015:719', '202607020000:719')
    const result = await batch(text)
    expect(result.normalized).toMatchObject({ resolution: 'P1D', issues: [] })
    expect(preview(text)).toMatchObject({ resolution: 'P1D', values: [{ timestamp: '2026-07-01T22:00:00.000Z' }] })
  })
  it.each([
    ['202603290000202603300000', '2026-03-28T23:00:00.000Z', '2026-03-29T23:00:00.000Z'],
    ['202610250000202610260000', '2026-10-24T23:00:00.000Z', '2026-10-25T23:00:00.000Z'],
  ])('F245 F206 counts fixed-offset quarters across %s independent of server DST', async (period, start, end) => {
    const forCount = (n: number) => body(Array.from({ length: n }, (_, i) =>
      "SEQ++" + (i + 1) + "'QTY+136:1").join("'"))
      .replace('202607010000202607010015', period)
      .replace('?+0200:406', '?+0100:406')
    const full = await batch(forCount(96))
    expect(full.gaps).toEqual([])
    expect(full.observations.at(-1)?.periodEnd).toBe(end)
    const partial = await batch(forCount(92))
    expect(partial.gaps).toEqual([{ periodStart: start, periodEnd: end, expectedCount: 96, actualCount: 92 }])
    expect(partial.normalized.dedupeKey).toContain(start + '|' + end)
  })

  it('F245 F206 uses the same absolute delivery boundaries in preview and ingestion', async () => {
    const shifted = raw.replace('?+0200:406', '?+0100:406')
    const equivalent = shifted.replace('202607010000202607010015', '202606302300202606302315')
    const first = await batch(raw)
    expect(first.normalized.dedupeKey).not.toBe((await batch(shifted)).normalized.dedupeKey)
    expect(preview(raw).dedupeKey).not.toBe(preview(shifted).dedupeKey)
    expect(first.normalized.dedupeKey).toBe((await batch(equivalent)).normalized.dedupeKey)
    expect(preview(raw).dedupeKey).toBe(preview(equivalent).dedupeKey)
  })

  it('F245 uses the IDE period for gaps and deduplication even with an unrelated earlier DTM', async () => {
    const wrong = recountEdifactUnt(raw.replace('IDE+24+', "DTM+324:202607010000202607020000:719'IDE+24+"))
    const clean = await batch(raw)
    const result = await batch(wrong)
    expect(result.gaps).toEqual([])
    expect(result.normalized.dedupeKey).toBe(clean.normalized.dedupeKey)
    expect(preview(wrong).dedupeKey).toBe(preview(raw).dedupeKey)
  })
  it('F206 requires one physical header offset for energy times', async () => {
    const zone = "DTM+735:?+0200:406'"
    for (const text of [
      raw.replace(zone, ''),
      raw.replace(zone, zone + "DTM+735:?+0100:406'"),
      raw.replace(zone, '').replace("SEQ++1'", zone + "SEQ++1'"),
      raw.replace(':406', ':406:extra'),
      raw.replace(':406', ':406+extra'),
    ]) {
      await expect(batch(recountEdifactUnt(text), true)).rejects.toThrow('utilts_energy_timezone_scope_unavailable')
    }
    expect(io.from).not.toHaveBeenCalled()
  })
  it('F516 preview uses physical energy, own quality, timestamps and order only', async () => {
    for (const text of [asRole(observationHandoffMessage().raw_payload!), quantities, custom(quantities)]) {
      const normalized = (await batch(text)).normalized
      const diagnostic = preview(text)
      expect(diagnostic.values).toEqual(normalized.values)
      expect(diagnostic.resolution).toBe(normalized.resolution)
    }
    const preliminary = preview(body("SEQ++1'QTY+136:7'STS+8+21"))
    expect(preliminary.values[0].quality).toBe('unknown')
    expect(io.from).not.toHaveBeenCalled()
  })
  it('F516 preview never merges siblings or labels an unresolved measurement as usable', () => {
    for (const text of [sibling(), raw.replace('15:806', '15:000'), body("SEQ++1'QTY+42:7")]) {
      const result = preview(text)
      expect(result.ok).toBe(false)
      expect(result.values).toEqual([])
      expect(result.dedupeKey).not.toContain(point)
    }
    expect(io.from).not.toHaveBeenCalled()
  })
  const dtm = "DTM+354:15:806'"
  const hour = (text: string) => text.replace(dtm, "DTM+354:60:806'").replace('202607010015:719', '202607010100:719')
  it('D33 F508 distinguishes physical resolutions for each application reference', () => {
    for (const [payload, subtype, resolution] of [
      [raw, 'E66-KVART', 'PT15M'],
      [custom(raw), 'E66-KVART', 'PT15M'],
      [hour(raw), 'UNKNOWN', 'PT60M'],
      [custom(hour(raw)), 'UNKNOWN', 'PT60M'],
      [raw.replace('15:806', '1:804').replace('202607010015:719', '202607020000:719'), 'UNKNOWN', 'P1D'],
      [raw.replace('15:806', '1:801'), 'UNKNOWN', 'P1Y'],
      [raw.replace('15:806', '1:802'), 'UNKNOWN', 'P1M'],
      [raw.replace('E66-T', 'E66-S'), 'UNKNOWN', 'PT15M'],
      [raw.replace('E66-T', 'E66-T:EXTRA'), 'UNKNOWN', 'PT15M'],
      [raw.replace('E66-T', 'E66-TX'), 'UNKNOWN', 'PT15M'],
      [raw.replace('E66-T', 'E66-S').replace('15:806', '1:802'), 'E66-SCH', 'P1M'],
    ]) {
      expect(parseUtilts(payload).utiltsSubtype, payload).toBe(subtype)
      expect(parseE66Observations(payload)).toMatchObject([
        { utiltsSubtype: subtype, measurementResolution: resolution },
      ])
    }
  })
  it('D33 F508 retains the physical resolution of each IDE without assigning it to the message', () => {
    for (const firstHour of [false, true]) {
      const both = sibling()
      const split = both.indexOf('IDE+24+TWO')
      const a = both.slice(0, split),
        b = both.slice(split)
      const message = firstHour ? hour(a) + b : a + hour(b)
      expect(parseUtilts(message).utiltsSubtype).toBe('UNKNOWN')
      const quarter = ['PT15M', 'E66-KVART'],
        hourly = ['PT60M', 'UNKNOWN']
      expect(parseE66Observations(message).map((r) => [r.measurementResolution, r.utiltsSubtype])).toEqual(
        firstHour ? [hourly, quarter] : [quarter, hourly],
      )
    }
  })
  it('D33 F508 rejects missing, misplaced, ambiguous or unsupported intervals before energy normalization', async () => {
    for (const bad of [
      '',
      dtm + dtm,
      "DTM+354:15:806:XX'",
      "DTM+354:15:806+X'",
      "DTM+354:15:806 '",
      "DTM+354:1:805'",
      "DTM+354:15:000'",
      "DTM+354:15'",
      "DTM+3540:15:806'",
      "DTM+354:30:806'",
      'late',
    ]) {
      const wire = bad === 'late' ? raw.replace(dtm, '').replace("SEQ++1'", "SEQ++1'" + dtm) : raw.replace(dtm, bad)
      const text = recountEdifactUnt(wire)
      expect(parseUtilts(text).utiltsSubtype, bad).toBe('UNKNOWN')
      expect(() => parseE66Observations(text), bad).toThrow('utilts_energy_resolution_scope_unavailable')
      await expect(batch(text, true)).rejects.toThrow('utilts_energy_resolution_scope_unavailable')
    }
    expect(() => parseE66Observations(body("SEQ++1'QTY+136:NULL'STS+8+46").replace(dtm, ''))).toThrow(
      'utilts_energy_resolution_scope_unavailable',
    )
    expect(parseE66Observations(body("SEQ++1'QTY+42:4").replace(dtm, ''))).toEqual([])
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  })
  it('D33 F508 never takes a resolution from a later group before SEQ', () => {
    for (const tag of ['STS+7', 'MEA+AAZ', 'CAV+E17']) {
      const field = raw.split('\n').find((s) => s.startsWith(tag))!
      const misplaced = raw.replace(dtm, '').replace(field, field + dtm)
      expect(parseUtilts(misplaced).utiltsSubtype, tag).toBe('UNKNOWN')
      expect(() => parseE66Observations(misplaced)).toThrow('utilts_energy_resolution_scope_unavailable')
    }
  })
  it('D33 F245 requires exact SG5 period evidence for monthly boundaries', async () => {
    const monthly = raw
      .replace('E66-T', 'E66-S')
      .replace('15:806', '1:802')
      .replace('202607010000202607010015:719', '202607150000202608010000:719')
    const period = "DTM+324:202607150000202608010000:719'"
    for (const bad of [
      monthly.replace('DTM+324:', 'DTM+3240:'),
      monthly.replace(':719', ':999'),
      monthly.replace(':719', ':719:extra'),
      monthly.replace('202607150000', '202606310000'),
      monthly.replace('202608010000', '202607010000'),
      monthly.replace('202608010000', '202607150000'),
      monthly.replace(period, period + period),
      monthly.replace(period, '').replace('SEQ++1', period + 'SEQ++1'),
      monthly.replace("QTY+136:500'", "QTY+136:500'SEQ++2'QTY+136:20'"),
    ]) {
      await expect(batch(recountEdifactUnt(bad), true)).rejects.toThrow('utilts_energy_period_scope_unavailable')
    }
    expect(io.from).not.toHaveBeenCalled()
    expect(normalizeAndStoreMeteringValue).not.toHaveBeenCalled()
  })
  it('D33 F508 ends a partial monthly volume at its own F245 boundary before applying the offset', async () => {
    const wire = raw
      .replace('E66-T', 'E66-S')
      .replace('15:806', '1:802')
      .replace('202607010000202607010015:719', '202607150000202608010000:719')
    const result = await batch(wire)
    expect(result.observations).toMatchObject([
      {
        periodStart: '2026-07-14T22:00:00.000Z',
        periodEnd: '2026-07-31T22:00:00.000Z',
        timestamp: '2026-07-31T22:00:00.000Z',
      },
    ])
  })
})
it('D33 F508 classifies E31 DDX by actual interval without determining process eligibility', () => {
  const quarter = energyHandoffMessage()
    .raw_payload!.replace('23-DDQ-E66-T', '23-DDX-E31-T')
    .replace('BGM+E66', 'BGM+E31')
    .replace('NAD+DDQ', 'NAD+DDX')
  expect(parseUtilts(quarter).utiltsSubtype).toBe('E31-KVART')
  expect(parseUtilts(quarter.replace('15:806', '60:806')).utiltsSubtype).toBe('UNKNOWN')
  expect(parseUtilts(quarter.replace('E31-T', 'E31-S').replace('15:806', '1:802')).utiltsSubtype).toBe('E31-SCH')
  expect(parseUtilts(quarter.replace("DTM+354:15:806'", '')).utiltsSubtype).toBe('UNKNOWN')
})
