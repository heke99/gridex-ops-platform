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
import type { CustomerListRow } from '@/lib/customers/getCustomers'

const io = vi.hoisted(() => ({
  platform: true,
  companyId: 'company-B' as string | null,
  mode: 'company' as string | undefined,
  listed: [] as Array<Record<string, unknown>>,
  rows: [] as CustomerListRow[],
  companyReads: [] as string[][],
  companyReadBehavior: 'normal' as 'normal' | 'error' | 'malformed',
  membershipMessage: null as string | null,
  permissions: ['customers.read'],
  contractReads: 0,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'operator', email: 'operator@example.invalid', roles: [], permissions: io.permissions, isAdmin: true, isPlatformAdmin: io.platform, companyId: io.companyId }),
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => name === 'gridex_admin_navigation_mode' && io.mode ? { value: io.mode } : undefined }) }))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: async () => ({ companyId: 'company-A', companyName: 'Operativt Alfa', memberships: [], requiresCompany: false, message: io.membershipMessage }),
  isMissingRelationError: () => false,
  TenantCompanyRequiredError: class extends Error {},
}))
vi.mock('@/lib/customers/getCustomers', async original => ({
  ...await original<typeof import('@/lib/customers/getCustomers')>(),
  listCustomersPage: async (input: Record<string, unknown>) => {
    io.listed.push(input)
    const rows = input.companyId ? io.rows.filter(row => row.company_id === input.companyId) : io.rows
    return { rows, total: rows.length, page: 1, pageSize: 100, totalPages: 1, counts: { all: rows.length, draft: 0, pending_verification: 0, active: rows.length, inactive: 0, moved: 0, terminated: 0, blocked: 0, archived: 0 } }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    expect(table).not.toBe('companies')
    const empty = { data: [], error: null, count: 0 }
    const query = { select: () => query, in: () => query, eq: () => query, order: () => query, limit: async () => empty }
    return query
  },
} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  from: (table: string) => {
    expect(table).toBe('companies')
    return { select: (columns: string) => ({
      in: async (field: string, ids: string[]) => {
        expect(columns).toBe('id,name')
        expect(field).toBe('id')
        io.companyReads.push(ids)
        if (io.companyReadBehavior === 'error') return { data: null, error: { code: 'XX000' } }
        if (io.companyReadBehavior === 'malformed') return { data: {}, error: null }
        const scopedCompanies = [{ id: 'company-A', name: 'Alfa El' }, { id: 'company-B', name: 'Beta El' }]
        return { data: [...scopedCompanies.filter(company => ids.includes(company.id)), { id: 'foreign', name: 'Orelaterat bolag' }], error: null }
      },
    }) }
  },
}) }))
vi.mock('@/lib/customer-contracts/db', () => ({ listLatestCustomerContractsByCustomerIds: async () => { io.contractReads += 1; return new Map([['kund-1', { customer_id: 'kund-1', contract_name: 'Hemligt avtal', status: 'active', contract_type: 'fixed' }]]) } }))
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
  io.rows = []; io.companyReads = []; io.companyReadBehavior = 'normal'; io.membershipMessage = null
  io.permissions = ['customers.read']; io.contractReads = 0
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

const syntheticCustomer = (id: string, companyId: string | null): CustomerListRow => ({
  id, company_id: companyId, full_name: 'Kim Exempel', company_name: 'Kundnamn AB',
  customer_type: 'private', status: 'active', first_name: null, last_name: null,
  email: null, phone: null, personal_number: null, org_number: null,
  customer_number: id, apartment_number: null, created_at: '2026-10-01T10:00:00Z',
  site_count: 0, active_site_count: 0, metering_point_count: 0, active_metering_point_count: 0,
  contract_count: 0, source: null,
})

const renderRegistry = async () => renderToStaticMarkup(await AdminCustomersPage({ searchParams: Promise.resolve({}) }))
const registryRow = (html: string, id: string) =>
  [...html.matchAll(/<tr(?:\s[^>]*)?>[\s\S]*?<\/tr>/g)].map(match => match[0]).find(row => row.includes(`href="/admin/customers/${id}"`))
const registryHeader = (html: string) => html.match(/<header[\s\S]*?<\/header>/)?.[0]

