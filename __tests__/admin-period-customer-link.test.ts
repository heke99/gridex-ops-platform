import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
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
  canPresentOperationalAction: async () => false,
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
      metering_point_id: meter, payload: { period_month: '2026-10' },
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
const customerLink = `href="/admin/customers/${customer}"`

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

it('keeps known customer context but withholds the shortcut without both customer detail policies', async () => {
  const markup = renderToStaticMarkup(await OperationsPeriodsPage())
  expect(markup).toContain('Syntetisk periodkund')
  expect(markup).not.toContain(customerLink)
})

it.each([
  { permissions: ['cases.write', 'masterdata.read', 'contracts.read'], platform: false },
  { permissions: ['cases.write', 'customers.read'], platform: false },
  { permissions: [], platform: true },
])('links to the exact known customer for the combined rights or platform actor: %j', async ({ permissions, platform }) => {
  fixture.permissions = permissions
  fixture.platform = platform
  const markup = renderToStaticMarkup(await OperationsPeriodsPage())
  expect(markup).toContain('Syntetisk periodkund')
  expect(markup).toContain(customerLink)
})

it('shows a gap without a dead shortcut when its customer is absent from the scoped lookup', async () => {
  fixture.permissions.push('contracts.read')
  fixture.customerExists = false
  const markup = renderToStaticMarkup(await OperationsPeriodsPage())
  expect(markup).toContain('2026-10')
  expect(markup).toContain('Kunduppgifter saknas')
  expect(markup).not.toContain(customerLink)
})
