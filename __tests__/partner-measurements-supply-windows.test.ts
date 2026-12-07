// ediel-defect: D-1-PORTAL-BUNDLE
// Partner measurements are read by site but belong to the customer. Two customers
// follow each other on the same metering point of one company: the partner must
// not receive the earlier customer's consumption under the later customer's id,
// neither its own rows on the site nor rows attributed to the new owner from
// before that owner's delivery. The response keeps its shape; the paged walk keeps
// the scanned continuation, as consumption-v1 does.
// Declared ports: the Supabase REST/RPC boundary and integration API authentication.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { postgrestOr } from './helpers/postgrestOrFilter'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, rpc: [] as Array<{ name: string; args: Row }>, authorityFails: false }))

const COMPANY = '00000000-0000-4000-8000-0000000000f1'
const PREVIOUS = '00000000-0000-4000-8000-0000000000f2' // customer A, until the end of January
const CURRENT = '00000000-0000-4000-8000-0000000000f3' // customer B, from February
const PREVIOUS_SITE = '00000000-0000-4000-8000-0000000000f4'
const CURRENT_SITE = '00000000-0000-4000-8000-0000000000f5'
const POINT = '00000000-0000-4000-8000-0000000000f6' // the same point, now held by customer B

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: 'synthetic-client', company_id: COMPANY } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      db.rpc.push({ name, args })
      if (name !== 'gridex_portal_consumption_authority_v1') throw new Error(`Unexpected RPC ${name}`)
      if (db.authorityFails) return { data: null, error: { code: '57014', message: 'synthetic authority timeout' } }
      // The authority returns only the requested customer's own points and periods.
      const sites = args.p_site_ids as string[]
      const points = db.tables.metering_points.filter(point => point.company_id === args.p_company_id && sites.includes(String(point.customer_site_id)))
      const periods = db.tables.customer_supply_periods.filter(period => period.company_id === args.p_company_id
        && period.customer_id === args.p_customer_id && points.some(point => point.id === period.metering_point_id))
      return { data: { points, point_count: points.length, periods, period_count: periods.length }, error: null }
    },
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let limit = Infinity
      const rows = () => (db.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
        .toSorted((a, b) => String(a.period_start ?? '').localeCompare(String(b.period_start ?? '')) || String(a.id).localeCompare(String(b.id)))
        .slice(0, limit)
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push(row => row[k] === v); return q },
        in: (k: string, values: unknown[]) => { filters.push(row => values.includes(row[k])); return q },
        gte: (k: string, v: string) => { filters.push(row => Date.parse(String(row[k])) >= Date.parse(v)); return q },
        lt: (k: string, v: string) => { filters.push(row => Date.parse(String(row[k])) < Date.parse(v)); return q },
        or: (expression: string) => { filters.push(postgrestOr(expression)); return q },
        order: () => q,
        limit: (n: number) => { limit = n; return q },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
      }
      return q
    },
  },
}))

import { handleSimplePartnerApi } from '@/lib/partner-api/simple'
import { handlePartnerApi } from '@/lib/partner-api/core'

let sequence = 0
function reading(customerId: string, start: string, quantity: number): Row {
  const end = new Date(Date.parse(start) + 3_600_000).toISOString()
  return {
    id: `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`, company_id: COMPANY, customer_id: customerId,
    customer_site_id: CURRENT_SITE, metering_point_id: POINT, period_start: start, period_end: end,
    resolution: '1h', revision_status: 'current', direction: 'consumption', quantity_kwh: quantity, unit: 'kWh', quality_status: 'measured',
  }
}

