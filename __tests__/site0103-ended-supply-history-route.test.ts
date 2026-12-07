// scenario: SITE01.03
// Original (6bcfdd59): customer with an old ended site and a new active site. The consumption route
// answered 503 for the old site's history once the period was `ended` with a market end but without
// actual_end_date, and 200 only when actual_end_date was also set. The routes now ask
// gridex_portal_verified_supply_ends_v1 for the source-bound end of exactly those periods. This test
// drives the real route handlers (lib/customer-portal/consumptionRoutes.ts) with the database port
// replaced by a scripted, filter-recording fake.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const state = vi.hoisted(() => ({ result: [] as unknown[], calls: [] as Array<{ table: string; filters: Array<[string, unknown]> }> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const call = { table, filters: [] as Array<[string, unknown]> }; state.calls.push(call)
    const methods: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in', 'or', 'gte', 'lte', 'lt', 'order', 'limit']) methods[method] = (...args: unknown[]) => { call.filters.push([method, args]); return methods }
    methods.maybeSingle = () => ({ ...methods, then: (resolve: (r: unknown) => unknown) => resolve({ data: null, error: null }) })
    methods.then = (resolve: (r: unknown) => unknown) => resolve(state.result.shift() ?? { data: [], count: 0, error: null })
    return methods
  },
  rpc: (name: string, params: Record<string, unknown>) => {
    state.calls.push({ table: name, filters: [['rpc', params]] })
    return { then: (resolve: (r: unknown) => unknown) => resolve(state.result.shift() ?? { data: null, error: { code: 'PGRST202' } }) }
  },
} }))
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/customer-portal/externalApi')>()
  return { ...actual,
    requireCustomerPortalApiContext: vi.fn(async () => ({ ok: true, client: { company_id: 'company-a', id: 'client-a' }, identity: { customer_id: 'customer-a', auth_user_id: null }, startedAt: 1 })),
    logCustomerPortalSuccess: vi.fn(),
    handleCustomerPortalRouteError: ({ error }: { error: { status?: number; code?: string } }) => NextResponse.json({ error: { code: error.code } }, { status: error.status ?? 500 }),
  }
})
import { customerConsumptionMeteringValues, customerConsumptionSites } from '@/lib/customer-portal/consumptionRoutes'

const oldSite = { id: '00000000-0000-4000-8000-0000000000a1', company_id: 'company-a', customer_id: 'customer-a', facility_id: 'FAC-OLD', status: 'ended', site_name: 'Adress Alfa', created_at: '2026-10-01T00:00:00Z' }
const newSite = { id: '00000000-0000-4000-8000-0000000000b1', company_id: 'company-a', customer_id: 'customer-a', facility_id: 'FAC-NEW', status: 'active', site_name: 'Adress Beta', created_at: '2026-11-10T00:00:00Z' }
const oldPoint = { id: 'point-old', company_id: 'company-a', customer_site_id: oldSite.id }
const newPoint = { id: 'point-new', company_id: 'company-a', customer_site_id: newSite.id }
// Ended at the source with an exact market end; the projection has no actual_end_date.
const ended = { id: 'period-old', company_id: 'company-a', customer_id: 'customer-a', metering_point_id: oldPoint.id, status: 'ended',
  actual_start_date: '2026-11-01', market_start_at: '2026-10-31T23:00:00Z', actual_end_date: null, end_date: null,
  market_end_at: '2026-11-13T23:00:00Z', market_state_version: 3 }
const active = { id: 'period-new', company_id: 'company-a', customer_id: 'customer-a', metering_point_id: newPoint.id, status: 'active',
  actual_start_date: '2026-11-14', market_start_at: '2026-11-13T23:00:00Z', actual_end_date: null }
const verified = { period_id: ended.id, market_state_version: 3, effective_end_at: ended.market_end_at }
const ok = (data: unknown[]) => ({ data, count: data.length, error: null })
const authority = (points: unknown[], periods: unknown[]) => ({ data: { points, periods, point_count: points.length, period_count: periods.length }, error: null })
const value = (id: string, start: string, end: string) => ({ id, company_id: 'company-a', customer_id: 'customer-a', metering_point_id: oldPoint.id,
  period_start: start, period_end: end, quantity_kwh: 4.25, revision_status: 'current', direction: 'consumption', unit: 'kWh', status: 'stored' })
