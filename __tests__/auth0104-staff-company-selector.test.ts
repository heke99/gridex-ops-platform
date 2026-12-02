// scenario: AUTH01.04
// A non-platform handler with two active company memberships must get a visible company selector in
// the ordinary admin shell (real app/admin/layout.tsx + real components/admin/AdminSidebar.tsx). The
// selector posts to the existing navigation-mode action/route, whose membership revalidation and
// revoked-membership refusal are proven in admin-company-selection-cookie-contract.test.ts.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  platform: false,
  companyId: 'company-B' as string | null,
  memberships: [] as Array<{ companyId: string; companyName: string; status: string; companyStatus: string | null }>,
  sidebar: null as null | Record<string, unknown>,
  realSidebar: false,
}))
const membership = (companyId: string, companyName: string) => ({ companyId, companyName, companySlug: null, orgNumber: null, membershipRole: 'operations', status: 'active', companyStatus: 'active' })

vi.mock('@/lib/admin/guards', () => ({
  requireAdminAccess: async () => ({ userId: 'handler', email: 'handler@example.invalid', roles: ['operator'], permissions: ['customers.read'], isAdmin: true, isPlatformAdmin: io.platform, companyId: io.companyId }),
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: vi.fn(),
  listOperationalCompaniesForUser: vi.fn(async () => io.memberships),
  isMissingRelationError: () => false,
  TENANT_COMPANY_REQUIRED_MESSAGE: 'Bolag saknas',
  TenantCompanyRequiredError: class extends Error {},
}))
vi.mock('@/lib/tenant/liveAccess', () => ({ getTenantLiveAccessForAdmin: async () => ({ companyId: io.companyId, companyName: io.companyId === 'company-B' ? 'Beta Energi' : 'Alfa El', canUseLiveEdiel: true }) }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/auth/logoutAction', () => ({ logoutAction: async () => undefined }))
vi.mock('@/app/admin/navigation-mode/actions', () => ({ updateAdminNavigationPreference: async () => undefined }))
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/customers', useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }))
vi.mock('@/components/admin/AdminSidebar', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/admin/AdminSidebar')>()
  return { default: (props: Record<string, unknown>) => {
    io.sidebar = props
    return io.realSidebar ? actual.default(props as Parameters<typeof actual.default>[0]) : React.createElement('nav')
  } }
})

import AdminLayout from '@/app/admin/layout'

beforeEach(() => {
  io.platform = false
  io.companyId = 'company-B'
  io.memberships = [membership('company-A', 'Alfa El'), membership('company-B', 'Beta Energi')]
  io.sidebar = null
  io.realSidebar = false
  vi.stubGlobal('React', React)
})

it('passes both active memberships and the canonical selected company to the handler sidebar', async () => {
  renderToStaticMarkup(await AdminLayout({ children: null }))
  expect(io.sidebar).toMatchObject({
    isPlatformAdmin: false,
    selectedCompanyId: 'company-B',
    companyOptions: [{ id: 'company-A', name: 'Alfa El' }, { id: 'company-B', name: 'Beta Energi' }],
  })
})

it('renders a visible company selector for the handler that posts mode=company with the chosen company', async () => {
  io.realSidebar = true
  const html = renderToStaticMarkup(await AdminLayout({ children: null }))
  const select = html.match(/<select[^>]*name="company_id"[^>]*>[\s\S]*?<\/select>/)?.[0]
  expect(select).toBeTruthy()
  expect(select).toContain('Alfa El')
  expect(select).toContain('Beta Energi')
  expect(select).toMatch(/<option value="company-B" selected="">/)
  expect(html).toContain('<input type="hidden" name="mode" value="company"/>')
  expect(html).toContain('Aktivt bolag')
  // No platform/company mode toggle for a non-platform handler.
  expect(html).not.toContain('>Plattform<')
})

it('offers no selector for a single membership (for example after the other membership was deactivated)', async () => {
  io.memberships = [membership('company-B', 'Beta Energi')]
  io.realSidebar = true
  const html = renderToStaticMarkup(await AdminLayout({ children: null }))
  expect(io.sidebar).toMatchObject({ companyOptions: [] })
  expect(html).not.toContain('name="company_id"')
})

it('never lists a company the handler is not an active member of, even if the canonical selection points elsewhere', async () => {
  io.companyId = 'company-FOREIGN'
  renderToStaticMarkup(await AdminLayout({ children: null }))
  const options = io.sidebar?.companyOptions as Array<{ id: string }>
  expect(options.map(option => option.id)).toEqual(['company-A', 'company-B'])
})
