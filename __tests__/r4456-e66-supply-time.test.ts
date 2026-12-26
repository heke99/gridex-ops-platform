// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { linkInboundUtiltsMessageCanonically } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { E66SupplyRead, historicalRequestOwner } from '@/lib/ediel/utilts/e66SupplyPeriod'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), match: vi.fn(), current: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/matching', () => ({ findE66GridOwnerDataRequest: io.match, matchSiteAndCustomerForMeteringPoint: io.current }))

const company = randomUUID(), point = randomUUID(), grid = randomUUID(), contract = randomUUID()
const previous = { customerId: randomUUID(), siteId: randomUUID(), gridOwnerId: grid }
const current = { ...previous, customerId: randomUUID(), siteId: randomUUID() }
const request = {
  id: randomUUID(), customer_id: previous.customerId, site_id: previous.siteId, grid_owner_id: grid,
  metering_point_id: point, company_id: company, request_scope: 'meter_values', external_reference: 'REQUEST1',
} as GridOwnerDataRequestRow
const sent = { from: '2026-06-30T23:00:00.000Z', until: '2026-07-31T23:00:00.000Z' }
const first = randomUUID(), second = randomUUID()
const owner = { status: 'matched', customerId: previous.customerId, supplyPeriodId: first }
const split = '2026-07-15T23:00:00.000Z'
const read = (supply: E66SupplyRead, data = request, period = sent) =>
  historicalRequestOwner(company, point, grid, data, period, supply)
const calls: string[] = []
let failed: string, multiple: boolean
const wait = (name: string, data: unknown) => {
  calls.push(name)
  vi.setSystemTime(Date.now() + 50)
  return name === failed ? { data: null, error: Error('failed_' + name) } : { data, error: null }
}
const checkTime = () => { if (Date.now() >= 220_000) throw Error('paused') }

beforeEach(() => {
  vi.useFakeTimers({ now: 219_000, toFake: ['Date'] })
  vi.resetAllMocks()
  calls.length = 0
  failed = ''
  multiple = false
  io.match.mockResolvedValue({ request })
  io.current.mockResolvedValue(current)
  io.rpc.mockImplementation(async (name, args) => {
    if (name === 'gridex_read_sent_e73_period_v1') return { data: {
      requestedFrom: sent.from, requestedUntil: sent.until, replyBinding: {
        companyId: company, requestId: request.id, environment: 'test', sourceId: randomUUID(), sourceHash: 'b'.repeat(64),
        legalSender: '21660', legalReceiver: '91100', applicationReference: '23-DDQ-E66-T', role: 'DDQ',
      },
    } }
    expect(name).toBe('gridex_metering_supply_period_match_v1')
    expect(args).toMatchObject({ p_company_id: company, p_metering_point_id: point })
    if (!multiple) return wait('owner', owner)
    if (args.p_start === split) return wait('after', { ...owner, customerId: current.customerId, supplyPeriodId: second })
    if (args.p_end === split) return wait('before', owner)
    return wait('owner', { status: 'none' })
  })
  io.from.mockImplementation(table => {
    const filters = new Map<string, string>()
    return {
      select() { return this }, lt() { return this },
      eq(key: string, value: string) { filters.set(key, value); return this },
      in(key: string, ids: string[]) {
        expect(filters.get('company_id')).toBe(company)
        expect(filters.get('metering_point_id')).toBe(point)
        if (key === 'status') return this
        expect(filters.get('customer_id')).toBe(previous.customerId)
        if (table === 'customer_supply_periods') {
          expect(ids).toEqual([first])
          return wait('period', [{ contract_id: contract }])
        }
        expect(table).toBe('customer_contracts')
        expect(ids).toEqual([contract])
        return wait('contract', [{ site_id: previous.siteId }])
      },
      or() {
        return wait('intersections', [
          { id: first, market_start_at: sent.from, market_end_at: split },
          { id: second, market_start_at: split, market_end_at: null },
        ])
      },
    }
  })
})
afterEach(() => { vi.useRealTimers() })

