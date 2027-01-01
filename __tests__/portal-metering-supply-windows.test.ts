// ediel-defect: D-1-PORTAL-BUNDLE
// Customer-facing metering reads (Portal Bundle, GET /customer/metering-values and
// the portal detail list) show values only inside the customer's confirmed supply
// windows, the same rule as consumption-v1. Values that are stored under the
// customer but fall before, between or outside its deliveries are not shown.
// Declared ports: the Supabase REST/RPC boundary and the retention check.
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  rpc: [] as Array<{ name: string; body: Row }>, valueQueries: [] as URL[],
  largePortfolio: false, active: 0, peak: 0,
  authority: 'ok' as 'ok' | 'error' | 'foreign_point', foreignRow: false,
}))

const companyId = '00000000-0000-4000-8000-0000000000c1'
const customerId = '00000000-0000-4000-8000-0000000000c2'
const siteId = '00000000-0000-4000-8000-0000000000c3'
const pointId = '00000000-0000-4000-8000-0000000000c4'
const otherPointId = '00000000-0000-4000-8000-0000000000c5'
const otherCompanyId = '00000000-0000-4000-8000-0000000000c6'
const otherCustomerId = '00000000-0000-4000-8000-0000000000c7'

const site = { id: siteId, company_id: companyId, customer_id: customerId, facility_id: '735999000000000017', created_at: '2026-01-01T00:00:00+00:00' }
const point = { id: pointId, company_id: companyId, customer_id: customerId, site_id: siteId, customer_site_id: siteId, metering_point_id: '735999000000000017', site_facility_id: '735999000000000017', status: 'active' }
// Two deliveries on the same point: January-March (ended) and from June (active).
const periods = [
  { id: '00000000-0000-4000-8000-0000000000d1', company_id: companyId, customer_id: customerId, metering_point_id: pointId, status: 'ended',
    actual_start_date: '2026-01-01', actual_end_date: '2026-03-31', end_date: null, market_start_at: '2025-12-31T23:00:00+00:00', market_end_at: null, market_state_version: 1 },
  { id: '00000000-0000-4000-8000-0000000000d2', company_id: companyId, customer_id: customerId, metering_point_id: pointId, status: 'active',
    actual_start_date: '2026-06-01', actual_end_date: null, end_date: null, market_start_at: '2026-05-31T22:00:00+00:00', market_end_at: null, market_state_version: 1 },
]

function value(id: number, start: string, end: string, quantity: number, meteringPoint = pointId): Row {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, company_id: companyId, customer_id: customerId,
    metering_point_id: meteringPoint, period_start: start, period_end: end, quantity_kwh: quantity,
    resolution: 'PT60M', status: 'stored', revision_status: 'current', direction: 'consumption', created_at: end,
  }
}
const values = [
  value(5, '2026-06-10T10:00:00+00:00', '2026-06-10T11:00:00+00:00', 50, otherPointId), // no delivery on that point
  value(4, '2026-06-10T10:00:00+00:00', '2026-06-10T11:00:00+00:00', 40), // inside the second delivery
  value(3, '2026-04-15T10:00:00+00:00', '2026-04-15T11:00:00+00:00', 30), // between the deliveries
  value(2, '2026-02-10T10:00:00+00:00', '2026-02-10T11:00:00+00:00', 20), // inside the first delivery
  value(1, '2025-12-15T10:00:00+00:00', '2025-12-15T11:00:00+00:00', 10), // before the first delivery
]

// The legacy table read by the portal detail list, including rows of the removed mail writer.
const legacyValues: Row[] = [
  { ...value(14, '2026-06-10T10:00:00+00:00', '2026-06-10T11:00:00+00:00', 0), value_kwh: 4 }, // inside the second delivery
  { ...value(13, '2026-06-10T10:00:20+00:00', '2026-06-10T10:00:20+00:00', 0), value_kwh: 3 }, // zero-length mail-writer row
  { ...value(12, '2026-04-15T10:00:00+00:00', '2026-04-15T11:00:00+00:00', 0), value_kwh: 2 }, // between the deliveries
  { ...value(11, '2026-02-10T10:00:00+00:00', '2026-02-10T11:00:00+00:00', 0), value_kwh: 1, period_start: null }, // no period
]

