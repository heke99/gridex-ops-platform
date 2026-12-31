import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as dailyAnalytics } from '@/app/api/cron/analytics/daily/route'
import { GET as monthlyAnalytics } from '@/app/api/cron/analytics/monthly/route'
import { GET as dataQuality } from '@/app/api/cron/data-quality/scan/route'
import { GET as forecast } from '@/app/api/cron/forecast/run/route'

const ports = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), forecast: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: ports.from, rpc: ports.rpc } }))
vi.mock('@/lib/forecasting/forecastRuns', () => ({ runCompanyForecast: ports.forecast }))

const companyId = '01000000-0000-4000-8000-000000000001'
const secret = 'synthetic-analytics-scheduler'

const jobs = [
  {
    name: 'daily analytics', path: 'analytics/daily', handle: dailyAnalytics,
    defaultMonth: '2026-11-01', defaultWrites: ['2026-11-01', '2026-10-01', '2026-11-01'],
    explicitWrites: ['2026-10-01', '2026-09-01', '2026-10-01'],
  },
  {
    name: 'monthly analytics', path: 'analytics/monthly', handle: monthlyAnalytics,
    defaultMonth: '2026-10-01', // Elva äldre månader läses om för sig. Månaden själv byggs en gång.
    defaultWrites: ['2025-11-01', '2026-09-01', '2026-10-01'],
    explicitWrites: ['2025-11-01', '2026-09-01', '2026-10-01'],
  },
  {
    name: 'data quality', path: 'data-quality/scan', handle: dataQuality,
    defaultMonth: '2026-11-01', defaultWrites: ['2026-11-01'], explicitWrites: ['2026-10-01'],
  },
  {
    name: 'forecast', path: 'forecast/run', handle: forecast,
    defaultMonth: '2026-11-01', defaultWrites: ['2026-11-01'], explicitWrites: ['2026-10-01'],
  },
]

function request(path: string, months: string[] = [], authorized = true) {
  const url = new URL(`https://fixture.invalid/api/cron/${path}`)
  for (const month of months) url.searchParams.append('month', month)
  return new NextRequest(url, { headers: authorized ? { authorization: `Bearer ${secret}` } : undefined })
}

function roster(companies: string[]) {
  ports.from.mockImplementation((table: string) => {
    expect(table).toBe('companies')
    let after = ''
    const chain = {
      select: () => chain,
      in: () => chain,
      // API-35 (270748771) pages the roster in keyset order.
      gt: (_column: string, id: string) => { after = id; return chain },
      order: () => chain,
      limit: async () => ({ data: companies.filter((id) => id > after).map((id) => ({ id })), error: null }),
    }
    return chain
  })
}

function persistedMonths() {
  return [
    ...ports.rpc.mock.calls.flatMap(([, args]) => [args.p_from_month, args.p_to_month, args.p_month].filter(Boolean)),
    ...ports.forecast.mock.calls.map(([args]) => args.periodStart),
  ]
}

function expectNoWork() {
  expect(ports.from).not.toHaveBeenCalled()
  expect(ports.rpc).not.toHaveBeenCalled()
  expect(ports.forecast).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-31T23:30:00Z'))
  vi.stubEnv('ANALYTICS_CRON_SECRET', secret)
  vi.stubEnv('CRON_SECRET', undefined)
  ports.from.mockReset()
  roster([companyId])
  ports.rpc.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'gridex_internal_job_claim_v1') return { data: {
      companyId, job: args.p_job, token: companyId, periods: [{ day: '2026-11-01', dueAt: '2026-11-01T04:50:00Z', current: true }],
    }, error: null }
    if (name === 'gridex_internal_job_finish_v1') return { data: true, error: null }
    if (name === 'gridex_scan_data_quality_v1') return { data: { issues: 3 }, error: null }
    if (name === 'gridex_company_has_customer_data') return { data: true, error: null }
    if (name === 'gridex_metering_daily_control_v1') return { data: {
      companyId, measurementDay: args.p_measurement_day, created: 0, received: 0, requested: 0,
      overdue: 0, open: 0, quarantinedValues: 0, openAttributionAnomalies: 0,
    }, error: null }
    if (name === 'gridex_refresh_metering_permission_locks_v1') return { data: { companyId, changed: 0 }, error: null }
    if (name === 'gridex_close_permissions_at_day_boundary_v1') return {
      data: { companyId, closedSites: 0, closedPermissions: 0 }, error: null,
    }
    return { data: null, error: null }
  })
  ports.forecast.mockReset().mockResolvedValue({ forecastRunId: 'synthetic-run', items: 1, missing: 0 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe.each(jobs)('$name cron month', ({ handle, path, defaultMonth, defaultWrites, explicitWrites }) => {
  it.each([
    ['impossible civil date', ['2026-02-30']],
    ['out-of-range month', ['2026-13']],
    ['non-date input', ['next-mnth']],
    ['empty selector', ['']],
    ['duplicate selector', ['2026-10', '2026-09']],
  ] as Array<[string, string[]]>)('rejects %s before roster and producer work', async (_reason, months) => {
    const response = await handle(request(path, months))
    const body = await response.json()
    expect({
      status: response.status,
      ok: body.ok,
      month: body.month ?? null,
      producerMonths: persistedMonths(),
    }).toEqual({ status: 400, ok: false, month: null, producerMonths: [] })
    expectNoWork()
  })

  it.each(['2026-10', '2026-10-17'])('uses exact month %s without changing producer periods', async (month) => {
    const response = await handle(request(path, [month]))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, month: '2026-10-01' })
    expect(persistedMonths()).toEqual(explicitWrites)
  })

  it('keeps its existing Stockholm default when month is omitted', async () => {
    const response = await handle(request(path))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, month: defaultMonth })
    expect(persistedMonths()).toEqual(defaultWrites)
  })

  it('keeps auth ahead of explicit month validation', async () => {
    const response = await handle(request(path, ['next-mnth'], false))
    expect(response.status).toBe(401)
    expectNoWork()
  })

  it('keeps a valid empty roster successful', async () => {
    roster([])
    const response = await handle(request(path, ['2026-10']))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, month: '2026-10-01' })
    expect(ports.from).toHaveBeenCalledOnce()
    expect(ports.rpc).not.toHaveBeenCalled()
    expect(ports.forecast).not.toHaveBeenCalled()
  })
})

it.each([
  ['analytics/daily', dailyAnalytics, '0001-01', '0001-02', ['0001-02-01', '0001-01-01', '0001-02-01']],
  ['analytics/monthly', monthlyAnalytics, '0001-11', '0001-12', ['0001-01-01', '0001-11-01', '0001-12-01']],
  ['forecast/run', forecast, '9999-12', '9999-11', ['9999-11-01']],
] as const)('validates only the required additional month range for %s', async (path, handle, invalid, valid, writes) => {
  expect((await handle(request(path, [invalid]))).status).toBe(400)
  expectNoWork()
  expect((await handle(request(path, [valid]))).status).toBe(200)
  expect(persistedMonths()).toEqual(writes)
})

it('keeps the existing per-company forecast cron denial ahead of month validation', async () => {
  const response = await forecast(request(`forecast/run?company_id=${companyId}`, ['next-mnth']))
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ ok: false, error: expect.stringContaining('company_id') })
  expectNoWork()
})
