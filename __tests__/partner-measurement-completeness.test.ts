/* eslint-disable @typescript-eslint/no-explicit-any -- paged PostgREST test port */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PGlite } from '@electric-sql/pglite'
import { GET as getPartnerRequest } from '@/app/api/partner/v1/[[...path]]/route'
import { sortRows } from './helpers/postgrestOrFilter'

type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  rows: [] as Row[], cap: 1000, pages: [] as number[], failOffset: -1, repeat: false, databaseOrdered: false,
  live: false, lookups: [] as string[], rangeOffsets: [] as number[], afterPage: null as null | ((page: number) => void),
  timestamps: new WeakMap<Row, Map<string, { raw: string; parsed: number }>>(),
  requestRows: new Map<string, Row[]>(),
}))

function rowTimestamp(row: Row, column: string): number {
  const raw = String(row[column])
  let columns = state.timestamps.get(row)
  const cached = columns?.get(column)
  if (cached?.raw === raw) return cached.parsed
  if (!columns) {
    columns = new Map()
    state.timestamps.set(row, columns)
  }
  const parsed = Date.parse(raw)
  columns.set(column, { raw, parsed })
  return parsed
}
// Microsecond-precise instant for keyset comparison (Date.parse alone keeps milliseconds only).
function micros(raw: string): number {
  const sub = /\.\d{3}(\d{1,3})(?=Z$|[+-]\d{2}:?\d{2}$)/i.exec(raw)?.[1].padEnd(3, '0') ?? '0'
  return Date.parse(raw) * 1000 + Number(sub)
}
// Strict `(period_start, id) > key` predicate parsed from the PostgREST keyset filter the route sends.
function keysetAfter(filter: string): (row: Row) => boolean {
  const match = /^period_start\.gt\."([^"]+)",and\(period_start\.eq\."\1",id\.gt\.([0-9a-f-]{36})\)$/.exec(filter)
  if (!match) throw new Error(`unexpected keyset filter ${filter}`)
  const time = micros(match[1]), id = match[2]
  return row => micros(String(row.period_start)) > time || (micros(String(row.period_start)) === time && String(row.id) > id)
}
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: 'client_synthetic', company_id: 'company_synthetic' } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  async rpc(name: string) {
    if (name !== 'gridex_portal_consumption_authority_v1') throw new Error(`Unexpected RPC ${name}`)
    // Measurements are shown inside the site customer's confirmed delivery on its point.
    const { activeSupplyAuthority } = await import('./helpers/supplyAuthorityFixture')
    return { data: activeSupplyAuthority({ companyId: 'company_synthetic', customerId: 'customer_internal', siteId: 'site_internal', pointIds: ['point_internal'] }), error: null }
  },
  from(table: string) {
    // The supply-window read of the site customer; it is not a measurement page.
    let supplyRead = false
    const filters: Array<(row: Row) => boolean> = []
    const filterKeys: unknown[][] = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let offset = 0, limit = Infinity, after: ((row: Row) => boolean) | null = null
    const q: any = {
      select: (columns?: string) => { supplyRead = table === 'customer_sites' && columns === 'id,company_id,customer_id'; return q },
      eq: (k: string, v: unknown) => { filterKeys.push(['eq', k, v]); filters.push(r => r[k] === v); return q },
      in: (k: string, vs: unknown[]) => { filterKeys.push(['in', k, vs]); filters.push(r => vs.includes(r[k])); return q },
      gte: (k: string, v: string) => { filterKeys.push(['gte', k, v]); const boundary = Date.parse(v); filters.push(r => rowTimestamp(r, k) >= boundary); return q },
      lt: (k: string, v: string) => { filterKeys.push(['lt', k, v]); const boundary = Date.parse(v); filters.push(r => rowTimestamp(r, k) < boundary); return q },
      or: (filter: string) => { after = keysetAfter(filter); return q },
      order: (column: string, options: { ascending: boolean }) => { orders.push({ column, ascending: options.ascending }); return q },
      limit: (n: number) => { limit = n; return q },
      range: (from: number, to: number) => { state.rangeOffsets.push(from); offset = from; limit = to - from + 1; return q },
      async maybeSingle() {
        state.lookups.push(table)
        const customer = { id: 'customer_internal', company_id: 'company_synthetic', customer_reference: 'customer_public' }
        const row = table === 'customers' ? customer : { id: 'site_internal', company_id: 'company_synthetic', customer_id: customer.id, facility_reference: 'site_public', site_type: 'consumption' }
        return { data: filters.every(f => f(row)) ? row : null, error: null }
      },
      then(resolve: (v: unknown) => unknown) {
        if (supplyRead) {
          const site = { id: 'site_internal', company_id: 'company_synthetic', customer_id: 'customer_internal' }
          return Promise.resolve({ data: filters.every(f => f(site)) ? [site] : [], error: null }).then(resolve)
        }
        const key = JSON.stringify([table, filterKeys, orders])
        let rows = state.requestRows.get(key)
        if (rows === undefined) {
          const filtered = state.rows.filter(r => filters.every(f => f(r)))
          rows = state.databaseOrdered ? filtered : sortRows(filtered, orders)
          if (!state.live) state.requestRows.set(key, rows)
        }
        // Position the keyset continuation resolves to, recorded like the former offset.
        if (after) { const index = rows.findIndex(after); offset = index < 0 ? rows.length : index }
        state.pages.push(offset)
        state.afterPage?.(state.pages.length)
        if (offset === state.failOffset) return Promise.resolve({ data: null, error: { code: '08006', message: 'synthetic page outage' } }).then(resolve)
        const start = state.repeat ? 0 : offset
        return Promise.resolve({ data: rows.slice(start, start + Math.min(limit, state.cap)), error: null }).then(resolve)
      },
    }
    return q
  },
} }))
import { handleSimplePartnerApi } from '@/lib/partner-api/simple'
import { handlePartnerApi } from '@/lib/partner-api/core'

