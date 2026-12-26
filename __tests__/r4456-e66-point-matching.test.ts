// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { matchUtiltsTransactionsForTenant } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { readReceivedStructuralSources } from '@/lib/ediel/utilts/receivedStructuralSources'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const from = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

const company = randomUUID()
const external = (index: number) => '735999' + String(index).padStart(12, '0')
const point = (index: number) => ({
  id: randomUUID(), company_id: company, site_id: randomUUID(), grid_owner_id: randomUUID(),
  metering_point_id: external(index), meter_point_id: '', ediel_reference: '', product_direction: 'consumption',
})
const points: ReturnType<typeof point>[] = []
const filters: string[] = []
const errors = vi.fn()
const tenant = vi.fn()
let pointError: { code: string } | null, siteError: { code: string } | null
const elapsed = (ms: number) => vi.setSystemTime(Date.now() + ms)
beforeEach(() => {
  vi.useFakeTimers({ now: 219_000, toFake: ['Date'] })
  vi.resetAllMocks()
  filters.length = points.length = 0
  pointError = siteError = null
  from.mockImplementation((table: string) => {
    let filter = ''
    const q = {
      select: () => q,
      eq: (key: string, value: string) => { tenant(table, key, value); return q },
      or: (text: string) => { filter = text; filters.push(text); return q },
      order: () => q,
      range: async (start: number, end: number) => {
        elapsed(15)
        const requested = new Set([...filter.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([quoted]) => JSON.parse(quoted) as string))
        const rows = points.filter(p => [p.metering_point_id, p.meter_point_id, p.ediel_reference].some(id => requested.has(id)))
        return { data: rows.slice(start, end + 1), count: rows.length, error: pointError }
      },
      in: async (_key: string, ids: string[]) => {
        elapsed(15)
        const data = ids.map(id => ({ id, company_id: company, customer_id: 'customer-' + id }))
        return { data, count: data.length, error: siteError }
      },
    }
    return q
  })
})
afterEach(() => { vi.useRealTimers() })

const match = (ids: (string | null)[], mayReadPoints = () => true) => matchUtiltsTransactionsForTenant({
  message: observationHandoffMessage('2026-09-30', company), mayReadPoints, onPointReadError: errors,
  facts: {
    messageCode: 'E66', transactions: ids.map((meterPointId, i) => ({ transactionId: 'TN' + i, meterPointId })),
  } as Parameters<typeof matchUtiltsTransactionsForTenant>[0]['facts'],
})

it('999 olika mätpunkter med kund ryms före 220 s vid 15 ms per läsning från 219 s', async () => {
  points.push(...Array.from({ length: 999 }, (_, i) => point(i)))
  const result = await match(points.map(row => row.metering_point_id), () => Date.now() < 220_000)
  expect(result).toEqual(points.map((p, index) => ({
    transactionReference: 'TN' + index, externalMeteringPointId: p.metering_point_id, externalGridAreaId: null,
    meteringPointId: p.id, siteId: p.site_id, customerId: 'customer-' + p.site_id, gridOwnerId: p.grid_owner_id, matchStatus: 'matched',
  })))
  expect(errors).not.toHaveBeenCalled()
  expect(tenant.mock.calls).toEqual(Array.from({ length: 32 }, () =>
    [['metering_points', 'company_id', company], ['customer_sites', 'company_id', company]]).flat())
  expect(Date.now()).toBe(219_960)
})

it('avgör varje identitet över alla resultatsidor och blandar inte in grannens träffar', async () => {
  const other = external(9001), main = point(1), conflict = point(2)
  points.push(conflict, ...Array.from({ length: 1001 }, (_, i) => ({
    ...point(i + 10), ediel_reference: main.metering_point_id, product_direction: 'production',
  })), main, { ...point(3000), meter_point_id: conflict.metering_point_id }, { ...point(3001), ediel_reference: other, product_direction: 'production' })
  const result = await match([external(1), external(2), other, external(1), external(9999), null])
  expect(result?.map(row => row.meteringPointId)).toEqual([main.id, null, null, main.id, null, null])
  expect(result?.map(row => row.matchStatus)).toEqual(['matched', 'unmatched', 'unmatched', 'matched', 'unmatched', 'not_applicable'])
  expect(errors).not.toHaveBeenCalled()
  expect(filters.length).toBeGreaterThan(5)
})

it('citerar avvikande identiteter och begränsar den kodade frågelängden', async () => {
  points.push(...Array.from({ length: 40 }, (_, i) => ({
    ...point(i), metering_point_id: 'åäö\\",().'.repeat(5) + i,
  })))
  const tooLong = 'å'.repeat(2000)
  const result = await match([...points.map(row => row.metering_point_id), tooLong])
  expect(result?.map(row => row.meteringPointId)).toEqual([...points.map(row => row.id), null])
  expect(errors.mock.calls).toEqual([[tooLong]])
  for (const filter of filters) expect(new URLSearchParams({ or: '(' + filter + ')' }).toString().length).toBeLessThanOrEqual(4096)
})

