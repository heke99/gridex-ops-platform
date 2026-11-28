import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CustomerBillingMeteringCard from '@/components/admin/customers/CustomerBillingMeteringCard'
import {
  CUSTOMER_DETAIL_LAYOUT_READ, CUSTOMER_DETAIL_PAGE_READ,
} from '@/lib/admin/accessModel'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { resolveAdminSelectedCompanyReadScope, resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import type { BillingUnderlayRow } from '@/lib/cis/types'

const actor = vi.hoisted(() => ({
  permissions: [] as string[],
  selectedCompanyId: null as string | null,
  platform: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error('REDIRECT ' + href) } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: actorId } }, error: null }) },
    rpc: async () => ({
      data: {
        authorized: true, user_id: actorId, permissions: actor.permissions, roles: [],
        selected_company_id: actor.selectedCompanyId, is_platform_admin: actor.platform,
      },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: companyA, companyStatus: 'active' }],
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: new Proxy({}, { get() { throw new Error('Unexpected database access') } }),
}))

const id = (n: number) => `2026a057-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1)
const companyB = id(2)
const actorId = id(3)
const customerId = id(4)
const customerCompanyId = companyA
const octoberUnderlay: BillingUnderlayRow = {
  id: id(5), company_id: companyA, customer_id: customerId, site_id: null, metering_point_id: null,
  source_request_id: null, grid_owner_id: null, underlay_year: 2026, underlay_month: 10,
  status: 'validated', readiness_status: 'ready', total_kwh: 0, total_sek_ex_vat: null, currency: 'SEK',
  source_system: 'synthetic', payload: {}, received_at: null, validated_at: null, exported_at: null,
  failure_reason: null, created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T00:00:00Z',
  created_by: null, updated_by: null,
}

beforeEach(() => {
  actor.permissions = []
  actor.selectedCompanyId = companyA
  actor.platform = false
})

it.each(['metering.read', 'cases.read'])('preserves both ordinary customer-detail guards for a %s actor', async permission => {
  actor.permissions = [permission]
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)).rejects.toThrow('REDIRECT /admin')
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)).rejects.toThrow('REDIRECT /admin')
  actor.permissions.push('masterdata.read')
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)).resolves.toMatchObject({ companyId: companyA })
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)).rejects.toThrow('REDIRECT /admin')
  actor.permissions.push('contracts.read')
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)).resolves.toMatchObject({ companyId: companyA })
})

it('preserves the invoice route read guard for an ordinary customer-only reader', async () => {
  actor.permissions = ['customers.read']
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)).resolves.toMatchObject({ companyId: companyA })
  await expect(requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)).resolves.toMatchObject({ companyId: companyA })
  await expect(requirePermissionServer('billing_underlay.read')).rejects.toThrow('REDIRECT /admin')
  actor.permissions.push('billing_underlay.read')
  await expect(requirePermissionServer('billing_underlay.read')).resolves.toMatchObject({ companyId: companyA })
})

it.each([companyA, companyB, null])('uses the invoice destination company for a platform customer card: %s', async selectedCompanyId => {
  actor.platform = true
  actor.selectedCompanyId = selectedCompanyId
  const customerContext = await requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)
  expect(await resolveAdminTenantReadScope(customerContext)).toMatchObject({ companyId: null, isPlatformAdmin: true })
  const invoiceContext = await requirePermissionServer('billing_underlay.read')
  const invoiceScope = await resolveAdminSelectedCompanyReadScope(invoiceContext, { allowMissing: true })
  expect(invoiceScope.companyId).toBe(selectedCompanyId)
  const destinationScope = {
    billingWorkspaceScope: { selectedCompanyId: customerContext.companyId, customerCompanyId },
  }
  const markup = renderToStaticMarkup(createElement(CustomerBillingMeteringCard, {
    ...destinationScope,
    isPlatformAdmin: true, canReadBilling: true, customerId,
    sites: [], meteringPoints: [], gridOwners: [], dataRequests: [], meteringValues: [],
    billingUnderlays: [octoberUnderlay],
    outboundRequests: [], partnerExports: [],
  }))
  expect(markup).toContain('2026-10')
  const billingLink = `href="/admin/billing?customer=${customerId}&amp;month=2026-10"`
  if (selectedCompanyId === customerCompanyId) {
    expect(markup).toContain(billingLink)
    expect(markup).not.toContain('Aktivt bolag')
  } else {
    expect(markup).not.toContain('href="/admin/billing?')
    expect(markup).toContain('Aktivt bolag')
  }
})