function project(rows: Row[], url: URL): Row[] {
  const columns = url.searchParams.get('select')?.split(',') ?? []
  return rows.filter(row => [...url.searchParams.entries()].every(([field, filter]) => {
    if (['select', 'order', 'limit'].includes(field)) return true
    if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').includes(String(row[field]))
    if (filter.startsWith('gte.')) return row[field] != null && Date.parse(String(row[field])) >= Date.parse(filter.slice(4))
    if (filter.startsWith('lt.')) return row[field] != null && Date.parse(String(row[field])) < Date.parse(filter.slice(3))
    if (!filter.startsWith('eq.')) throw new Error(`Unsupported synthetic filter ${field}=${filter}`)
    return String(row[field]) === filter.slice(3)
  })).map(row => Object.fromEntries(columns.filter(column => column in row).map(column => [column, row[column]])))
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  logCustomerPortalSuccess: vi.fn(),
  requireCustomerPortalApiContext: async () => ({
    ok: true,
    client: { id: 'synthetic-client', company_id: companyId },
    identity: {
      id: 'synthetic-identity', customer_id: customerId, external_customer_id: 'synthetic-subject',
      customer_number: 'synthetic-number', provider: 'synthetic-provider',
      customer: { id: customerId, status: 'active', customer_type: 'private', full_name: 'Testkund' },
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        expect(url.origin).toBe('http://127.0.0.1:54321')
        const [kind, name] = url.pathname.split('/').slice(-2)
        if (kind === 'rpc') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Row
          io.rpc.push({ name, body })
          if (name !== 'gridex_portal_consumption_authority_v1') throw new Error(`Unsupported synthetic RPC ${name}`)
          if (io.largePortfolio) {
            expect(body.p_company_id).toBe(companyId)
            expect([customerId, otherCustomerId]).toContain(body.p_customer_id)
            expect((body.p_site_ids as string[]).length).toBeLessThanOrEqual(100)
            io.peak = Math.max(io.peak, ++io.active)
            await new Promise(resolve => setTimeout(resolve, 5))
            io.active--
            return Response.json({ points: [], point_count: 0, periods: [], period_count: 0 })
          }
          expect(body).toEqual({ p_company_id: companyId, p_customer_id: customerId, p_site_ids: [siteId] })
          if (io.authority === 'error') return Response.json({ code: '57014', message: 'Synthetic authority timeout' }, { status: 500 })
          const points = io.authority === 'foreign_point' ? [{ ...point, company_id: otherCompanyId }] : [point]
          return Response.json({ points, point_count: 1, periods, period_count: periods.length })
        }
        if (name === 'normalized_metering_values') {
          io.valueQueries.push(url)
          const limit = Number(url.searchParams.get('limit') ?? values.length)
          const rows = project(values.filter(row => row.revision_status === 'current'), url).slice(0, limit)
          // A defective read that returns another customer's row must never be shown.
          if (io.foreignRow) rows.push({ ...rows[0], id: '00000000-0000-4000-8000-0000000000c8', customer_id: otherCustomerId })
          return Response.json(rows)
        }
        if (name === 'metering_values') return Response.json(project(legacyValues, url))
        if (name === 'customer_sites' && io.largePortfolio) {
          const sites = [customerId, otherCustomerId].flatMap((customer_id, c) =>
            Array.from({ length: 701 }, (_, i) => ({ ...site, customer_id, id: String(c * 1000 + i) })))
          return Response.json(project(sites, url))
        }
        if (name === 'customer_sites') return Response.json(project([site], url))
        if (['customer_contracts', 'metering_points', 'customer_legal_acceptances', 'powers_of_attorney', 'website_customer_applications'].includes(name)) {
          return Response.json([])
        }
        throw new Error(`Unsupported synthetic table ${name}`)
      },
    },
  }),
}))

import { GET as getPortalBundle } from '@/app/api/v1/customer/portal-bundle/route'
import { GET as getMeteringValues } from '@/app/api/v1/customer/metering-values/route'
import { listPortalMeteringValues as listPortalDetailValues } from '@/lib/customer-portal/db'
import { consumptionWindows, meterValueWithinSupply, supplyWindowBounds } from '@/lib/customer-portal/consumptionAccess'