beforeEach(() => {
  db.rpc = []
  db.authorityFails = false
  db.tables = {
    customers: [
      { id: PREVIOUS, company_id: COMPANY, customer_reference: 'customer_previous', customer_type: 'private' },
      { id: CURRENT, company_id: COMPANY, customer_reference: 'customer_current', customer_type: 'private' },
    ],
    customer_sites: [
      { id: PREVIOUS_SITE, company_id: COMPANY, customer_id: PREVIOUS, facility_reference: 'facility_previous', site_type: 'consumption' },
      { id: CURRENT_SITE, company_id: COMPANY, customer_id: CURRENT, facility_reference: 'facility_current', site_type: 'consumption' },
    ],
    metering_points: [{ id: POINT, company_id: COMPANY, customer_id: CURRENT, site_id: CURRENT_SITE, customer_site_id: CURRENT_SITE, status: 'active' }],
    customer_supply_periods: [
      { id: '00000000-0000-4000-8000-0000000000f7', company_id: COMPANY, customer_id: PREVIOUS, metering_point_id: POINT, status: 'ended',
        actual_start_date: '2025-06-01', actual_end_date: '2026-01-31', end_date: null, market_start_at: '2025-05-31T22:00:00Z', market_end_at: null },
      { id: '00000000-0000-4000-8000-0000000000f8', company_id: COMPANY, customer_id: CURRENT, metering_point_id: POINT, status: 'active',
        actual_start_date: '2026-02-01', actual_end_date: null, end_date: null, market_start_at: '2026-01-31T23:00:00Z', market_end_at: null },
    ],
    normalized_metering_values: [
      reading(PREVIOUS, '2026-01-15T10:00:00.000Z', 15), // the previous customer's row left on the site
      reading(CURRENT, '2026-01-20T10:00:00.000Z', 20), // the previous customer's consumption attributed to the new owner
      reading(CURRENT, '2026-02-10T10:00:00.000Z', 210), // the current customer's own delivery
      reading(PREVIOUS, '2026-02-10T12:00:00.000Z', 99), // a stale row of the previous customer inside the new delivery
      reading(CURRENT, '2026-02-11T10:00:00.000Z', 211),
    ],
  }
})

const range = 'from_date=2026-01-01&to_date=2026-02-28&resolution=1h'
async function simple(query = range) {
  const path = ['customer', 'customer_current', 'site', 'facility_current', 'measurement']
  return (await handleSimplePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}?${query}`), 'GET', path))!
}

describe('Partner measurements of two customers in sequence on one point', () => {
  it('returns only the current customer\'s delivery, in the unchanged shape', async () => {
    const response = await simple()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(Object.keys(body).sort()).toEqual(['measurements', 'site_id'])
    expect(body.site_id).toBe('facility_current')
    expect(body.measurements.map((row: Row) => [row.timestamp, row.value])).toEqual([
      ['2026-02-10T10:00:00.000Z', 210],
      ['2026-02-11T10:00:00.000Z', 211],
    ])
    expect(Object.keys(body.measurements[0]).sort()).toEqual(['series_id', 'timestamp', 'type', 'unit', 'value'])
    expect(JSON.stringify(body)).not.toMatch(new RegExp([PREVIOUS, CURRENT, POINT, CURRENT_SITE].join('|')))
    expect(db.rpc).toEqual([{ name: 'gridex_portal_consumption_authority_v1', args: { p_company_id: COMPANY, p_customer_id: CURRENT, p_site_ids: [CURRENT_SITE] } }])
  })

  it('keeps the scanned continuation on a paged walk and returns the same rows', async () => {
    const seen: Row[] = []
    let cursor: string | null = null
    const continuations: Array<string | null> = []
    for (let page = 0; page < 10; page += 1) {
      const response = await simple(`${range}&page_size=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(Object.keys(body).sort()).toEqual(['measurements', 'next_cursor', 'site_id'])
      seen.push(...body.measurements)
      continuations.push(body.next_cursor)
      cursor = body.next_cursor
      if (!cursor) break
    }
    // The supply bound keeps January out of the read. The three scanned February rows give three
    // continuations and a final empty page, also where the scanned row of the previous customer was removed.
    expect(continuations.map(Boolean)).toEqual([true, true, true, false])
    expect(seen.map(row => row.value)).toEqual([210, 211])
  })

  it('the legacy site path returns only the current customer\'s delivery', async () => {
    const path = ['sites', 'facility_current', 'measurements']
    const response = (await handlePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}?${range}`), 'GET', path))!
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.measurements.map((row: Row) => [row.timestamp, row.value])).toEqual([
      ['2026-02-10T10:00:00.000Z', 210],
      ['2026-02-11T10:00:00.000Z', 211],
    ])
  })

  it('fails the read rather than returning unfiltered rows when the authority is unavailable', async () => {
    db.authorityFails = true
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await simple()
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(await response.text()).not.toContain('"measurements"')
  })
})