const inside = value('00000000-0000-4000-8000-000000000011', '2026-11-05T10:00:00Z', '2026-11-05T11:00:00Z')
const afterEnd = value('00000000-0000-4000-8000-000000000012', '2026-11-14T10:00:00Z', '2026-11-14T11:00:00Z')
const req = (path: string) => new NextRequest(`https://ops.example/api/v1/customer/consumption/${path}`)
const oldHistory = 'metering-values?facility_id=FAC-OLD&from=2026-11-01T00:00:00Z&to=2026-11-30T00:00:00Z'

beforeEach(() => { state.result = []; state.calls = [] })

describe('SITE01.03 old ended site keeps its history next to the new active site', () => {
  it('lists both sites with their status and a bounded window for the ended one', async () => {
    state.result = [ok([newSite, oldSite]), authority([oldPoint, newPoint], [ended, active]), ok([verified])]
    const response = await customerConsumptionSites(req('sites'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.sites.map((s: { status: string }) => s.status).sort()).toEqual(['active', 'ended'])
    const windows = body.data.delivery_access.windows as Array<{ from: string; to: string | null }>
    expect(windows).toHaveLength(2)
    expect(windows).toContainEqual(expect.objectContaining({ from: '2026-10-31T23:00:00.000Z', to: '2026-11-13T23:00:00.000Z' }))
    expect(windows).toContainEqual(expect.objectContaining({ from: '2026-11-13T23:00:00.000Z', to: null }))
    // Only the ended period without actual_end_date is sent for source verification, in the same tenant/customer scope.
    expect(state.calls[2]).toEqual({ table: 'gridex_portal_verified_supply_ends_v1', filters: [['rpc', { p_company_id: 'company-a', p_customer_id: 'customer-a', p_period_ids: [ended.id] }]] })
  })

  // ediel-defect: D-1-PORTAL-BUNDLE: an excluded period is visible as incomplete access, not as no supply.
  it('marks delivery access incomplete when one period cannot be interpreted and keeps the other window', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    state.result = [ok([newSite, oldSite]), authority([oldPoint, newPoint], [ended, active]), ok([])]
    const response = await customerConsumptionSites(req('sites'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.delivery_access).toMatchObject({ version: 'customer-supply-periods-v1', complete: false })
    expect(body.data.delivery_access.windows).toEqual([expect.objectContaining({ from: '2026-11-13T23:00:00.000Z', to: null })])
    expect(warn).toHaveBeenCalledWith(expect.any(String), { periodId: ended.id, reason: 'Unverified supply end' })
    expect(JSON.stringify(body)).not.toContain(ended.id)
  })

  it('returns 200 with the old address history inside supply and drops readings after the source end', async () => {
    state.result = [ok([oldSite]), authority([oldPoint], [ended]), ok([verified]), ok([afterEnd, inside])]
    const response = await customerConsumptionMeteringValues(req(oldHistory))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0]).toMatchObject({ quantity_kwh: 4.25, period_start: '2026-11-05T10:00:00Z' })
    const values = state.calls.find(call => call.table === 'normalized_metering_values')!
    expect(values.filters).toContainEqual(['eq', ['company_id', 'company-a']])
    expect(values.filters).toContainEqual(['eq', ['customer_id', 'customer-a']])
    expect(values.filters).toContainEqual(['eq', ['facility_id', 'FAC-OLD']])
  })

  it('still fails closed (no values shown or read) when the ended period has no source-verified end', async () => {
    // That period alone cannot be interpreted; it grants no window, so nothing is read for it.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    state.result = [ok([oldSite]), authority([oldPoint], [ended]), ok([])]
    const response = await customerConsumptionMeteringValues(req(oldHistory))
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual([])
    expect(state.calls.some(call => call.table === 'normalized_metering_values')).toBe(false)
  })

  it('refuses a verified end from another market state version', async () => {
    state.result = [ok([oldSite]), authority([oldPoint], [ended]), ok([{ ...verified, market_state_version: 2 }])]
    expect((await customerConsumptionMeteringValues(req(oldHistory))).status).toBe(503)
  })
})