function july() {
  const message = energyHandoffMessage('2026-10-01', company)
  const wire = message.raw_payload!.replace('?+0200:406', '?+0100:406').replace('23-DDQ-E66-T++1', '23-DDQ-E66-T+++1+1')
    .replace('NAD+MS+', "RFF+ACW:REQUEST1'NAD+MS+")
  const hour = (i: number) => new Date(Date.UTC(2026, 6, 1, i)).toISOString().replace(/[-:T]/g, '').slice(0, 12)
  const series = wire.slice(wire.indexOf('IDE+24'), wire.indexOf('UNT+'))
    .replace('DTM+354:15:806', 'DTM+354:1:805').replace('202607010020', '202608010010')
  const rows = Array.from({ length: 744 }, (_, i) => series.replace('GRIDEX2607E66001', 'TN' + i)
    .replaceAll('202607010000', hour(i)).replace('202607010015', hour(i + 1)))
  message.raw_payload = recountEdifactUnt(wire.slice(0, wire.indexOf('IDE+24')) + rows.join('') + wire.slice(wire.indexOf('UNT+')))
  return message
}

it('744 timserier för samma tidigare kund läser period och avtal en gång vid 50 ms per anrop', async () => {
  const message = july()
  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.transactionDispositions.filter(row => row.disposition !== 'accepted').slice(0, 1)).toEqual([])
  const matches = runtime.facts.transactions.map(row => ({
    ...current, transactionReference: row.transactionId, externalMeteringPointId: row.meterPointId,
    externalGridAreaId: row.gridAreaId, meteringPointId: point, matchStatus: 'matched' as const,
  }))
  const supply = new E66SupplyRead(checkTime)
  const links = await linkInboundUtiltsMessageCanonically({
    message, actorUserId: randomUUID(), transactionMatches: matches, projection: runtime, severalSeries: true,
    persistSourceLink: false, supply,
  })
  expect(links.matchedDataRequest).toBe(request)
  expect(links.siteAndCustomer).toEqual(previous)
  expect(links.requestedTransactions).toHaveLength(744)
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, pointOwnersRead: true, supply,
    dataRequest: request, requestedTransactions: new Set(links.requestedTransactions), sentRequestPeriod: links.sentRequestPeriod,
    fallback: { ...previous, meteringPointId: point }, allowConsumption: true,
  })
  expect(contracts).toHaveLength(744)
  expect(contracts.every(row => row.metering.customerId === previous.customerId && row.metering.siteId === previous.siteId &&
    row.metering.sourceRequestId === request.id && row.observations.length === 1)).toBe(true)
  expect(calls).toEqual(['owner', 'period', 'contract'])
  expect(Date.now()).toBe(219_150)
}, 60_000)

it('andra parter, avtal och tidpunkter får ingen ärvd träff', async () => {
  const supply = new E66SupplyRead(checkTime)
  expect(await read(supply)).toEqual(previous)
  expect(await read(supply, { ...request, site_id: current.siteId })).toBeNull()
  expect(await read(supply, { ...request, customer_id: current.customerId })).toBeNull()
  expect(await read(supply, { ...request, company_id: randomUUID() })).toBeNull()
  expect(await read(supply, { ...request, metering_point_id: randomUUID() })).toBeNull()
  expect(await read(supply, { ...request, grid_owner_id: randomUUID() })).toBeNull()
  expect(await read(supply, { ...request, id: randomUUID() })).toEqual(previous)
  expect(await read(supply, request, { ...sent, until: split })).toEqual(previous)
  expect(await read(new E66SupplyRead())).toEqual(previous)
  expect(calls).toEqual(['owner', 'period', 'contract', 'period', 'contract', 'period', 'contract',
    'owner', 'period', 'contract', 'owner', 'period', 'contract'])
})

const stages = ['owner', 'intersections', 'before', 'after', 'period', 'contract']
it.each(stages)('avbryter efter %s utan att använda delresultat och slutför nästa gång', async stop => {
  multiple = true
  const allowed = stages.slice(0, stages.indexOf(stop) + 1)
  vi.setSystemTime(220_000 - allowed.length * 50)
  await expect(read(new E66SupplyRead(checkTime))).rejects.toThrow('paused')
  expect(calls).toEqual(allowed)
  vi.setSystemTime(0)
  const next = new E66SupplyRead(checkTime)
  expect(await read(next)).toEqual(previous)
  expect(await read(next)).toEqual(previous)
  expect([...(await next.owners(company, point, sent)).values()]).toEqual([previous.customerId, current.customerId])
  expect(calls).toEqual([...allowed, ...stages])
})
it.each(stages)('behåller läsfelet för %s även om tiden tog slut samtidigt', async stop => {
  multiple = true
  failed = stop
  vi.setSystemTime(220_000 - (stages.indexOf(stop) + 1) * 50)
  await expect(read(new E66SupplyRead(checkTime))).rejects.toThrow('failed_' + stop)
  expect(calls.at(-1)).toBe(stop)
})