beforeEach(() => { state.rows = []; state.cap = 1000; state.pages = []; state.failOffset = -1; state.repeat = false; state.databaseOrdered = false; state.live = false; state.lookups = []; state.rangeOffsets = []; state.afterPage = null; state.timestamps = new WeakMap(); state.requestRows = new Map(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
function reading(i: number, extra: Row = {}): Row & { id: string; period_start: string } {
  return { id: `e0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, company_id: 'company_synthetic', customer_id: 'customer_internal', customer_site_id: 'site_internal', metering_point_id: 'point_internal', period_start: new Date(Date.UTC(2026, 0, 1) + Math.floor(i / 2) * 900000).toISOString(), period_end: new Date(Date.UTC(2026, 0, 1) + (Math.floor(i / 2) + 1) * 900000).toISOString(), resolution: '15m', revision_status: 'current', quantity_kwh: i + 1, direction: i % 2 ? 'production' : 'consumption', unit: 'kWh', ...extra }
}
async function read(legacy = false, mounted = false, query = 'from_date=2026-01-01&to_date=2026-12-31&resolution=15m') {
  state.requestRows = new Map()
  const path = legacy ? ['sites', 'site_public', 'measurements'] : ['customer', 'customer_public', 'site', 'site_public', 'measurement']
  const request = new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}?${query}`)
  if (mounted) return getPartnerRequest(request, { params: Promise.resolve({ path }) })
  return (legacy ? handlePartnerApi(request, 'GET', path) : handleSimplePartnerApi(request, 'GET', path))
}
describe('Partner measurements return the complete supported range', () => {
  it.each([false, true])('reads 1100 rows across the backend cap (legacy=%s)', async legacy => {
    state.rows = Array.from({ length: 1100 }, (_, i) => reading(i))
    const r = (await read(legacy))!
    expect(r.status).toBe(200)
    const body = await r.json(), measurements = legacy ? body.data.measurements : body.measurements
    expect(measurements).toHaveLength(1100)
    expect(measurements.at(-1).value).toBe(1100)
    expect(state.pages).toEqual([0, 1000, 1100])
    expect(measurements[0]).not.toHaveProperty('id')
  })
  it('continues after short pages when the backend cap is smaller than the requested page', async () => {
    state.cap = 137
    state.rows = Array.from({ length: 300 }, (_, i) => reading(i))
    const r = (await read())!
    expect(r.status).toBe(200)
    expect((await r.json()).measurements).toHaveLength(300)
    expect(state.pages).toEqual([0, 137, 274, 300])
  })
  it.each([false, true])('preserves PostgreSQL microsecond order across pages in the mounted route (legacy=%s)', async legacy => {
    const postgres = new PGlite()
    const earlier = 'ef000000-0000-4000-8000-000000000002'
    const later = 'ef000000-0000-4000-8000-000000000001'
    try {
      const result = await postgres.query<{ id: string; period_start: string }>(`
        select t.id::text, to_json(t.period_start) #>> '{}' as period_start
        from (values ($1::uuid, $2::timestamptz), ($3::uuid, $4::timestamptz)) t(id, period_start)
        order by t.period_start, t.id
      `, [later, '2026-01-01T00:00:00.000002Z', earlier, '2026-01-01T00:00:00.000001Z'])
      expect(result.rows.map(row => row.id)).toEqual([earlier, later])
      expect(Date.parse(result.rows[0].period_start)).toBe(Date.parse(result.rows[1].period_start))
      state.rows = result.rows.map((row, index) => reading(index, row))
      state.databaseOrdered = true
      state.cap = 1

      const response = (await read(legacy, true))!

      expect(response.status).toBe(200)
      const body = await response.json()
      const measurements = legacy ? body.data.measurements : body.measurements
      expect(measurements.map((row: Row) => row.timestamp)).toEqual(result.rows.map(row => row.period_start))
      expect(state.pages).toEqual([0, 1, 2])
    } finally {
      await postgres.close()
    }
  }, 30_000)
  it('includes more than the old 40000 cap without changing the public DTO', async () => {
    state.rows = Array.from({ length: 41000 }, (_, i) => reading(i))
    const r = (await read())!
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(Object.keys(body)).toEqual(['site_id', 'measurements'])
    expect(body.measurements).toHaveLength(41000)
    expect(body.measurements.at(-1).value).toBe(41000)
  })
  it('filters foreign tenants, sites, historical revisions and net series before paging', async () => {
    state.cap = 1
    state.rows = [reading(0, { company_id: 'foreign' }), reading(1, { customer_site_id: 'foreign' }), reading(2, { revision_status: 'replaced' }), reading(3, { direction: 'net_consumption' }), reading(4), reading(5)]
    const r = (await read())!
    expect(r.status).toBe(200)
    expect((await r.json()).measurements.map((r: Row) => r.value)).toEqual([5, 6])
  })
  it.each([false, true])('keeps the Swedish date range inclusive at its start and exclusive at its end (legacy=%s)', async legacy => {
    state.cap = 1
    state.rows = [
      reading(0, { period_start: '2025-12-31T22:45:00.000Z', period_end: '2025-12-31T23:00:00.000Z' }),
      reading(1, { period_start: '2025-12-31T23:00:00.000Z', period_end: '2025-12-31T23:15:00.000Z' }),
      reading(2, { period_start: '2026-12-31T22:45:00.000Z', period_end: '2026-12-31T23:00:00.000Z' }),
      reading(3, { period_start: '2026-12-31T23:00:00.000Z', period_end: '2026-12-31T23:15:00.000Z' }),
      reading(4, { period_start: 'invalid-timestamp' }),
    ]
    const response = (await read(legacy))!
    expect(response.status).toBe(200)
    const body = await response.json()
    expect((legacy ? body.data.measurements : body.measurements).map((row: Row) => row.value)).toEqual([2, 3])
    expect(state.pages).toEqual([0, 1, 2])
  })
  it('rechecks date scope when a source timestamp changes without replacing the row or array', async () => {
    const row = reading(0)
    state.rows = [row]
    const first = (await read())!
    expect(first.status).toBe(200)
    expect((await first.json()).measurements).toHaveLength(1)
    row.period_start = '2027-01-01T00:00:00.000Z'
    const outside = (await read())!
    expect(outside.status).toBe(200)
    expect((await outside.json()).measurements).toEqual([])
    // normalized_metering_values_period_check keeps period_end after period_start.
    row.period_start = '2026-01-02T00:00:00.000Z'
    row.period_end = '2026-01-02T00:15:00.000Z'
    const returned = (await read())!
    expect(returned.status).toBe(200)
    expect((await returned.json()).measurements.map((row: Row) => row.value)).toEqual([1])
  })
  it('fails the whole response when a later page fails instead of returning partial data', async () => {
    state.rows = Array.from({ length: 1100 }, (_, i) => reading(i)); state.failOffset = 1000
    const r = (await read())!
    expect(r.status).toBe(503)
    const body = await r.json()
    expect(body.error.code).toBe('measurement_read_incomplete')
    expect(body).not.toHaveProperty('measurements')
  })
  // masterplan-free regression: API-108, API-112
  it.each([false, true])('continues from the last (period_start, id) key instead of an offset (legacy=%s)', async legacy => {
    state.cap = 137
    state.rows = Array.from({ length: 300 }, (_, i) => reading(i))
    const response = (await read(legacy))!
    expect(response.status).toBe(200)
    expect(state.rangeOffsets).toEqual([])
    expect(state.pages).toEqual([0, 137, 274, 300])
  })
  it.each([false, true])('does not skip a remaining row when an already read row disappears between pages (legacy=%s)', async legacy => {
    state.cap = 1
    state.live = true
    state.rows = [reading(0), reading(1), reading(2)]
    state.afterPage = page => { if (page === 1) state.rows = state.rows.slice(1) }
    const response = (await read(legacy))!
    expect(response.status).toBe(200)
    const body = await response.json()
    expect((legacy ? body.data.measurements : body.measurements).map((row: Row) => row.value)).toEqual([1, 2, 3])
  })
  // API-107: query validation runs after authentication but before customer/site lookups.
  it.each([
    [false, 'from_date=2026-02-01&to_date=2026-01-01&resolution=15m', 'measurement_range_invalid'],
    [true, 'from_date=2026-02-01&to_date=2026-01-01&resolution=15m', 'measurement_range_invalid'],
    [false, 'from_date=2026-01-01&to_date=2026-01-02&resolution=5m', 'resolution_invalid'],
    [true, 'from_date=bad&to_date=2026-01-02&resolution=1h', undefined],
  ])('rejects invalid ranges before resource lookups (legacy=%s, %s)', async (legacy, query, code) => {
    const response = (await read(legacy, false, query))!
    expect(response.status).toBe(422)
    const body = await response.json()
    if (code) expect(JSON.stringify(body)).toContain(code)
    expect(state.lookups).toEqual([])
    expect(state.pages).toEqual([])
  })
  it('rejects a backend that repeats a page without progress', async () => {
    state.rows = [reading(0), reading(1)]; state.cap = 1; state.repeat = true
    const r = (await read())!
    expect(r.status).toBe(503)
    expect((await r.json()).error.code).toBe('measurement_read_incomplete')
    expect(state.pages).toHaveLength(2)
  })
})

describe('Partner measurement paging safety bounds', () => {
  it('rejects a backwards microsecond step even when UUID order increases', async () => {
    const { readCompletePartnerMeasurements } = await import('@/lib/partner-api/measurementRead')
    const rows = [
      reading(0, { period_start: '2026-01-01T00:00:00.000002Z' }),
      reading(1, { period_start: '2026-01-01T00:00:00.000001Z' }),
    ]
    await expect(readCompletePartnerMeasurements(async after => { const at = rows.findIndex(r => r.id === after?.id) + 1; return { data: rows.slice(at, at + 1), error: null } }))
      .rejects.toMatchObject({ status: 503, code: 'measurement_read_incomplete' })
  })

  it('uses UUIDs for the tie when offset and fractional formatting express the same instant', async () => {
    const { readCompletePartnerMeasurements } = await import('@/lib/partner-api/measurementRead')
    const rows = [
      reading(0, { period_start: '2026-01-01T01:00:00.123450+01:00' }),
      reading(1, { period_start: '2026-01-01T00:00:00.12345Z' }),
    ]
    const readRows = () => readCompletePartnerMeasurements(async after => { const at = rows.findIndex(r => r.id === after?.id) + 1; return { data: rows.slice(at, at + 1), error: null } })
    await expect(readRows()).resolves.toEqual(rows)
    rows.reverse()
    await expect(readRows()).rejects.toMatchObject({ status: 503, code: 'measurement_read_incomplete' })
  })

  it('fails honestly when the finite row safety bound is exceeded', async () => {
    const { readCompletePartnerMeasurements } = await import('@/lib/partner-api/measurementRead')
    await expect(readCompletePartnerMeasurements(async (after, size) => {
      const offset = after ? Number(after.id.slice(-12)) : 0
      return { data: Array.from({ length: Math.min(size, 150001 - offset) }, (_, index) => reading(offset + index)), error: null }
    })).rejects.toMatchObject({ status: 503, code: 'measurement_read_incomplete' })
  })
  it('bounds the number of pages even when a backend returns only one row per page', async () => {
    const { readCompletePartnerMeasurements } = await import('@/lib/partner-api/measurementRead')
    let calls = 0
    await expect(readCompletePartnerMeasurements(async after => { calls += 1; return { data: [reading(after ? Number(after.id.slice(-12)) : 0)], error: null } })).rejects.toMatchObject({ status: 503, code: 'measurement_read_incomplete' })
    expect(calls).toBe(2000)
  })
})

// API-109: optional client pagination of the simple measurement route.
describe('Partner measurement client pagination', () => {
  async function page(query: string, legacy = false) {
    const response = (await read(legacy, false, `from_date=2026-01-01&to_date=2026-12-31&resolution=15m&${query}`))!
    return { response, body: await response.json() }
  }
  it('without page_size or cursor returns the unchanged complete response', async () => {
    state.rows = Array.from({ length: 30 }, (_, i) => reading(i))
    const { response, body } = await page('')
    expect(response.status).toBe(200)
    expect(Object.keys(body)).toEqual(['site_id', 'measurements'])
    expect(response.headers.get('X-Gridex-Next-Cursor')).toBeNull()
  })
  it('walks all rows page by page with an opaque cursor and ends with an empty page', async () => {
    state.rows = Array.from({ length: 25 }, (_, i) => reading(i))
    const values: number[] = []
    let cursor: string | null = null
    let requests = 0
    do {
      const { response, body } = await page(`page_size=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      requests += 1
      expect(response.status).toBe(200)
      expect(body.measurements.length).toBeLessThanOrEqual(10)
      values.push(...body.measurements.map((row: Row) => row.value))
      cursor = body.next_cursor
      expect(response.headers.get('X-Gridex-Next-Cursor')).toBe(cursor)
      if (cursor) expect(cursor).not.toMatch(/e0000000|2026-/)
    } while (cursor && requests < 10)
    expect(values).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    expect(requests).toBe(4)
    expect(state.rangeOffsets).toEqual([])
  })
  it('rejects a cursor reused for another date range, resolution or a tampered value', async () => {
    state.rows = Array.from({ length: 5 }, (_, i) => reading(i))
    const { body } = await page('page_size=2')
    const cursor = encodeURIComponent(body.next_cursor)
    const otherRange = (await read(false, false, `from_date=2026-01-01&to_date=2026-06-30&resolution=15m&page_size=2&cursor=${cursor}`))!
    expect(otherRange.status).toBe(400)
    expect((await otherRange.json()).error.code).toBe('invalid_cursor')
    const otherResolution = (await read(false, false, `from_date=2026-01-01&to_date=2026-12-31&resolution=1h&page_size=2&cursor=${cursor}`))!
    expect(otherResolution.status).toBe(400)
    // A fixed replacement could equal the randomly generated suffix.
    expect(cursor.length).toBeGreaterThan(2)
    const changed = cursor.slice(0, -2) + (cursor.at(-2) === 'A' ? 'BA' : 'AA')
    expect(changed).not.toBe(cursor)
    const tampered = (await read(false, false, `from_date=2026-01-01&to_date=2026-12-31&resolution=15m&page_size=2&cursor=${changed}`))!
    expect(tampered.status).toBe(400)
    expect((await tampered.json()).error.code).toBe('invalid_cursor')
  })
  it.each(['0', '1001', 'abc', '2.5'])('rejects page_size=%s before resource lookups', async size => {
    const { response, body } = await page(`page_size=${size}`)
    expect(response.status).toBe(422)
    expect(body.error.code).toBe('page_size_invalid')
    expect(state.lookups).toEqual([])
  })
  it('documents page_size, cursor and next_cursor in the served OpenAPI', async () => {
    const { partnerOpenApi } = await import('@/lib/partner-api/openApi')
    const operation = partnerOpenApi.paths['/customer/{customer_id}/site/{site_id}/measurement'].get as unknown as { parameters: ReadonlyArray<{ name?: string }>; description: string }
    expect(operation.parameters.map(p => p.name)).toEqual(expect.arrayContaining(['page_size', 'cursor']))
    expect(operation.description).toMatch(/next_cursor/)
    const schema = partnerOpenApi.components.schemas.MeasurementResponse as { properties: Record<string, unknown>; required: readonly string[] }
    expect(schema.properties).toHaveProperty('next_cursor')
    expect(schema.required).not.toContain('next_cursor')
  })
})
