// ops-api-review: F13, F14
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { compileSchema } from './helpers/miniJsonSchema'
import { postgrestOr } from './helpers/postgrestOrFilter'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], limits: [] as number[], company: 'company_synthetic' }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: 'client_synthetic', company_id: m.company } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    async rpc(name: string) {
      if (name !== 'gridex_portal_consumption_authority_v1') throw new Error(`Unexpected RPC ${name}`)
      // Measurements are shown inside the site customer's confirmed deliveries on its points.
      const { activeSupplyAuthority } = await import('./helpers/supplyAuthorityFixture')
      return { data: activeSupplyAuthority({ companyId: 'company_synthetic', customerId: 'customer_internal', siteId: 'site_internal',
        pointIds: ['point_internal', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002'] }), error: null }
    },
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let limit = Infinity
      let offset = 0
      const customer = { id: 'customer_internal', company_id: 'company_synthetic', customer_reference: 'customer_public', customer_type: 'private' }
      const site = { id: 'site_internal', company_id: 'company_synthetic', customer_id: 'customer_internal', facility_reference: 'site_public', site_type: 'consumption' }
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return b },
        in: (k: string, values: unknown[]) => { filters.push((row) => values.includes(row[k])); return b },
        gte: (k: string, v: string) => { filters.push((row) => new Date(String(row[k])) >= new Date(v)); return b },
        lte: (k: string, v: string) => { filters.push((row) => String(row[k]) <= v); return b },
        lt: (k: string, v: string) => { filters.push((row) => new Date(String(row[k])) < new Date(v)); return b },
        or: (e: string) => { filters.push(postgrestOr(e)); return b },
        order: () => b,
        limit: (n: number) => { limit = n; m.limits.push(n); return b },
        range: (from: number, to: number) => { offset = from; limit = to - from + 1; return b },
        async maybeSingle() {
          const row = table === 'customers' ? customer : site
          return { error: null, data: filters.every((f) => f(row)) ? row : null }
        },
        // Filters run before the limit, as in the database.
        then: (resolve: (v: unknown) => unknown) => resolve({ error: null, data: (table === 'customer_sites' ? [site] : m.rows).filter((row) => filters.every((f) => f(row))).slice(offset, offset + limit) }),
      }
      return b
    },
  },
}))
import { handleSimplePartnerApi } from '@/lib/partner-api/simple'
import { partnerOpenApi } from '@/lib/partner-api/openApi'

const schemas = JSON.parse(JSON.stringify(partnerOpenApi.components.schemas).replaceAll('#/components/schemas/', '#/$defs/'))
const validate = compileSchema({ $defs: schemas }, { $ref: '#/$defs/MeasurementResponse' })

beforeEach(() => { m.rows = []; m.limits = []; m.company = 'company_synthetic' })