beforeEach(() => {
  io.rpc = []
  io.valueQueries = []
  io.authority = 'ok'
  io.foreignRow = false
  io.largePortfolio = false
  io.active = io.peak = 0
})
afterEach(() => vi.restoreAllMocks())

describe('Portal Bundle metering values and supply windows', () => {
  it('keeps at most six site reads active across multiple customers', async () => {
    io.largePortfolio = true
    expect(await listPortalDetailValues({ companyId, customerIds: [customerId, otherCustomerId] } as never)).toEqual([])
    expect(io.rpc).toHaveLength(16)
    expect(io.peak).toBe(6)
    expect(io.active).toBe(0)
  })

  it('shows a customer with two deliveries only the values inside those deliveries', async () => {
    const response = await getPortalBundle(new NextRequest('https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values'))
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.bundle_status.status).toBe('complete')
    expect(data.metering_values.map((row: Row) => [row.period_start, row.quantity_kwh])).toEqual([
      ['2026-06-10T10:00:00+00:00', 40],
      ['2026-02-10T10:00:00+00:00', 20],
    ])
    // The customer scope still bounds the read itself; the window is the supply authority.
    for (const query of io.valueQueries) {
      expect(query.searchParams.get('company_id')).toBe(`eq.${companyId}`)
      expect(query.searchParams.get('customer_id')).toBe(`eq.${customerId}`)
      expect(query.searchParams.get('revision_status')).toBe('eq.current')
    }
    expect(io.rpc.map(call => call.name)).toEqual(['gridex_portal_consumption_authority_v1'])
  })

  it('shows no values when the customer has no confirmed delivery', async () => {
    periods.forEach(period => { period.status = 'planned' })
    try {
      const response = await getPortalBundle(new NextRequest('https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values'))
      const { data } = await response.json()
      expect(data.metering_values).toEqual([])
      expect(data.bundle_status.status).toBe('complete')
    } finally {
      periods[0].status = 'ended'
      periods[1].status = 'active'
    }
  })

  it.each([
    ['the supply authority fails', () => { io.authority = 'error' }],
    ['the authority returns a foreign point', () => { io.authority = 'foreign_point' }],
    ['the value read returns a foreign row', () => { io.foreignRow = true }],
  ])('fails the section closed when %s, without leaking internal ids', async (_case, arrange) => {
    arrange()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await getPortalBundle(new NextRequest('https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values'))
    expect(response.status).toBe(200)
    const raw = await response.text()
    const { data } = JSON.parse(raw)
    expect(data.metering_values).toEqual([])
    expect(data.bundle_status).toMatchObject({
      status: 'partial', complete: true, unavailable_sections: ['metering_values'],
      warnings: [expect.objectContaining({ section: 'metering_values', code: 'section_unavailable' })],
    })
    for (const internal of [companyId, customerId, siteId, pointId, otherPointId, otherCompanyId, otherCustomerId, ...values.map(row => String(row.id))]) {
      expect(raw).not.toContain(internal)
    }
    expect(raw).not.toMatch(/Synthetic authority timeout|Foreign meter value|Invalid consumption point scope|Consumption authority/)
  })
})

