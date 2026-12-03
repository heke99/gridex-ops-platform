// scenario: UI01.05
// Original (6bcfdd59): in the company view the sidebar and selection cookie showed Beta, while the
// customer registry listed both Alfa's and Beta's customers, because the registry used the platform
// role's global read scope. The real registry page (app/admin/customers/page.part-2.tsx) and the
// real scope resolvers run here; only the guard, cookie store and the database readers are ports.
// The silent fallback to Alfa after an unavailable Beta choice is OPS-1811-04 and is proven in
// admin-company-selection-cookie-contract.test.ts (409, no cookie, no substitute company).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  platform: true,
  companyId: 'company-B' as string | null,
  mode: 'company' as string | undefined,
  listed: [] as Array<Record<string, unknown>>,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'operator', email: 'operator@example.invalid', roles: [], permissions: ['customers.read'], isAdmin: true, isPlatformAdmin: io.platform, companyId: io.companyId }),
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => name === 'gridex_admin_navigation_mode' && io.mode ? { value: io.mode } : undefined }) }))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: async () => ({ companyId: 'company-A', companyName: 'Alfa El', memberships: [], requiresCompany: false, message: null }),
  isMissingRelationError: () => false,
  TenantCompanyRequiredError: class extends Error {},
}))
vi.mock('@/lib/customers/getCustomers', () => ({ listCustomersPage: async (input: Record<string, unknown>) => {
  io.listed.push(input)
  return { rows: [], total: 0, page: 1, pageSize: 100, totalPages: 1, counts: { all: 0, draft: 0, pending_verification: 0, active: 0, inactive: 0, moved: 0, terminated: 0, blocked: 0, archived: 0 } }
} }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/customer-contracts/db', () => ({ listLatestCustomerContractsByCustomerIds: async () => new Map() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('header', null, title) }))
vi.mock('@/components/admin/customers/CustomerActionsMenu', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import { AdminCustomersPage } from '@/app/admin/customers/page.part-2'

async function registryCompany() {
  renderToStaticMarkup(await AdminCustomersPage({ searchParams: Promise.resolve({}) } as Parameters<typeof AdminCustomersPage>[0]))
  expect(io.listed).toHaveLength(1)
  return io.listed[0].companyId
}

beforeEach(() => {
  io.platform = true; io.companyId = 'company-B'; io.mode = 'company'; io.listed = []
  vi.stubGlobal('React', React)
})

it('reads only the selected company when a platform admin works in company view with Beta selected', async () => {
  expect(await registryCompany()).toBe('company-B')
})

it.each([['platform', 'platform view'], [undefined, 'no stored mode (layout default is platform view)']])('keeps the global platform registry in %s (%s)', async (mode, _label) => {
  void _label
  io.mode = mode
  expect(await registryCompany()).toBeNull()
})

it('keeps the global registry in company view until a company is actually selected', async () => {
  io.companyId = null
  expect(await registryCompany()).toBeNull()
})

it('leaves a company handler bound to the canonical company regardless of the mode cookie', async () => {
  io.platform = false; io.companyId = 'company-A'; io.mode = 'platform'
  expect(await registryCompany()).toBe('company-A')
})
