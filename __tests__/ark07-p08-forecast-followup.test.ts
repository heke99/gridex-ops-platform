import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import ForecastPage from '@/app/admin/analytics/forecast/page'
import { GET } from '@/app/admin/analytics/export/route'

type Row = Record<string, string | number | null>
const fixture = vi.hoisted(() => ({
  permissions: ['reports.read'],
  companyId: null as string | null,
  platform: false,
  publishAfterFirstRead: false,
  runReadCount: 0,
  runs: [] as Row[],
  dataReads: [] as URL[],
  fetch: vi.fn<typeof fetch>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error('REDIRECT ' + href) } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: actorId } }, error: null }) },
    rpc: async () => ({
      data: {
        authorized: true, user_id: actorId, permissions: fixture.permissions, roles: [],
        selected_company_id: fixture.companyId, is_platform_admin: fixture.platform,
      },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: companyA, companyStatus: 'active' }, { companyId: companyB, companyStatus: 'active' }],
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fixture.fetch },
    }),
  }
})

const id = (n: number) => `2026a708-0000-4000-8000-${String(n).padStart(12, '0')}`
const actorId = id(1)
const companyA = id(2)
const companyB = id(3)
const firstRunId = id(4)
const laterRunId = id(5)
const companyBRunId = id(6)
const owner = id(7)
const month = '2026-10-01'
const filter = { month: '2026-10', biddingZoneCode: 'SE3', gridOwnerId: owner, customerType: 'association' }
const firstRun = {
  id: firstRunId, company_id: companyA, forecast_type: 'consumption', status: 'completed',
  period_start: month, period_end: '2026-11-01', created_at: '2026-10-01T09:00:00Z',
}
const laterRun = { ...firstRun, id: laterRunId, created_at: '2026-10-02T09:00:00Z' }
const companyBRun = { ...laterRun, id: companyBRunId, company_id: companyB }

function runItem(serial: number, run: Row, changes: Row) {
  return {
    id: id(serial), company_id: run.company_id, forecast_run_id: run.id, period_start: month,
    bidding_zone_code: 'SE3', grid_owner_id: owner, customer_id: id(8), method: 'historical',
    forecast_kwh: 1200, actual_kwh: 0, confidence_score: 0, diff_kwh: -1200, ...changes,
  }
}

function fixtures(table: string): Row[] {
  if (table === 'forecast_runs') return fixture.runs
  if (table === 'forecast_run_items') return [
    runItem(11, firstRun, { notes: 'Syntetiskt eget sakunderlag' }),
    runItem(12, laterRun, { forecast_kwh: 9000, notes: 'Senare prognos' }),
    runItem(13, firstRun, { bidding_zone_code: 'SE2', notes: 'Annan zon' }),
    runItem(14, firstRun, { customer_id: id(9), notes: 'Annan kundtyp' }),
    runItem(15, firstRun, { actual_kwh: null, confidence_score: null, notes: 'Syntetiskt okänt utfall' }),
    runItem(16, companyBRun, { forecast_kwh: 99000, notes: 'Annat bolag' }),
  ]
  if (table === 'customers') return [
    { id: id(8), company_id: companyA, customer_type: 'association' },
    { id: id(9), company_id: companyA, customer_type: 'private' },
  ]
  if (table === 'grid_owners') return [{ id: owner, company_id: companyA, name: 'Syntetiskt nät A' }]
  if (table === 'metering_points' || table === 'bidding_zone_monthly_metrics') return []
  throw new Error('Unexpected synthetic analytics read: ' + table)
}

async function renderForecast() {
  return renderToStaticMarkup(await ForecastPage({ searchParams: Promise.resolve(filter) }))
}

function forecastExportLink(markup: string): string {
  const href = markup.match(/href="([^"]*report=forecast_run_items[^"]*)"/)?.[1]
  expect(href).toBeDefined()
  return href!.replaceAll('&amp;', '&')
}

