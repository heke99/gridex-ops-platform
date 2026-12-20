import { it, expect, vi } from 'vitest'
import { successfulUtiltsPersistenceIo } from './helpers/utiltsPersistenceIo'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import {
  buildUtiltsTransactionPersistencePayload,
  persistUtiltsTransactionResults,
} from '@/lib/ediel/utilts/transactionPersistence'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'
const company = '10000000-0000-4000-8000-000000000001'
const source = '20000000-0000-4000-8000-000000000001'
async function fixture() {
  const original = energyHandoffMessage('2026-10-15', company)
  const raw = s01L359AggregateWire(original.raw_payload!, [
    { transactionId: 'L359-A', latestUpdateDate: '202607010100', quantity: '1' },
  ])
  const message = {
    ...original,
    id: source,
    message_code: 'S01',
    application_reference: '23-DDK-S01-S',
    raw_payload: raw,
    customer_id: null,
    site_id: null,
    metering_point_id: null,
    grid_owner_id: null,
  }
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  expect(runtime.validation.ok, JSON.stringify(runtime.validation.issues)).toBe(true)
  expect(runtime.transactionDispositions).toMatchObject([
    { transactionId: 'L359-A', disposition: 'accepted', responseType: 'positive_aperak' },
  ])
  const transactions = buildUtiltsTransactionPersistencePayload({
    messageCode: 'S01',
    transactions: runtime.facts.transactions,
    dispositions: runtime.transactionDispositions,
    matches: [],
    rawSegments: runtime.facts.rawSegments,
  })
  expect(transactions[0]).toMatchObject({
    resolution: '1',
    periodStart: '2026-05-31T23:00:00.000Z',
    periodEnd: '2026-06-30T23:00:00.000Z',
    latestUpdateDate: '2026-07-01T00:00:00.000Z',
    meteringPointId: null,
    externalMeteringPointId: null,
  })
  const contracts = await prepareUtiltsConsumptionContracts({
    message,
    runtime,
    policy,
    matches: [],
    dataRequest: null,
    fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null },
    allowConsumption: false,
  })
  expect(policy.guide.guideRevision).toBe('25-A-5')
  return {
    companyId: company,
    environment: 'test' as const,
    sourceMessageId: source,
    messageCode: 'S01',
    rawPayload: raw,
    transactions,
    contracts,
    actorUserId: company,
  }
}
const busy = { data: null, error: { code: '55P03', message: 'locked' }, status: 500 }
it('pins the validated S01 transaction and contract across an explicit lock rejection', async () => {
  const input = await fixture()
  const data = await successfulUtiltsPersistenceIo(input)
  const attempts: unknown[] = []
  rpc.mockReset().mockImplementation((_name, args) => {
    attempts.push(structuredClone(args))
    if (attempts.length === 1) {
      Object.assign(input.contracts[0], { guideRevision: 'changed' })
      Object.assign(input.transactions[0], { transactionId: 'changed' })
      return busy
    }
    return { data, error: null, status: 200 }
  })
  const pending = persistUtiltsTransactionResults(input)
  await expect(pending).resolves.toMatchObject([{ transactionId: 'L359-A' }])
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toEqual(attempts[0])
})
it.each([0, 502, 503, 504])('does not resubmit storage for uncertain HTTP %i with lock code', async (status) => {
  rpc.mockReset().mockResolvedValue({ ...busy, status })
  await expect(persistUtiltsTransactionResults(await fixture())).rejects.toThrow(
    'utilts_transaction_persistence_failed',
  )
  expect(rpc).toHaveBeenCalledTimes(1)
})
