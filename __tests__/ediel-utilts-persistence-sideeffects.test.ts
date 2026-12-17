import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { maybeIngestMeteringValue, maybeCreateBillingUnderlay } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import { bindingRpcRows, boundFixtureContract, boundLegacySinkFixture } from './helpers/utiltsBoundFixture'
import { validateUtiltsPersistenceResults, type UtiltsBoundPersistenceInput, type UtiltsTransactionPersistenceResult } from '@/lib/ediel/utilts/transactionPersistence'

const io = vi.hoisted(() => ({ meter: vi.fn(), bill: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: io.bill }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: io.meter }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: vi.fn() }))
vi.mock('@/lib/ediel/matching', () => ({
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point-a'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer-a', siteId: 'site-a', gridOwnerId: 'owner-a' }),
}))
const message = { direction: 'inbound', message_family: 'UTILTS', raw_payload: "synthetic-original", id: 'message-a', company_id: 'tenant-a', environment: 'test', message_code: 'E66', created_at: '2026-09-01T00:00:00Z' } as EdielMessageRow
const decision = (transactionId: string, disposition = 'accepted') => ({ transactionId, disposition, responseType: disposition === 'accepted' ? 'positive_aperak' : disposition === 'internal_review' ? 'none' : 'utilts_err', issueCodes: [] })
const persisted = (transactionId: string, disposition = 'accepted', persistenceStatus = 'persisted') => ({ ...decision(transactionId, disposition), persistenceStatus })
const transaction = (transactionId: string | null, value: number) => ({ transactionId, meterPointId: 'external-a', quantities: [{ value }], deliveryPeriodStart: '2026-08-01T00:00:00Z', deliveryPeriodEnd: '2026-09-01T00:00:00Z' })
function payload(): Record<string, unknown> {
  return { engine: 'utilts_runtime', quantity: 999, transactions: [transaction('T1', 123)], utiltsTransactionDispositions: [decision('T1')], utiltsTransactionPersistenceResults: [persisted('T1')] }
}
async function consume(normalizedPayload: Record<string, unknown>, boundOutcomes: UtiltsTransactionPersistenceResult[] = boundLegacySinkFixture(normalizedPayload)) {
  const common = { actorUserId: 'actor', customerId: 'customer-a', siteId: 'site-a', meteringPointId: 'point-a', gridOwnerId: 'owner-a', message, normalizedPayload, boundOutcomes }
  const meters = await maybeIngestMeteringValue({ ...common, dataRequestId: 'request-a' })
  const bill = await maybeCreateBillingUnderlay({ ...common, dataRequest: { id: 'request-a', request_scope: 'billing_underlay', response_payload: {} } as GridOwnerDataRequestRow })
  return { meters, bill }
}
beforeEach(() => {
  vi.clearAllMocks()
  io.meter.mockImplementation(async () => ({ status: 'stored', meteringValue: { id: 'meter-value' } }))
  io.bill.mockResolvedValue({ id: 'underlay' })
})
describe('real UTILTS quantity sinks require durable transaction acceptance', () => {
  it('does not let successful status alone authorize mutable retry quantities', async () => {
    const p = payload()
    p.transactions = [transaction('T1', 999)]
    await consume(p, [])
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
  })
  it('both sinks consume frozen returned content despite mutated normalized payload and result objects', async () => {
    const p = payload(), bound = boundLegacySinkFixture(p)
    p.transactions = [transaction('T1', 999)]; p.periodEnd = '2030-01-01T00:00:00Z'
    bound[0].consumptionContract!.observations[0].quantity = 888
    await consume(p, bound)
    expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ quantityKwh: 123, periodEnd: '2026-09-01T00:00:00.000Z' }))
    expect(io.bill).toHaveBeenCalledWith(expect.objectContaining({ totalKwh: '123', underlayMonth: 9, underlayYear: 2026 }))
  })
  it('preserves accepted persisted quantities and tenant attribution', async () => {
    await consume(payload())
    expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'tenant-a', customerId: 'customer-a', meteringPointId: 'point-a', quantityKwh: 123, sourceTransactionReference: 'T1' }))
    expect(io.bill).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'customer-a', meteringPointId: 'point-a', totalKwh: '123' }))
  })
  for (const state of ['failed', 'held', 'rejected', 'missing decisions', 'missing persistence', 'empty decisions', 'empty persistence', 'duplicate decisions', 'duplicate persistence', 'duplicate transactions', 'contradictory persistence']) {
    it(`excludes ${state} from both sinks without restoring aggregate quantity`, async () => {
      const p = payload()
      if (state === 'failed') p.utiltsTransactionPersistenceResults = [persisted('T1', 'processability_rejected', 'failed')]
      if (state === 'held') { p.utiltsTransactionDispositions = [decision('T1', 'internal_review')]; p.utiltsTransactionPersistenceResults = [persisted('T1', 'internal_review', 'not_applicable')] }
      if (state === 'rejected') p.utiltsTransactionDispositions = [decision('T1', 'processability_rejected')]
      if (state === 'missing decisions') delete p.utiltsTransactionDispositions
      if (state === 'missing persistence') delete p.utiltsTransactionPersistenceResults
      if (state === 'empty decisions') p.utiltsTransactionDispositions = []
      if (state === 'empty persistence') p.utiltsTransactionPersistenceResults = []
      if (state === 'duplicate decisions') p.utiltsTransactionDispositions = [decision('T1'), decision('T1')]
      if (state === 'duplicate persistence') p.utiltsTransactionPersistenceResults = [persisted('T1'), persisted('T1')]
      if (state === 'duplicate transactions') p.transactions = [transaction('T1', 123), transaction('T1', 456)]
      if (state === 'contradictory persistence') p.utiltsTransactionPersistenceResults = [persisted('T1', 'processability_rejected')]
      expect(await consume(p)).toEqual({ meters: [], bill: null })
      expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
    })
  }
  for (const excluded of ['processability_rejected', 'internal_review']) {
    it(`keeps accepted siblings alongside ${excluded}`, async () => {
      const p = payload()
      p.transactions = [transaction('T1', 123), transaction('T2', 7)]
      p.utiltsTransactionDispositions = [decision('T1', excluded), decision('T2')]
      p.utiltsTransactionPersistenceResults = [persisted('T1', excluded, 'not_applicable'), persisted('T2')]
      await consume(p)
      expect(io.meter).toHaveBeenCalledTimes(1)
      expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ quantityKwh: 7, sourceTransactionReference: 'T2' }))
      expect(io.bill).toHaveBeenCalledWith(expect.objectContaining({ totalKwh: '7' }))
    })
  }
  it('does not consume an accepted sibling when another IDE has an internal storage failure', async () => {
    const p = payload()
    p.transactions = [transaction('T1', 123), transaction('T2', 7)]
    p.utiltsTransactionDispositions = [decision('T1'), decision('T2')]
    p.utiltsTransactionPersistenceResults = [persisted('T1', 'processability_rejected', 'failed'), persisted('T2')]
    expect(await consume(p)).toEqual({ meters: [], bill: null })
    expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  })
  for (const fallback of [{ quantity: 999 }, { values: [{ quantity: 999, transactionReference: 'T1' }] }]) {
    it(`does not treat unowned fallback as persisted transaction quantities: ${JSON.stringify(fallback)}`, async () => {
      const p = { ...payload(), transactions: [{ transactionId: 'T1', quantities: [] }], ...fallback }
      expect(await consume(p)).toEqual({ meters: [], bill: null })
      expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
    })
  }
  it('runtime markers without either decision array still fail closed', async () => {
    const p = payload(); delete p.utiltsTransactionDispositions; delete p.utiltsTransactionPersistenceResults
    expect(await consume(p)).toEqual({ meters: [], bill: null })
  })
  it('does not grant write authority to payloads with no runtime contract', async () => {
    expect(await consume({ quantity: 123, periodStart: '2026-08-01', periodEnd: '2026-09-01' })).toEqual({ meters: [], bill: null })
  })
  it('uses the same synthetic transaction identity as persistence and matching', async () => {
    const p = payload(); p.transactions = [transaction(null, 123)]
    p.utiltsTransactionDispositions = [decision('transaction-1')]; p.utiltsTransactionPersistenceResults = [persisted('transaction-1')]
    await consume(p)
    expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ sourceTransactionReference: 'transaction-1', quantityKwh: 123 }))
    expect(io.bill).toHaveBeenCalledWith(expect.objectContaining({ totalKwh: '123' }))
  })
})

