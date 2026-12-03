// finding: UI-2026-12-02-08 and UI-2026-12-02-02 on the period page (previously
// claimed, taken over 2026-12-02). The period motor's default range follows
// the Swedish calendar and drift-queue times show Stockholm wall time.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import OperationsPeriodsPage from '@/app/admin/operations/perioder/page'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'

const fixture = vi.hoisted(() => ({
  permissions: [] as string[],
  platform: false,
  customerExists: true,
  fetch: vi.fn<typeof fetch>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/operations/automation/actions', () => ({ runBatch2CPeriodMotorAction: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async (key: Parameters<typeof getAdminPageRequirement>[0]) => {
    expect(key).toBe('operations.automation')
    if (!fixture.platform && !hasPermissionRequirement(fixture.permissions, getAdminPageRequirement(key))) {
      throw new Error('Period page access denied')
    }
    return { roles: [], permissions: fixture.permissions, isPlatformAdmin: fixture.platform }
  },
  isPlatformAdminContext: () => fixture.platform,
}))
vi.mock('@/lib/admin/actionPresentation', async (load) => ({
  ...await load<typeof import('@/lib/admin/actionPresentation')>(),
  canPresentOperationalAction: async () => true,
}))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: vi.fn(),
  isCompanyOperationalForWrites: vi.fn(),
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId: company, isPlatformAdmin: fixture.platform }),
}))
vi.mock('@/lib/operations/batch2cAutomation', () => ({
  listBatch2CDriftQueue: async (companyId: string) => {
    expect(companyId).toBe(company)
    return [{
      queue_type: 'metering_period_gap', source_id: 'synthetic-gap', customer_id: customer,
      metering_point_id: meter, payload: { period_month: '2026-10' }, updated_at: '2026-11-30T23:30:00Z',
    }]
  },
}))
vi.mock('@/lib/supabase/server', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    createSupabaseServerClient: async () => createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fixture.fetch },
    }),
  }
})

const company = '2026a057-0000-4000-8000-000000000001'
const customer = '2026a057-0000-4000-8000-000000000002'
const meter = '2026a057-0000-4000-8000-000000000003'

beforeEach(() => {
  fixture.permissions = ['cases.write', 'masterdata.read']
  fixture.platform = false
  fixture.customerExists = true
  fixture.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('company_id')).toBe(`eq.${company}`)
    if (url.pathname === '/rest/v1/customers') {
      expect(url.searchParams.get('id')).toBe(`in.(${customer})`)
      return Response.json(fixture.customerExists ? [{ id: customer, full_name: 'Syntetisk periodkund' }] : [])
    }
    expect(url.pathname).toBe('/rest/v1/metering_points')
    expect(url.searchParams.get('id')).toBe(`in.(${meter})`)
    return Response.json([{ id: meter, meter_point_id: '735999000000000001' }])
  })
})


const previousTz = process.env.TZ
beforeAll(() => { process.env.TZ = 'UTC' })
afterAll(() => { process.env.TZ = previousTz })
afterEach(() => { vi.useRealTimers() })

function inputValue(html: string, name: string): string | undefined {
  return new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html)?.[1]
    ?? new RegExp(`value="([^"]*)"[^>]*name="${name}"`).exec(html)?.[1]
}

describe('period page on a UTC server', () => {
  it('defaults to the Swedish current month and eleven months back', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-30T23:30:00Z'), toFake: ['Date'] })
    const html = renderToStaticMarkup(await OperationsPeriodsPage())
    expect(inputValue(html, 'end_month')).toBe('2026-12')
    expect(inputValue(html, 'start_month')).toBe('2026-01')
  })

  it('crosses the year boundary from the Swedish date', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] })
    const html = renderToStaticMarkup(await OperationsPeriodsPage())
    expect(inputValue(html, 'end_month')).toBe('2027-01')
    expect(inputValue(html, 'start_month')).toBe('2026-02')
  })

  it('keeps November earlier the same Swedish evening', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-30T22:30:00Z'), toFake: ['Date'] })
    const html = renderToStaticMarkup(await OperationsPeriodsPage())
    expect(inputValue(html, 'end_month')).toBe('2026-11')
    expect(inputValue(html, 'start_month')).toBe('2025-12')
  })

  it('shows the drift item update time in Stockholm time', async () => {
    const html = renderToStaticMarkup(await OperationsPeriodsPage())
    expect(html).toContain(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'medium', timeStyle: 'short' })
      .format(new Date('2026-11-30T23:30:00Z')))
    expect(html).toMatch(/1 dec\.? 2026 00:30/)
  })
})
