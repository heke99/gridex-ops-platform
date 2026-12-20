import { createHash } from 'node:crypto'
import { bindingRpcRows, boundFixtureContract } from './helpers/utiltsBoundFixture'
import { validateUtiltsPersistenceResults, type UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'
import { beforeEach, it, expect, vi } from 'vitest'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { ingestUtiltsE66MeteringValues } from '@/lib/ediel/metering/meteringValueEngine'
const io = vi.hoisted(() => ({ from: vi.fn(), meter: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const raw = observationHandoffMessage('2026-10-21').raw_payload!
const batch = (rawPayload: string, persist: boolean) => ingestUtiltsE66MeteringValues({
  companyId: 'company', meteringPointId: 'point', utiltsMessageId: 'source', rawPayload, persist,
})
it('previews a single transaction without writing', async () => {
  expect((await batch(raw, false)).observations).toHaveLength(1)
  expect(io.from).not.toHaveBeenCalled()
})
it('requires a stored contract before writing', async () => {
  await expect(batch(raw, true)).rejects.toThrow('utilts_metering_binding_required')
  expect(io.from).not.toHaveBeenCalled()
})
it('does not combine two IDEs into a single point', async () => {
  const sibling = raw.slice(raw.indexOf('IDE+24'), raw.indexOf('UNT+')).replace('GRIDEX2607E66001', 'TWO')
  const both = recountEdifactUnt(raw.replace('UNT+', sibling + 'UNT+'))
  await expect(batch(both, false)).rejects.toThrow('utilts_single_metering_transaction_required')
})

vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: io.meter }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  io.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'value' } })
})

function bound(quantity = 500, state = 'current', decimal = false) {
  const message = observationHandoffMessage('2026-10-21')
  message.metering_point_id = 'point-a'
  const transactionId = 'GRIDEX2607E66001'
  const externalMeteringPointId = '735999260731000007'
  const contract = boundFixtureContract(transactionId, quantity)
  Object.assign(contract.observations[0], {
    sourceOrdinal: 2, externalPoint: externalMeteringPointId, gridArea: 'TES',
    periodStart: '2026-06-30T22:00:00.000Z', periodEnd: '2026-07-31T22:00:00.000Z',
    readAt: '2026-07-31T22:00:00.000Z', resolution: '1', sourceLineReference: externalMeteringPointId,
  })
  const input: UtiltsBoundPersistenceInput = {
    companyId: 'tenant-a', sourceMessageId: message.id, environment: 'test', messageCode: 'E66', rawPayload: raw,
    contracts: [decimal ? {
      ...contract, version: 2, projectionVersion: 'utilts-consumption-v2',
      observations: contract.observations.map(o => ({ ...o, quantity: String(o.quantity) })),
    } : contract], transactions: [{
      transactionId, disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [], seriesKind: 'actual',
      meteringPointId: 'point-a', externalMeteringPointId, gridAreaId: 'TES', periodStart: null, periodEnd: null,
      registrationDate: null, latestUpdateDate: null, resolution: '1', unit: 'KWH', reasonForTransaction: null, quantities: [],
    }],
  }
  const rows = bindingRpcRows(input).map(row => Object.assign({}, row, { versionState: state }))
  const [outcome] = validateUtiltsPersistenceResults(input, rows)
  return { companyId: input.companyId, meteringPointId: 'point-a', utiltsMessageId: message.id, rawPayload: raw,
    binding: { actorUserId: 'actor', message, outcome } }
}

function seal(payload: string) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { immutable_payload_hash: createHash('sha256').update(payload).digest('hex') }, error: null }) }
  io.from.mockReturnValue(query)
  return query
}

it.each([false, true])('checks the tenant and original before writing (decimal contract %s)', async decimal => {
  const query = seal(raw)
  const input = bound(500, 'current', decimal)
  const result = await ingestUtiltsE66MeteringValues(input)
  expect(query.eq).toHaveBeenCalledWith('company_id', 'tenant-a')
  expect(io.from).toHaveBeenCalledWith('ediel_messages')
  expect(query.eq).toHaveBeenCalledWith('id', input.utiltsMessageId)
  expect(query.eq).toHaveBeenCalledWith('metering_point_id', 'point-a')
  expect(io.meter).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'tenant-a', meteringPointId: 'point-a', quantityKwh: decimal ? '500' : 500 }))
  expect(result.batch?.values).toEqual([{ id: 'value' }])
})

it('rejects a stale original before writing', async () => {
  seal(raw + ' ')
  await expect(ingestUtiltsE66MeteringValues(bound())).rejects.toThrow('utilts_metering_source_mismatch')
  expect(io.meter).not.toHaveBeenCalled()
})

it('rejects foreign, historical, unbound and inconsistent outcomes before database access', async () => {
  const input = bound()
  for (const candidate of [
    { ...input, companyId: 'other' }, { ...input, meteringPointId: 'other' },
    { ...input, binding: { ...input.binding, outcome: structuredClone(input.binding.outcome) } },
    bound(500, 'late_older_history'), bound(501),
  ]) await expect(ingestUtiltsE66MeteringValues(candidate)).rejects.toThrow('utilts_metering_binding_mismatch')
  expect(io.from).not.toHaveBeenCalled()
  expect(io.meter).not.toHaveBeenCalled()
})
