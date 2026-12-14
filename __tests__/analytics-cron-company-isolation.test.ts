// JOBS-02 (audit 2026-12-02): one tenant whose analytics producer fails must not stop the
// scheduled analytics, data-quality and forecast runs for every later tenant in the roster.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as dailyAnalytics } from '@/app/api/cron/analytics/daily/route'
import { GET as monthlyAnalytics } from '@/app/api/cron/analytics/monthly/route'
import { GET as dataQuality } from '@/app/api/cron/data-quality/scan/route'
import { GET as forecast } from '@/app/api/cron/forecast/run/route'

const ports = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), forecast: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: ports.from, rpc: ports.rpc } }))
vi.mock('@/lib/forecasting/forecastRuns', () => ({ runCompanyForecast: ports.forecast }))

const broken = '01000000-0000-4000-8000-000000000001'
const healthy = '01000000-0000-4000-8000-000000000002'
const secret = 'synthetic-analytics-scheduler'

const jobs = [
  { name: 'daily analytics', path: 'analytics/daily', handle: dailyAnalytics },
  { name: 'monthly analytics', path: 'analytics/monthly', handle: monthlyAnalytics },
  { name: 'data quality', path: 'data-quality/scan', handle: dataQuality },
  { name: 'forecast', path: 'forecast/run', handle: forecast },
]

function request(path: string) {
  return new NextRequest(new URL(`https://fixture.invalid/api/cron/${path}?month=2026-10`), {
    headers: { authorization: `Bearer ${secret}` },
  })
}

function roster(result: { data: unknown; error: unknown }) {
  ports.from.mockImplementation(() => {
    const chain = {
      select: () => chain, in: () => chain, gt: () => chain, order: () => chain,
      limit: async () => result,
    }
    return chain
  })
}

function companyOf(args: Record<string, unknown> | undefined) {
  return args?.p_company_id ?? args?.p_company ?? null
}

function workedCompanies() {
  return new Set([
    ...ports.rpc.mock.calls.map(([, args]) => companyOf(args)),
    ...ports.forecast.mock.calls.map(([args]) => args.companyId),
  ])
}

beforeEach(() => {
  vi.stubEnv('ANALYTICS_CRON_SECRET', secret)
  vi.stubEnv('CRON_SECRET', undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  ports.from.mockReset()
  roster({ data: [{ id: broken }, { id: healthy }], error: null })
  ports.rpc.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (companyOf(args) === broken) return { data: null, error: { code: '57014', message: 'synthetic statement timeout' } }
    if (name === 'gridex_scan_data_quality_v1') return { data: { issues: 2 }, error: null }
    if (name === 'gridex_company_has_customer_data') return { data: true, error: null }
    return { data: null, error: null }
  })
  ports.forecast.mockReset().mockImplementation(async (args: { companyId: string }) => {
    if (args.companyId === broken) throw Object.assign(new Error('synthetic forecast failure'), { code: 'P0001' })
    return { forecastRunId: 'fixture-run', items: 1, missing: 0 }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe.each(jobs)('$name cron tenant isolation', ({ path, handle }) => {
  it('still processes later tenants and reports the failed tenant with a trace id', async () => {
    const response = await handle(request(path))
    const body = await response.json()

    expect(workedCompanies().has(healthy)).toBe(true)
    expect(response.status).toBe(500)
    expect(body).toMatchObject({
      ok: false,
      code: 'analytics_cron_incomplete',
      month: '2026-10-01',
      failed: [{ companyId: broken, trace_id: expect.any(String) }],
    })
    expect(JSON.stringify(body)).not.toContain('synthetic')
    expect(console.error).toHaveBeenCalledWith('[analytics-cron] company step failed', expect.objectContaining({
      event: 'analytics_cron_company_failed',
      job: path,
      companyId: broken,
      trace_id: body.failed[0].trace_id,
    }))
  })

  it('returns a traced 500 instead of an unhandled error when the roster read fails', async () => {
    roster({ data: null, error: { code: '08006', message: 'synthetic roster outage' } })
    const response = await handle(request(path))
    const body = await response.json()
    expect(response.status).toBe(500)
    expect(body).toMatchObject({ ok: false, code: 'analytics_cron_failed', trace_id: expect.any(String) })
    expect(JSON.stringify(body)).not.toContain('synthetic')
    expect(ports.rpc).not.toHaveBeenCalled()
  })
})

describe('data quality count evidence', () => {
  it.each([
    ['null value', { issues: null }],
    ['empty string', { issues: '' }],
    ['numeric string', { issues: '0' }],
    ['false', { issues: false }],
    ['true', { issues: true }],
    ['array', { issues: [] }],
    ['unsafe integer', { issues: Number.MAX_SAFE_INTEGER + 1 }],
    ['negative integer', { issues: -1 }],
    ['fraction', { issues: 0.1 }],
    ['absent field', {}],
    ['absent response', null],
  ])('reports a failed scan for %s and preserves a later confirmed zero', async (_label, brokenData) => {
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'gridex_scan_data_quality_v1') {
        return { data: companyOf(args) === broken ? brokenData : { issues: 0 }, error: null }
      }
      return { data: null, error: null }
    })
    const response = await dataQuality(request('data-quality/scan'))
    const body = await response.json()
    expect(response.status).toBe(500)
    expect(body).toMatchObject({
      ok: false, code: 'analytics_cron_incomplete',
      results: [{ companyId: healthy, issues: 0 }],
      failed: [{ companyId: broken, trace_id: expect.any(String) }],
    })
    expect(body.failed).toHaveLength(1)
    expect(body.results).toHaveLength(1)
  })

  it('reports the missing scan count from the daily route too', async () => {
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'gridex_company_has_customer_data') return { data: true, error: null }
      if (name === 'gridex_scan_data_quality_v1') {
        return { data: { issues: companyOf(args) === broken ? null : 4 }, error: null }
      }
      return { data: null, error: null }
    })
    const response = await dailyAnalytics(request('analytics/daily'))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({
      ok: false,
      results: [{ companyId: healthy, issues: 4 }],
      failed: [{ companyId: broken, trace_id: expect.any(String) }],
    })
  })
})