describe('other customer-facing metering reads and supply windows', () => {
  it('GET /customer/metering-values returns only values inside the deliveries and keeps the scanned cursor', async () => {
    const response = await getMeteringValues(new NextRequest('https://ops.example.test/api/v1/customer/metering-values?limit=10'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((row: Row) => [row.period_start, row.quantity_kwh])).toEqual([
      ['2026-06-10T10:00:00+00:00', 40],
      ['2026-02-10T10:00:00+00:00', 20],
    ])
    expect(body.page).toMatchObject({ returned: 2, has_more: false })
    expect(JSON.stringify(body)).not.toContain(pointId)
  })

  it('GET /customer/metering-values is unavailable rather than unfiltered when the authority fails', async () => {
    io.authority = 'error'
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await getMeteringValues(new NextRequest('https://ops.example.test/api/v1/customer/metering-values'))
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(await response.text()).not.toContain('quantity_kwh')
  })

  it('the portal detail list shows only legacy values inside the deliveries', async () => {
    const rows = await listPortalDetailValues({ companyId, customerIds: [customerId] } as never, { limit: 250 })
    expect(rows.map(row => row.value_kwh)).toEqual([4])
  })
})

describe('one inconsistent supply period and the row limit', () => {
  const original = periods.map(period => ({ ...period }))
  afterEach(() => { periods.splice(0, periods.length, ...original.map(period => ({ ...period }))) })

  it('excludes only an inconsistent period and logs its id without customer data', async () => {
    // The first period is active without a market start: it cannot be interpreted.
    Object.assign(periods[0], { status: 'active', actual_end_date: null, market_start_at: null })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const response = await getPortalBundle(new NextRequest('https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values'))
    const { data } = await response.json()
    expect(data.bundle_status.status).toBe('complete')
    expect(data.metering_values.map((row: Row) => row.quantity_kwh)).toEqual([40])
    expect(warn).toHaveBeenCalledWith('[customer-portal] supply period excluded from metering windows',
      { periodId: periods[0].id, reason: 'Confirmed supply authority unavailable' })
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(new RegExp([customerId, companyId, siteId, pointId].join('|')))
  })

  it('fills the limited list with the customer\'s own values when its latest values lie after its supply ended', async () => {
    // Only the ended January-March delivery remains; the newest stored values (April, June) lie after it.
    periods[1].status = 'planned'
    const response = await getPortalBundle(new NextRequest('https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values&metering_values_limit=1'))
    const { data } = await response.json()
    expect(data.metering_values.map((row: Row) => [row.period_start, row.quantity_kwh])).toEqual([['2026-02-10T10:00:00+00:00', 20]])
    // The coarse bound in the query: from the earliest start, before the latest end.
    expect(io.valueQueries.at(-1)?.searchParams.getAll('period_start')).toEqual(['gte.2025-12-31T23:00:00.000Z', 'lt.2026-03-31T22:00:00.000Z'])
    expect(io.valueQueries.at(-1)?.searchParams.get('limit')).toBe('1')
  })

  it('GET /customer/metering-values fills its page the same way', async () => {
    periods[1].status = 'planned'
    const response = await getMeteringValues(new NextRequest('https://ops.example.test/api/v1/customer/metering-values?limit=1'))
    const body = await response.json()
    expect(body.data.map((row: Row) => row.quantity_kwh)).toEqual([20])
  })
})

describe('supply window boundaries are half-open', () => {
  const scope = { companyId, customerId }
  // January-March 2026 in Stockholm time: [2025-12-31T23:00Z, 2026-03-31T22:00Z).
  const windows = () => consumptionWindows(scope, [site], [point], [periods[0]])
  const interval = (start: string, end: string) => ({ company_id: companyId, customer_id: customerId, metering_point_id: pointId, period_start: start, period_end: end })

  it.each([
    ['starts exactly at the supply start', '2025-12-31T23:00:00Z', '2026-01-01T00:00:00Z', true],
    ['ends exactly at the exclusive supply end', '2026-03-31T21:00:00Z', '2026-03-31T22:00:00Z', true],
    ['ends exactly at the supply start', '2025-12-31T22:00:00Z', '2025-12-31T23:00:00Z', false],
    ['starts exactly at the exclusive supply end', '2026-03-31T22:00:00Z', '2026-03-31T23:00:00Z', false],
    ['crosses the supply start', '2025-12-31T22:30:00Z', '2025-12-31T23:30:00Z', false],
    ['crosses the supply end', '2026-03-31T21:30:00Z', '2026-03-31T22:30:00Z', false],
  ])('a value that %s is %s', (_case, start, end, inside) => {
    expect(windows()).toEqual([expect.objectContaining({ from: '2025-12-31T23:00:00.000Z', to: '2026-03-31T22:00:00.000Z' })])
    expect(meterValueWithinSupply(scope, interval(start, end), windows())).toBe(inside)
  })

  it('the coarse query bound covers every window and stays open while any window is open', () => {
    const ended = windows()
    const all = consumptionWindows(scope, [site], [point], periods)
    expect(supplyWindowBounds(ended)).toEqual({ from: '2025-12-31T23:00:00.000Z', to: '2026-03-31T22:00:00.000Z' })
    expect(supplyWindowBounds(all)).toEqual({ from: '2025-12-31T23:00:00.000Z', to: null })
    expect(supplyWindowBounds([])).toBeNull()
  })
})