it('PROD-109: a global registry names the scope and distinguishes identical customers by their actual company', async () => {
  io.mode = 'platform'
  io.rows = [syntheticCustomer('kund-alfa', 'company-A'), syntheticCustomer('kund-beta', 'company-B')]
  io.membershipMessage = 'Otillämpligt medlemskapsmeddelande'
  const html = await renderRegistry()
  expect(io.listed[0].companyId).toBeNull()
  expect(html).toContain('Alla bolag')
  expect(registryHeader(html)).toContain('Gridex Platform')
  expect(html).not.toContain('Operativt Alfa')
  expect(html).not.toContain(io.membershipMessage)
  expect(io.companyReads).toEqual([['company-A', 'company-B']])
  expect(registryRow(html, 'kund-alfa')).toContain('Bolag: Alfa El')
  expect(registryRow(html, 'kund-alfa')).not.toContain('Beta El')
  expect(registryRow(html, 'kund-beta')).toContain('Bolag: Beta El')
  expect(registryRow(html, 'kund-beta')).not.toContain('Alfa El')
  expect(html).not.toContain('Orelaterat bolag')
})

it('PROD-109: selected company label follows the actual read scope even on an empty page', async () => {
  const html = await renderRegistry()
  expect(io.listed[0].companyId).toBe('company-B')
  expect(io.companyReads).toEqual([['company-B']])
  expect(registryHeader(html)).toContain('Beta El')
  expect(html).not.toContain('Operativt Alfa')
  expect(html).not.toContain('Alla bolag')
})

it('PROD-109: a company role keeps the canonical scope and its verified label', async () => {
  io.platform = false
  io.companyId = 'company-A'
  io.mode = 'platform'
  io.rows = [syntheticCustomer('kund-alfa', 'company-A'), syntheticCustomer('kund-beta', 'company-B')]
  const html = await renderRegistry()
  expect(io.listed[0].companyId).toBe('company-A')
  expect(io.companyReads).toEqual([])
  expect(registryHeader(html)).toContain('Operativt Alfa')
  expect(html).not.toContain('kund-beta')
  expect(html).not.toContain('Bolag:')
})

it.each(['error', 'malformed'] as const)('PROD-109: %s name lookup retains the global rows and shows missing company data honestly', async behavior => {
  io.mode = 'platform'
  io.rows = [syntheticCustomer('kund-alfa', 'company-A'), syntheticCustomer('kund-okopplad', null)]
  io.companyReadBehavior = behavior
  const html = await renderRegistry()
  expect(io.companyReads).toEqual([['company-A']])
  expect(registryRow(html, 'kund-alfa')).toContain('Bolagsnamn saknas')
  expect(registryRow(html, 'kund-okopplad')).toContain('Bolagskoppling saknas')
  expect(html).not.toContain('Operativt Alfa')
})

it('PROD-109: an empty global page needs no company lookup and still shows its scope', async () => {
  io.mode = 'platform'
  const html = await renderRegistry()
  expect(io.companyReads).toEqual([])
  expect(html).toContain('Alla bolag')
  expect(html).not.toContain('Operativt Alfa')
})

it.each([[false, ['customers.read']], [true, ['customers.read', 'contracts.read']]])('PROD-86: visar avtal bara med rätt att läsa avtal (%s)', async (allowed, permissions) => {
  io.platform = false; io.companyId = 'company-A'; io.permissions = permissions as string[]
  io.rows = [syntheticCustomer('kund-1', 'company-A')]
  const html = renderToStaticMarkup(await AdminCustomersPage({ searchParams: Promise.resolve({ contract: 'active', flag: 'multi_contract' }) } as Parameters<typeof AdminCustomersPage>[0]))
  expect(html.includes('Kundnamn AB') || html.includes('Kim Exempel')).toBe(true)
  expect(html.includes('Hemligt avtal')).toBe(allowed)
  expect(html.includes('Aktiva avtal på sidan')).toBe(allowed)
  expect(html.includes('name="contract"')).toBe(allowed)
  expect(io.contractReads).toBe(allowed ? 1 : 0)
  expect(io.listed[0]).toMatchObject(allowed ? { contractFilter: 'active', flag: 'multi_contract' } : { contractFilter: 'all', flag: 'all' })
})
