import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, string | number>
const io = vi.hoisted(() => ({ queries: [] as URL[], rows: [] as Row[], remainingSchemaFallbacks: 0 }))

const companyId = '00000000-0000-4000-8000-000000000001'
const customerId = '00000000-0000-4000-8000-000000000002'
const facility = '735999000000001234'
const from = '2026-10-12T01:00:00.000Z'
const latest = '2026-10-12T02:00:00.000Z'
const to = '2026-10-12T03:00:00.000Z'
const siteId = '00000000-0000-4000-8000-000000000003'
const pointId = '00000000-0000-4000-8000-000000000004'
// The Portal Bundle shows values only inside confirmed supply: one active delivery covers the fixture.
const supplyAuthority = {
  points: [{ id: pointId, company_id: companyId, customer_id: customerId, site_id: siteId, customer_site_id: siteId, status: 'active' }],
  point_count: 1,
  periods: [{
    id: '00000000-0000-4000-8000-000000000005', company_id: companyId, customer_id: customerId, metering_point_id: pointId,
    status: 'active', actual_start_date: '2026-10-01', actual_end_date: null, end_date: null,
    market_start_at: '2026-09-30T22:00:00.000Z', market_end_at: null, market_state_version: 1,
  }],
  period_count: 1,
}
const emptyBundleTables = new Set([
  'customer_contracts',
  'metering_points',
  'customer_legal_acceptances',
  'powers_of_attorney',
  'website_customer_applications',
])

function cursorMatches(row: Row, filter: string | null) {
  if (!filter) return true
  const cursor = /^\(period_start\.lt\.([^,]+),and\(period_start\.eq\.([^,]+),id\.lt\.([^)]+)\)\)$/.exec(filter)
  if (!cursor) throw new Error('Unexpected synthetic cursor filter')
  return String(row.period_start) < cursor[1] || (row.period_start === cursor[2] && String(row.id) < cursor[3])
}

vi.mock('server-only', () => ({}))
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
      id: 'synthetic-identity',
      customer_id: customerId,
      external_customer_id: 'synthetic-subject',
      customer_number: 'synthetic-number',
      provider: 'synthetic-provider',
      customer: { id: customerId, status: 'active', customer_type: 'private', full_name: 'Testkund' },
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async input => {
        const url = new URL(String(input))
        expect(url.origin).toBe('http://127.0.0.1:54321')
        const table = url.pathname.split('/').at(-1)
        if (table && emptyBundleTables.has(table)) return Response.json([])
        if (table === 'gridex_portal_consumption_authority_v1') return Response.json(supplyAuthority)
        if (table === 'customer_sites') {
          // The Bundle's site list stays empty; the supply authority reads the customer's site ids.
          return Response.json(url.searchParams.get('select') === 'id,company_id,customer_id'
            ? [{ id: siteId, company_id: companyId, customer_id: customerId }] : [])
        }
        if (table !== 'normalized_metering_values') throw new Error(`Unsupported synthetic table ${table}`)
        io.queries.push(url)
        if (io.remainingSchemaFallbacks > 0) {
          io.remainingSchemaFallbacks -= 1
          return Response.json({ code: '42703', message: 'Optional projection column does not exist' }, { status: 400 })
        }
        const filterFields = new Set(['select', 'order', 'limit', 'or'])
        const filters = [...url.searchParams].filter(([field]) => !filterFields.has(field))
        const rows = io.rows.filter(row => filters.every(([field, filter]) => {
          const dot = filter.indexOf('.')
          const operator = filter.slice(0, dot)
          const value = filter.slice(dot + 1)
          if (operator === 'eq') return String(row[field]) === value
          if (operator === 'gte') return String(row[field]) >= value
          if (operator === 'lte') return String(row[field]) <= value
          throw new Error(`Unsupported synthetic filter ${operator}`)
        }) && cursorMatches(row, url.searchParams.get('or')))
        const ordering = url.searchParams.get('order')?.split(',') ?? []
        rows.sort((left, right) => {
          for (const field of ordering) {
            const [column, direction] = field.split('.')
            const order = String(left[column]).localeCompare(String(right[column]))
            if (order !== 0) return direction === 'desc' ? -order : order
          }
          return 0
        })
        const columns = url.searchParams.get('select')?.split(',') ?? []
        const limit = Number(url.searchParams.get('limit') ?? rows.length)
        return Response.json(rows.slice(0, limit).map(row =>
          Object.fromEntries(columns.filter(column => column in row).map(column => [column, row[column]])),
        ))
      },
    },
  }),
}))

import { GET as getMeteringValues } from '@/app/api/v1/customer/metering-values/route'
import { GET as getPortalBundle } from '@/app/api/v1/customer/portal-bundle/route'
import { logCustomerPortalSuccess } from '@/lib/customer-portal/externalApi'

function reading(id: number, quantity: number, start: string, end: string): Row {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    company_id: companyId, customer_id: customerId, facility_id: facility, metering_point_id: pointId,
    period_start: start, period_end: end, quantity_kwh: quantity, resolution: 'PT60M',
    status: 'stored', revision_status: 'current', created_at: latest,
  }
}