it.each(['underlay', 'stale-or-foreign-id'])('revalidates billing even when response names %s', async existingBillingUnderlayId => {
  const p = payload()
  const result = await maybeCreateBillingUnderlay({ actorUserId: 'actor', message, normalizedPayload: p,
    boundOutcomes: boundLegacySinkFixture(p), customerId: 'customer-a', siteId: 'site-a', meteringPointId: 'point-a', gridOwnerId: 'owner-a',
    dataRequest: { id: 'request-a', request_scope: 'billing_underlay', response_payload: { billingUnderlayId: existingBillingUnderlayId } } as unknown as GridOwnerDataRequestRow })
  expect(io.bill).toHaveBeenCalledTimes(1)
  expect(result).toEqual({ id: 'underlay' })
})
it('a writable observation needing review fails consumption instead of completing empty', async () => {
  io.meter.mockResolvedValueOnce({ status: 'needs_review', reason: 'ownership_changed' })
  await expect(consume(payload())).rejects.toThrow('metering_not_stored')
  expect(io.bill).not.toHaveBeenCalled()
})
it('a later failed writable sibling cannot report partial success', async () => {
  const p = payload()
  p.transactions = [transaction('T1', 123), transaction('T2', 7)]
  p.utiltsTransactionDispositions = [decision('T1'), decision('T2')]
  p.utiltsTransactionPersistenceResults = [persisted('T1'), persisted('T2')]
  io.meter.mockResolvedValueOnce({ status: 'stored', meteringValue: { id: 'committed' } }).mockResolvedValueOnce({ status: 'needs_review' })
  await expect(consume(p)).rejects.toThrow('metering_not_stored')
  expect(io.meter).toHaveBeenCalledTimes(2)
  expect(io.bill).not.toHaveBeenCalled()
})

