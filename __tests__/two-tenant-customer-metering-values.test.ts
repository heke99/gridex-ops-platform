// Two-tenant matrix CUS-12: GET /api/v1/customer/metering-values for a portal
// customer of company B. The synthetic PostgREST store holds metering values of
// a company A customer in the same hours and of a point with the same facility
// id; the response lists only B's own values and never an A row. The store
// fake and the supply-authority RPC follow portal-metering-supply-windows.test.ts.
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ valueQueries: [] as URL[] }))

const companyA = '12120000-0000-4000-8000-00000000000a'
const companyB = '12120000-0000-4000-8000-00000000000b'
const customerA = '12120000-0000-4000-8000-0000000000a1'
const customerB = '12120000-0000-4000-8000-0000000000b1'
const siteA = '12120000-0000-4000-8000-0000000000a2'
const siteB = '12120000-0000-4000-8000-0000000000b2'
const pointA = '12120000-0000-4000-8000-0000000000a3'
const pointB = '12120000-0000-4000-8000-0000000000b3'
const facility = '735999000000000017'
// Keep random UUID digits from matching the forbidden quantities in the raw response.
const requestId = '12120000-0000-4000-8000-0000000000b4'

const sites = [
  { id: siteA, company_id: companyA, customer_id: customerA, facility_id: facility, created_at: '2026-01-01T00:00:00+00:00' },
  { id: siteB, company_id: companyB, customer_id: customerB, facility_id: facility, created_at: '2026-01-01T00:00:00+00:00' },
]
const pointOf = (company: string, customer: string, site: string, point: string) => ({
  id: point, company_id: company, customer_id: customer, site_id: site, customer_site_id: site, metering_point_id: facility,
  site_facility_id: facility, status: 'active',
})
const periodOf = (n: number, company: string, customer: string, point: string) => ({
  id: `12120000-0000-4000-8000-0000000000d${n}`, company_id: company, customer_id: customer, metering_point_id: point, status: 'active',
  actual_start_date: '2026-01-01', actual_end_date: null, end_date: null, market_start_at: '2025-12-31T23:00:00+00:00', market_end_at: null,
  market_state_version: 1,
})
const authority: Record<string, { points: Row[]; periods: Row[] }> = {
  [companyA]: { points: [pointOf(companyA, customerA, siteA, pointA)], periods: [periodOf(1, companyA, customerA, pointA)] },
  [companyB]: { points: [pointOf(companyB, customerB, siteB, pointB)], periods: [periodOf(2, companyB, customerB, pointB)] },
}

function value(n: number, company: string, customer: string, point: string, quantity: number): Row {
  return {
    id: `12120000-0000-4000-8000-${String(n).padStart(12, '0')}`, company_id: company, customer_id: customer, metering_point_id: point,
    facility_id: facility, period_start: '2026-06-10T10:00:00+00:00', period_end: '2026-06-10T11:00:00+00:00', quantity_kwh: quantity,
    resolution: 'PT60M', status: 'stored', revision_status: 'current', direction: 'consumption', created_at: '2026-06-10T11:00:00+00:00',
  }
}
const values = [
  value(3, companyA, customerA, pointA, 777),
  value(2, companyB, customerB, pointB, 42),
  value(1, companyA, customerA, pointA, 888),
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
  currentIntegrationApiResponseContext: () => ({ requestId }),
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  logCustomerPortalSuccess: vi.fn(),
  requireCustomerPortalApiContext: async () => ({
    ok: true,
    client: { id: 'client-of-b', company_id: companyB },
    identity: {
      id: 'identity-of-b', customer_id: customerB, external_customer_id: 'synthetic-subject-b', customer_number: 'synthetic-b',
      provider: 'synthetic-provider', customer: { id: customerB, status: 'active', customer_type: 'private', full_name: 'Testkund B' },
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const [kind, name] = url.pathname.split('/').slice(-2)
        if (kind === 'rpc') {
          if (name !== 'gridex_portal_consumption_authority_v1') throw new Error(`Unsupported synthetic RPC ${name}`)
          const body = JSON.parse(String(init?.body ?? '{}')) as Row
          const scoped = authority[String(body.p_company_id)]
          const points = scoped.points.filter(point => point.customer_id === body.p_customer_id)
          const periods = scoped.periods.filter(period => period.customer_id === body.p_customer_id)
          return Response.json({ points, point_count: points.length, periods, period_count: periods.length })
        }
        if (name === 'normalized_metering_values') {
          io.valueQueries.push(url)
          return Response.json(project(values, url).slice(0, Number(url.searchParams.get('limit') ?? values.length)))
        }
        if (name === 'customer_sites') return Response.json(project(sites, url))
        throw new Error(`Unsupported synthetic table ${name}`)
      },
    },
  }),
}))

let GET: typeof import('@/app/api/v1/customer/metering-values/route').GET
beforeAll(async () => {
  ({ GET } = await import('@/app/api/v1/customer/metering-values/route'))
}, 120_000)

describe('CUS-12 customer metering-values', () => {
  it('lists only the company B customer values, never the company A rows in the same hour and facility', async () => {
    const response = await GET(new NextRequest(`https://ops.example.test/api/v1/customer/metering-values?limit=10&facility_id=${facility}`))
    expect(response.status).toBe(200)
    const raw = await response.text()
    const body = JSON.parse(raw)
    expect(body.request_id).toBe(requestId)
    expect(body.data.map((row: Row) => row.quantity_kwh)).toEqual([42])
    expect(raw).not.toMatch(new RegExp([companyA, customerA, siteA, pointA, '777', '888'].join('|')))
    for (const query of io.valueQueries) {
      expect(query.searchParams.get('company_id')).toBe(`eq.${companyB}`)
      expect(query.searchParams.get('customer_id')).toBe(`eq.${customerB}`)
    }
  })
})