beforeEach(() => {
  vi.mocked(logCustomerPortalSuccess).mockClear()
  io.queries = []
  io.remainingSchemaFallbacks = 0
  io.rows = [
    { ...reading(12, 90, latest, to), status: 'replaced', revision_status: 'replaced' },
    reading(11, 2.25, latest, to),
    reading(10, 1.75, from, latest),
  ]
})

describe('latest revisions in Customer metering responses', () => {
  it('filters revision and scope before lookahead and advances the actual keyset cursor', async () => {
    io.rows.push(
      reading(18, 40, to, '2026-10-12T04:00:00.000Z'),
      { ...reading(17, 50, latest, to), company_id: 'foreign-company' },
      { ...reading(16, 60, latest, to), customer_id: 'foreign-customer' },
      { ...reading(15, 70, latest, to), facility_id: '735999000000004321' },
    )
    const params = new URLSearchParams({ from, to, facility_id: facility, limit: '1' })
    const path = 'https://ops.example.test/api/v1/customer/metering-values'
    const first = await getMeteringValues(new NextRequest(`${path}?${params}`))
    expect(first.status).toBe(200)
    const page1 = await first.json()
    expect(page1.data).toMatchObject([{ quantity_kwh: 2.25, period_start: latest }])
    expect(page1.page).toMatchObject({ returned: 1, has_more: true })
    expect(typeof page1.page.next_cursor).toBe('string')

    params.set('cursor', page1.page.next_cursor)
    const second = await getMeteringValues(new NextRequest(`${path}?${params}`))
    expect(second.status).toBe(200)
    const page2 = await second.json()
    expect(page2.data).toMatchObject([{ quantity_kwh: 1.75, period_start: from }])
    expect(page2.page).toMatchObject({ returned: 1, has_more: false, next_cursor: null })
    expect(io.queries).toHaveLength(2)
    for (const query of io.queries) {
      expect(query.searchParams.get('revision_status')).toBe('eq.current')
      expect(query.searchParams.get('company_id')).toBe(`eq.${companyId}`)
      expect(query.searchParams.get('customer_id')).toBe(`eq.${customerId}`)
      expect(query.searchParams.get('facility_id')).toBe(`eq.${facility}`)
      expect(query.searchParams.get('period_start')).toBe(`gte.${from}`)
      expect(query.searchParams.get('period_end')).toBe(`lte.${to}`)
      expect(query.searchParams.get('limit')).toBe('2')
    }
    expect(io.queries[1].searchParams.get('or')).toContain(`id.lt.${io.rows[1].id}`)
  })

  // API-173: the request log counts delivered rows, not the limit+1 lookahead row.
  it('logs the delivered page size rather than the lookahead fetch', async () => {
    const params = new URLSearchParams({ from, to, facility_id: facility, limit: '1' })
    const response = await getMeteringValues(new NextRequest(`https://ops.example.test/api/v1/customer/metering-values?${params}`))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toHaveLength(1)
    expect(body.page).toMatchObject({ returned: 1, has_more: true })
    expect(io.queries[0].searchParams.get('limit')).toBe('2')
    expect(vi.mocked(logCustomerPortalSuccess)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(logCustomerPortalSuccess).mock.calls[0][0]).toMatchObject({ resultCount: 1 })
  })

  // API-165: period_start is NOT NULL; read in the keyset index order and bound the cursor range.
  it('reads metering pages in the non-null keyset index order with a bounded continuation', async () => {
    const params = new URLSearchParams({ facility_id: facility, limit: '1' })
    const path = 'https://ops.example.test/api/v1/customer/metering-values'
    const first = await (await getMeteringValues(new NextRequest(`${path}?${params}`))).json()
    params.set('cursor', first.page.next_cursor)
    const second = await (await getMeteringValues(new NextRequest(`${path}?${params}`))).json()
    expect([...first.data, ...second.data].map((row: Row) => row.quantity_kwh)).toEqual([2.25, 1.75])
    for (const query of io.queries) expect(query.searchParams.get('order')).toBe('period_start.desc,id.desc')
    // The coarse bound of the customer's supply (active since 2026-10-01) precedes the cursor bound.
    expect(io.queries[0].searchParams.getAll('period_start')).toEqual(['gte.2026-09-30T22:00:00.000Z'])
    expect(io.queries[1].searchParams.getAll('period_start')).toEqual(['gte.2026-09-30T22:00:00.000Z', `lte.${latest}`])
  })

  it.each([0, 1, 2])('filters before the Portal Bundle limit through %i schema fallbacks', async fallbacks => {
    io.remainingSchemaFallbacks = fallbacks
    const response = await getPortalBundle(new NextRequest(
      'https://ops.example.test/api/v1/customer/portal-bundle?include=metering_values&metering_values_limit=1',
    ))
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.metering_values).toMatchObject([{ quantity_kwh: 2.25, period_start: latest }])
    expect(data.bundle_status.status).toBe('complete')
    expect(io.queries).toHaveLength(fallbacks + 1)
    for (const query of io.queries) {
      expect(query.searchParams.get('revision_status')).toBe('eq.current')
      expect(query.searchParams.get('company_id')).toBe(`eq.${companyId}`)
      expect(query.searchParams.get('customer_id')).toBe(`eq.${customerId}`)
      expect(query.searchParams.get('limit')).toBe('1')
    }
  })
})