it.each(['synthetic-changed', '', null])('requires the validated source bytes before metering and billing (%s)', async raw_payload => {
  const boundOutcomes = boundLegacySinkFixture(payload())
  // The returned result is mutable, so its public hash cannot authorize a replay.
  if (raw_payload) boundOutcomes[0].sourceBinding!.rawHash = createHash('sha256').update(raw_payload).digest('hex')
  const changed = { ...message, raw_payload } as EdielMessageRow
  const input = { actorUserId: 'actor', message: changed, boundOutcomes }
  const { ingestBoundUtiltsMetering, createBoundUtiltsBilling } = await import('@/lib/ediel/utilts/consumptionSinks')
  await expect(ingestBoundUtiltsMetering(input)).rejects.toThrow('source_binding')
  await expect(createBoundUtiltsBilling({ ...input, existingBillingUnderlayId: null })).rejects.toThrow('source_binding')
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it.each([{ direction: 'outbound' }, { message_family: 'PRODAT' }])('rejects a matching hash under the wrong E66 scope %j', async scope => {
  const input = {
    actorUserId: 'actor', message: { ...message, ...scope } as EdielMessageRow,
    boundOutcomes: boundLegacySinkFixture(payload()),
  }
  const { ingestBoundUtiltsMetering, createBoundUtiltsBilling } = await import('@/lib/ediel/utilts/consumptionSinks')
  await expect(ingestBoundUtiltsMetering(input)).rejects.toThrow('source_binding')
  await expect(createBoundUtiltsBilling({ ...input, existingBillingUnderlayId: null })).rejects.toThrow('source_binding')
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it('retains the validated source and actor across asynchronous sibling writes', async () => {
  const p = payload()
  p.transactions = [transaction('T1', 123), transaction('T2', 7)]
  p.utiltsTransactionDispositions = [decision('T1'), decision('T2')]
  p.utiltsTransactionPersistenceResults = [persisted('T1'), persisted('T2')]
  const input = { actorUserId: 'actor', message: { ...message }, boundOutcomes: boundLegacySinkFixture(p) }
  io.meter.mockImplementationOnce(async () => {
    input.message.id = 'different-source'
    input.actorUserId = 'different-actor'
    return { status: 'stored', meteringValue: { id: 'first' } }
  })
  const { ingestBoundUtiltsMetering } = await import('@/lib/ediel/utilts/consumptionSinks')
  await ingestBoundUtiltsMetering(input)
  expect(io.meter).toHaveBeenNthCalledWith(2, expect.objectContaining({
    sourceMessageId: message.id, createdBy: 'actor', sourceTransactionReference: 'T2',
    rawPayload: expect.objectContaining({ edielMessageId: message.id }),
  }))
})

function energyOutcomes(qualities: (string | null)[], options: { differentCustomer?: boolean; legacy?: boolean; history?: number; code?: 'E66' | 'E30' } = {}) {
  const contracts = qualities.map((quality, i) => {
    const contract = boundFixtureContract('T' + (i + 1), i + 1)
    contract.messageCode = contract.profileKey = options.code ?? 'E66'
    if (i === 1 && options.differentCustomer) contract.billing.customerId = 'customer-b'
    const observation = contract.observations[0]
    observation.quality = quality
    observation.resolution = '15'
    observation.periodEnd = observation.readAt = '2026-08-01T00:15:00.000Z'
    if (options.legacy) return contract
    return { ...contract, version: 2 as const, projectionVersion: 'utilts-consumption-v2' as const,
      observations: [{ ...observation, quantity: String(observation.quantity) }] }
  })
  const input: UtiltsBoundPersistenceInput = {
    companyId: 'tenant-a', environment: 'test', sourceMessageId: message.id, rawPayload: message.raw_payload!, messageCode: options.code ?? 'E66', contracts,
    transactions: contracts.map(({ transactionId }) => ({
      transactionId, disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [], seriesKind: 'actual',
      meteringPointId: 'point-a', externalMeteringPointId: 'external-a', gridAreaId: null,
      periodStart: null, periodEnd: null, registrationDate: null, latestUpdateDate: null,
      resolution: '15', unit: 'KWH', reasonForTransaction: null, quantities: [],
    })),
  }
  const rows = bindingRpcRows(input) as UtiltsTransactionPersistenceResult[]
  if (!options.legacy) rows.forEach((row, i) => { row.versionState = i === options.history ? 'late_older_history' : 'current' })
  return validateUtiltsPersistenceResults(input, rows)
}

describe('E66 temporary energy and billing evidence (H 26B p.138)', () => {
  it.each([true, false])('stores temporary quality without billing on first pass or replay, legacy=%s', async legacy => {
    const boundOutcomes = energyOutcomes(['21'], { legacy })
    // The mutable RPC response cannot override the classification validated at receipt.
    boundOutcomes[0].consumptionContract!.observations[0].quality = null
    const result = await consume(payload(), boundOutcomes)
    expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ qualityStatus: '21', companyId: 'tenant-a' }))
    const { createBoundUtiltsBilling } = await import('@/lib/ediel/utilts/consumptionSinks')
    const retry = await createBoundUtiltsBilling({ actorUserId: 'actor', message, boundOutcomes, existingBillingUnderlayId: 'stale' })
    expect(io.bill).not.toHaveBeenCalled()
    expect(result.bill).toBeNull()
    expect(retry).toBeNull()
  })
  it.each([0, 1])('never bills a partial source with temporary energy at position %i', async index => {
    const boundOutcomes = energyOutcomes(index === 0 ? ['21', null] : [null, '21'])
    const result = await consume(payload(), boundOutcomes)
    expect(io.meter).toHaveBeenCalledTimes(2)
    expect(io.bill).not.toHaveBeenCalled()
    expect(result.bill).toBeNull()
  })
  it('does not let historical temporary energy disqualify a final current quantity', async () => {
    await consume(payload(), energyOutcomes(['21', null], { history: 0 }))
    expect(io.meter).toHaveBeenCalledTimes(1)
    expect(io.bill).toHaveBeenCalledWith(expect.objectContaining({ totalKwh: '2', expectedCompanyId: 'tenant-a' }))
  })
  it.each([null, '21'])('refuses different current billing customers before the first write, quality=%s', async quality => {
    await expect(consume(payload(), energyOutcomes([null, quality], { differentCustomer: true }))).rejects.toThrow('billing_context_mismatch')
    expect(io.meter).not.toHaveBeenCalled()
    expect(io.bill).not.toHaveBeenCalled()
  })
})

it('a changed response disposition cannot hide a temporary sibling from the source check', async () => {
  const boundOutcomes = energyOutcomes([null, '21'])
  boundOutcomes[1].disposition = 'internal_review'
  await expect(consume(payload(), boundOutcomes)).rejects.toThrow('outcome')
  expect(io.meter).not.toHaveBeenCalled()
  expect(io.bill).not.toHaveBeenCalled()
})

it('keeps E30 metering independent of the later billing context check', async () => {
  const { ingestBoundUtiltsMetering, createBoundUtiltsBilling } = await import('@/lib/ediel/utilts/consumptionSinks')
  const boundOutcomes = energyOutcomes([null, null], { differentCustomer: true, code: 'E30' })
  const input = { actorUserId: 'actor', message: { ...message, message_code: 'E30' }, boundOutcomes }
  await ingestBoundUtiltsMetering(input)
  expect(io.meter).toHaveBeenCalledTimes(2)
  await expect(createBoundUtiltsBilling({ ...input, existingBillingUnderlayId: null })).rejects.toThrow('billing_context_mismatch')
  expect(io.bill).not.toHaveBeenCalled()
})