async function measurements() {
  const path = ['customer', 'customer_public', 'site', 'site_public', 'measurement']
  const r = await handleSimplePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}?from_date=2026-01-01&to_date=2026-01-01`), 'GET', path)
  expect(r!.status).toBe(200)
  return r!.json()
}
let readingSequence = 0
function reading(hour: number, status: string, quantityKwh: number, unit = 'kWh', direction = 'consumption', extra: Row = {}): Row {
  const start = new Date(Date.UTC(2026, 0, 1, hour)).toISOString()
  const end = new Date(Date.UTC(2026, 0, 1, hour + 1)).toISOString()
  return { id: `e0000000-0000-4000-8000-${String(++readingSequence).padStart(12, '0')}`, company_id: 'company_synthetic', customer_id: 'customer_internal', customer_site_id: 'site_internal', metering_point_id: 'point_internal', period_start: start, period_end: end, resolution: '1h', revision_status: status, quantity_kwh: quantityKwh, unit, direction, ...extra }
}

describe('F13 Partner measurements return only the current revision', () => {
  it('a corrected interval appears once with the current value', async () => {
    m.rows = [reading(0, 'replaced', 10), reading(0, 'current', 12), reading(1, 'void', 5), reading(2, 'superseded', 7), reading(2, 'current', 8)]
    const body = await measurements()
    expect(body.measurements.map((x: { value: number }) => x.value)).toEqual([12, 8])
    expect(validate(body)).toBe(true)
  })

  it('historical revisions are filtered before the row limit (cannot crowd out current rows)', async () => {
    m.rows = [...Array.from({ length: 40_000 }, () => reading(0, 'replaced', 1)), reading(0, 'current', 2)]
    const body = await measurements()
    expect(body.measurements).toEqual([expect.objectContaining({ value: 2 })])
  })

  it('other tenant rows are never returned', async () => {
    m.rows = [reading(0, 'current', 1, 'kWh', 'consumption', { company_id: 'company_other' }), reading(1, 'current', 2)]
    expect((await measurements()).measurements.map((x: { value: number }) => x.value)).toEqual([2])
  })
})

describe('F14 Partner measurement unit and direction', () => {
  it('value is always the canonical kWh quantity, labelled kWh, for Wh/kWh/MWh sources (no double conversion)', async () => {
    // quantity_kwh is already normalized at ingest (e.g. 500 Wh -> 0.5, 2 MWh -> 2000).
    m.rows = [reading(0, 'current', 0.5, 'Wh'), reading(1, 'current', 1.25, 'kWh'), reading(2, 'current', 2000, 'MWh')]
    const body = await measurements()
    expect(body.measurements.map((x: Row) => [x.value, x.unit])).toEqual([[0.5, 'kWh'], [1.25, 'kWh'], [2000, 'kWh']])
    expect(validate(body)).toBe(true)
  })

  it('directions match the published vocabulary; net series are explicitly excluded from the gross V1 response', async () => {
    m.rows = [reading(0, 'current', 1, 'kWh', 'consumption'), reading(0, 'current', 2, 'kWh', 'production'), reading(0, 'current', 3, 'kWh', 'net_consumption'), reading(0, 'current', 4, 'kWh', 'net_production')]
    const body = await measurements()
    expect(body.measurements.map((x: Row) => [x.type, x.value])).toEqual([['CONSUMPTION', 1], ['PRODUCTION', 2]])
    expect(validate(body)).toBe(true)
    expect(JSON.stringify(partnerOpenApi.paths['/customer/{customer_id}/site/{site_id}/measurement'])).toMatch(/net/i)
  })
})

describe('API-51 Partner measurements identify their series', () => {
  const meterA = 'a0000000-0000-4000-8000-000000000001'
  const meterB = 'a0000000-0000-4000-8000-000000000002'
  it('two current rows for different metering points at the same interval stay distinguishable', async () => {
    m.rows = [
      reading(0, 'current', 1, 'kWh', 'consumption', { metering_point_id: meterA }),
      reading(0, 'current', 1, 'kWh', 'consumption', { metering_point_id: meterB }),
      reading(1, 'current', 2, 'kWh', 'consumption', { metering_point_id: meterA }),
    ]
    const body = await measurements()
    expect(validate(body)).toBe(true)
    const series = body.measurements.map((x: Row) => x.series_id)
    expect(series[0]).toMatch(/^mps_[A-Za-z0-9_-]{22,}$/)
    expect(series[0]).not.toBe(series[1])
    expect(series[2]).toBe(series[0])
    expect(JSON.stringify(body)).not.toContain(meterA)
  })
  it('the series reference is stable and bound to the company', async () => {
    const { partnerSeriesReference } = await import('@/lib/partner-api/measurementRead')
    expect(partnerSeriesReference('company_synthetic', meterA)).toBe(partnerSeriesReference('company_synthetic', meterA))
    expect(partnerSeriesReference('company_other', meterA)).not.toBe(partnerSeriesReference('company_synthetic', meterA))
    const schema = partnerOpenApi.components.schemas.Measurement as { properties: Record<string, unknown>; required: readonly string[] }
    expect(schema.properties).toHaveProperty('series_id')
    expect(schema.required).not.toContain('series_id')
  })
})