beforeEach(() => {
  fixture.permissions = ['reports.read']
  fixture.companyId = companyA
  fixture.platform = false
  fixture.publishAfterFirstRead = false
  fixture.runReadCount = 0
  fixture.runs = [firstRun, companyBRun]
  fixture.dataReads = []
  fixture.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    // GDPR art. 18 export filter (lib/gdpr/restriction.ts): no restricted customers here.
    if (url.pathname.endsWith('/rpc/gridex_customers_processing_restricted_v1')) {
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    expect(url.origin).toBe('http://127.0.0.1:1')
    // Filtervalen läses för hela bolaget i databasen, bara för det aktiva bolaget.
    if (url.pathname.endsWith('/rpc/gridex_analytics_filter_options_v1')) {
      expect(JSON.parse(String(init?.body))).toEqual({ p_company_id: fixture.companyId })
      fixture.dataReads.push(url)
      return Response.json({ bidding_zones: [], metering_methods: [], statuses: [] })
    }
    expect(init?.method).toBe('GET')
    fixture.dataReads.push(url)
    const table = url.pathname.split('/').at(-1)!
    // A grid owner is shared (no company) or belongs to the active company. Everything else is company bound.
    if (table === 'grid_owners') {
      expect(url.searchParams.get('company_id')).toBeNull()
      expect(url.searchParams.get('or')).toBe(`(company_id.is.null,company_id.eq."${fixture.companyId}")`)
    } else expect(url.searchParams.get('company_id')).toBe(`eq.${fixture.companyId}`)
    let rows = fixtures(table).filter(row => table !== 'grid_owners' || row.company_id == null || row.company_id === fixture.companyId)
    if (table === 'forecast_runs' && fixture.runReadCount++ === 0 && fixture.publishAfterFirstRead) {
      fixture.runs = [laterRun, ...fixture.runs]
    }
    for (const [column, condition] of url.searchParams) {
      if (['select', 'limit', 'offset', 'order', 'or'].includes(column)) continue
      const [operator, ...rest] = condition.split('.')
      const target = rest.join('.')
      rows = rows.filter(row => {
        const value = String(row[column])
        if (operator === 'eq') return value === target
        if (operator === 'in') return target.slice(1, -1).split(',').includes(value)
        if (operator === 'gte') return value >= target
        if (operator === 'lte') return value <= target
        if (operator === 'gt') return value > target
        if (operator === 'lt') return value < target
        throw new Error('Unsupported synthetic predicate ' + operator)
      })
    }
    rows = rows.sort((a, b) => {
      for (const entry of (url.searchParams.get('order') ?? '').split(',')) {
        const [column, order] = entry.split('.')
        const sort = String(a[column]).localeCompare(String(b[column]))
        if (sort) return order === 'desc' ? -sort : sort
      }
      return 0
    })
    const count = rows.length
    const offset = Number(url.searchParams.get('offset') ?? '0')
    rows = rows.slice(offset, offset + Number(url.searchParams.get('limit') ?? count))
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${count}` : `*/${count}` } })
  })
})

it('uses one recorded forecast for both views and exports its own completed run after a newer one arrives', async () => {
  fixture.publishAfterFirstRead = true
  const markup = await renderForecast()
  expect(markup).toContain('Syntetiskt nät A')
  expect(markup).toContain('Vald månad: 2026-10')
  expect(fixture.runReadCount).toBe(1)
  const link = forecastExportLink(markup)
  const params = new URL(link, 'http://127.0.0.1:1').searchParams
  expect(params.get('forecastRun')).toBe(firstRunId)
  expect(params.get('expected_company_id')).toBe(companyA)
  expect(params.get('customerType')).toBe('association')
  const result = await GET(new NextRequest(new URL(link, 'http://127.0.0.1:1')))
  expect(result.status).toBe(200)
  const csv = await result.text()
  expect(csv).toContain('Syntetiskt eget sakunderlag')
  expect(csv).toContain('Syntetiskt okänt utfall')
  const [header, ...lines] = csv.trimEnd().split('\n').map(line => line.split(';'))
  const actualColumn = header.indexOf('actual_kwh')
  const confidenceColumn = header.indexOf('confidence_score')
  const noteColumn = header.indexOf('notes')
  const knownLine = lines.find(line => line[noteColumn] === 'Syntetiskt eget sakunderlag')
  const unknownLine = lines.find(line => line[noteColumn] === 'Syntetiskt okänt utfall')
  expect([knownLine?.[actualColumn], knownLine?.[confidenceColumn]]).toEqual(['0', '0'])
  expect([unknownLine?.[actualColumn], unknownLine?.[confidenceColumn]]).toEqual(['', ''])
  for (const excluded of ['Senare prognos', 'Annan zon', 'Annan kundtyp', 'Annat bolag']) expect(csv).not.toContain(excluded)
})

it('never falls forward to another completed run when the selected source is gone', async () => {
  const link = forecastExportLink(await renderForecast())
  fixture.runs = [laterRun, companyBRun]
  const result = await GET(new NextRequest(new URL(link, 'http://127.0.0.1:1')))
  expect(result.status).toBe(409)
  expect(await result.text()).toContain('Ladda om prognosen')
})

it('keeps the rendered CSV scope when a platform actor switches active companies', async () => {
  fixture.platform = true
  const link = forecastExportLink(await renderForecast())
  const readsSoFar = fixture.dataReads.length
  fixture.companyId = companyB
  const result = await GET(new NextRequest(new URL(link, 'http://127.0.0.1:1')))
  expect(result.status).toBe(409)
  expect(fixture.dataReads).toHaveLength(readsSoFar)
})

it('preserves the existing analytics guard before display and export', async () => {
  fixture.permissions = ['switching.read']
  await expect(renderForecast()).rejects.toThrow('REDIRECT /no-access')
  await expect(GET(new NextRequest('http://127.0.0.1:1/admin/analytics/export?report=forecast_run_items&month=2026-10'))).rejects.toThrow('REDIRECT /no-access')
  expect(fixture.dataReads).toHaveLength(0)
})

it('exports an explicitly empty detailed selection and preserves unpinned legacy links', async () => {
  fixture.runs = [companyBRun]
  const link = forecastExportLink(await renderForecast())
  expect(new URL(link, 'http://127.0.0.1:1').searchParams.get('forecastRun')).toBe('none')
  fixture.runs = [laterRun, companyBRun]
  const pinned = await GET(new NextRequest(new URL(link, 'http://127.0.0.1:1')))
  expect(pinned.status).toBe(200)
  expect(await pinned.text()).toContain('Inga rader')
  const legacyUrl = new URL(link, 'http://127.0.0.1:1')
  legacyUrl.searchParams.delete('forecastRun')
  const legacy = await GET(new NextRequest(legacyUrl))
  expect(legacy.status).toBe(200)
  expect(await legacy.text()).toContain('Senare prognos')
})
