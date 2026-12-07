// ediel-defect: D-1-PORTAL-BUNDLE
// Portal Bundle lists metering values only inside the customer's confirmed
// supply windows, the same rule as consumption-v1. Values that are stored under
// the customer but fall before, between or outside its deliveries are not shown.
// Declared ports: the Supabase REST/RPC boundary and the retention check.
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rpc: [] as Array<{ name: string; body: Row }>, valueQueries: [] as URL[] }))

const companyId = '00000000-0000-4000-8000-0000000000c1'
const customerId = '00000000-0000-4000-8000-0000000000c2'
const siteId = '00000000-0000-4000-8000-0000000000c3'
const pointId = '00000000-0000-4000-8000-0000000000c4'
const otherPointId = '00000000-0000-4000-8000-0000000000c5'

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

function project(rows: Row[], url: URL): Row[] {
  const columns = url.searchParams.get('select')?.split(',') ?? []
  return rows.filter(row => [...url.searchParams].every(([field, filter]) => {
    if (['select', 'order', 'limit'].includes(field)) return true
    if (!filter.startsWith('eq.')) throw new Error(`Unsupported synthetic filter ${field}=${filter}`)
    return String(row[field]) === filter.slice(3)
  })).map(row => Object.fromEntries(columns.filter(column => column in row).map(column => [column, row[column]])))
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
          expect(body).toEqual({ p_company_id: companyId, p_customer_id: customerId, p_site_ids: [siteId] })
          return Response.json({ points: [point], point_count: 1, periods, period_count: periods.length })
        }
        if (name === 'normalized_metering_values') {
          io.valueQueries.push(url)
          const limit = Number(url.searchParams.get('limit') ?? values.length)
          return Response.json(project(values.filter(row => row.revision_status === 'current'), url).slice(0, limit))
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

beforeEach(() => {
  io.rpc = []
  io.valueQueries = []
})

describe('Portal Bundle metering values and supply windows', () => {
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
})