it('slänger ett ofullständigt uppslag när tiden är slut före kundläsningen', async () => {
  points.push(point(1))
  expect(await match([external(1), external(2)], () => Date.now() < 219_015)).toBeNull()
  expect(tenant.mock.calls).toEqual([['metering_points', 'company_id', company]])
  expect(errors).not.toHaveBeenCalled()
})

it('rapporterar läsfel för hela den olästa gruppen och avbryter vid nekad åtkomst eller fel på kundläsningen', async () => {
  points.push(point(1))
  const ids = [external(1), external(2)]
  pointError = { code: '57014' }
  await match(ids)
  expect(errors.mock.calls).toEqual(ids.map(id => [id]))
  errors.mockClear()
  pointError = { code: '42501' }
  await expect(match(ids)).rejects.toEqual(pointError)
  pointError = null
  siteError = { code: '57014' }
  await expect(match(ids)).rejects.toEqual(siteError)
  expect(errors).not.toHaveBeenCalled()
})

it.each(['complete', 'error', 'count', 'time'] as const)('samma gränser och ett enda utfall för alla grupper med PRODAT-underlag (%s)', async mode => {
  const message = observationHandoffMessage('2026-09-30', company)
  const matches = Array.from({ length: 192 }, (_, i) => ({
    transactionReference: 'TN' + i, externalMeteringPointId: external(i), externalGridAreaId: null, meteringPointId: randomUUID(),
    customerId: null, gridOwnerId: null, siteId: null, matchStatus: 'matched' as const,
  }))
  const wire = matches.map(row => "IDE+24+" + row.transactionReference + "'LOC+172+" + row.externalMeteringPointId + "::9'").join('')
  message.raw_payload = message.raw_payload!.replace(/IDE\+24[\s\S]*?UNT\+35/, wire + 'UNT+' + (9 + 2 * matches.length))
  const groups: string[][] = []
  from.mockImplementation(() => {
    const q = {
      select: () => q, eq: () => q, lte: () => q,
      in: (_key: string, ids: string[]) => { groups.push(ids); return q },
      limit: async () => {
        elapsed(mode === 'time' ? 800 : 15)
        if (mode === 'error' && groups.length === 2) throw new Error('test_read_error')
        const data = groups.at(-1)!.map(id => ({
          id, metering_point_id: id, company_id: company, environment: 'test', direction: 'inbound',
          message_standard: 'edifact', message_family: 'PRODAT', message_received_at: message.message_received_at,
        })).slice(0, mode === 'count' ? 32 : 1)
        return { data, count: data.length, error: null }
      },
    }
    return q
  })
  const report = await readReceivedStructuralSources({ message, transactionMatches: matches })
  expect(report.status).toBe(mode === 'complete' ? 'inspected' : mode === 'count' ? 'incomplete' : 'read_failed')
  expect(report.sources).toEqual([])
  expect(groups.every(group => group.length <= 32)).toBe(true)
  if (mode === 'complete') {
    expect(groups.flat()).toEqual(matches.map(row => row.meteringPointId))
    expect(report.issues).toHaveLength(6)
  } else {
    expect(groups).toHaveLength(mode === 'time' ? 3 : mode === 'error' ? 2 : 4)
    expect(report.issues).toHaveLength(1)
    expect(report.issues[0]).not.toHaveProperty('sourceMessageId')
  }
})

it('en punkt utan kund och en saknad punkt ger varsitt skäl utan att ärva filens kund eller läsa igen', async () => {
  const message = energyHandoffMessage('2026-10-01', company)
  const wire = message.raw_payload!.replace('?+0200:406', '?+0100:406')
  const second = wire.slice(wire.indexOf('IDE+24'), wire.indexOf('UNT+')).replace('GRIDEX2607E66001', 'TN2')
    .replace('735999260731000007', '735999260731000014')
  message.raw_payload = recountEdifactUnt(wire.replace('UNT+', second + 'UNT+'))
  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.transactionDispositions.map(row => row.disposition)).toEqual(['accepted', 'accepted'])
  const matches = runtime.facts.transactions.map((row, i) => ({
    transactionReference: row.transactionId, externalMeteringPointId: row.meterPointId, externalGridAreaId: row.gridAreaId,
    meteringPointId: i ? null : 'point', siteId: i ? null : 'site', customerId: null, gridOwnerId: null,
    matchStatus: i ? 'unmatched' as const : 'matched' as const,
  }))
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, pointOwnersRead: true, dataRequest: null,
    fallback: { customerId: 'other', siteId: 'other', meteringPointId: 'other', gridOwnerId: 'other' }, allowConsumption: true,
  })
  expect(contracts.map(row => row.metering)).toMatchObject([
    { capability: 'skip', reason: 'customer_not_matched_for_metering_point', meteringPointId: 'point', customerId: null },
    { capability: 'skip', reason: 'metering_point_not_matched_within_tenant', meteringPointId: null, customerId: null },
  ])
  expect(from).not.toHaveBeenCalled()
})
