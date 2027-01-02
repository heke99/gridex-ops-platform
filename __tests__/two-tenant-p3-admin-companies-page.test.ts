// two-tenant matrix: ADM-02
// /admin/companies (platform company registry) rendered through the REAL admin
// guard chain: requirePlatformAdminAccess -> requireAdminAccess ->
// loadBaseAdminContext, which takes is_platform_admin from the database's
// canonical_authenticated_tenant_context (simulated at the session-client rpc
// boundary with the context the database returns for each actor). The registry
// loader holds both companies.
// Observed outcome: an admin of company A (a tenant admin, not a platform admin)
// is redirected to /no-access?konto=plattform before any company is listed; a
// platform admin gets the page with companies A and B (positive control).
// Stubbed: the session user / canonical context rpc, the selected-company
// cookie, operational membership listing, the governance loader, server
// actions and the header component.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `3e000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), platformAdmin = id(0xc1)

const io = vi.hoisted(() => ({
  userId: '',
  contexts: {} as Record<string, Record<string, unknown>>,
  memberships: {} as Record<string, string[]>,
  governance: vi.fn(),
  marks: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: io.userId, email: `${io.userId}@example.test` } }, error: null }) },
    rpc: async (name: string) => {
      if (name !== 'canonical_authenticated_tenant_context') throw new Error(`Unexpected synthetic RPC ${name}`)
      return { data: io.contexts[io.userId], error: null }
    },
  }),
}))
vi.mock('@/lib/tenant/edielPortalStatus', () => ({ readTestCompanies: io.marks }))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  listOperationalCompaniesForUser: async (userId: string) =>
    (io.memberships[userId] ?? []).map(companyId => ({ companyId, companyStatus: 'active', status: 'active', membershipRole: 'admin' })),
}))
vi.mock('@/lib/tenant/governance', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/governance')>(),
  listCompanyGovernanceSummaries: io.governance,
}))
vi.mock('@/app/admin/companies/actions', () => ({
  createCompanyAction: vi.fn(), deleteTestCompanyAction: vi.fn(), requestCompanyDeletionAction: vi.fn(), setCompanyOperationalStatusAction: vi.fn(),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))

const company = (companyId: string, name: string) => ({
  id: companyId, lifecycle_state_version: companyId === companyA ? 9 : 11, name, slug: name.toLowerCase().replace(/\s+/g, '-'), org_number: null, status: 'active', created_at: '2026-11-01T00:00:00Z',
  canHardDelete: false, deleteBlockers: [], missingEdielProfile: false, blockedBillingUnderlays: 0,
  activeUsers: 1, customers: 1, contractOffers: 0, publishedContractOffers: 0, customerContracts: 0, edielMessages: 0, meteringValues: 0, partnerExports: 0,
  latestAuditAt: null, latestEdielAt: null,
})

beforeEach(() => {
  vi.clearAllMocks()
  io.marks.mockResolvedValue({ marks: [] })
  io.contexts = {
    [adminA]: { authorized: true, user_id: adminA, user_email: 'a@example.test', permissions: ['tenants.read', 'customers.read'], roles: [{ role_key: 'company_admin' }], selected_company_id: companyA, is_platform_admin: false },
    [platformAdmin]: { authorized: true, user_id: platformAdmin, user_email: 'p@example.test', permissions: [], roles: [], selected_company_id: null, is_platform_admin: true },
  }
  io.memberships = { [adminA]: [companyA] }
  io.governance.mockResolvedValue([company(companyA, 'Synthetic Company A'), company(companyB, 'Synthetic Company B')])
  vi.stubGlobal('React', React)
})

const open = async () => (await import('@/app/admin/companies/page')).default({ searchParams: Promise.resolve({}) })

describe('ADM-02 platform company registry', () => {
  it('redirects an admin of company A to the platform account explanation before any company is listed', async () => {
    io.userId = adminA
    await expect(open()).rejects.toThrow('REDIRECT /no-access?konto=plattform')
    expect(io.governance).not.toHaveBeenCalled()
    expect(io.marks).not.toHaveBeenCalled()
  })

  it('lists both companies to a platform admin (positive control)', async () => {
    io.userId = platformAdmin
    const html = renderToStaticMarkup(await open())
    expect(html).toContain('Synthetic Company A')
    expect(html).toContain('Synthetic Company B')
    expect(io.governance).toHaveBeenCalledOnce()
  })
})

it('ONB-02, ONB-03 och PROD-200 visar roll, ny formulärnyckel och rätt version per bolag', async () => {
  io.userId = platformAdmin
  const html = renderToStaticMarkup(await open())
  expect(html).toContain('name="industry"')
  expect(html).toContain('value="energy_service_company"')
  const key = html.match(/name="provision_key" value="([a-f0-9-]{36})"/)?.[1]
  expect(key).toBeTruthy()
  expect(renderToStaticMarkup(await open())).not.toContain(key!)
  for (const [id, version] of [[companyA, 9], [companyB, 11]]) {
    const forms = html.split('<form').map(item => item.split('</form>')[0])
      .filter(item => item.includes('name="next_status"') && item.includes('value="' + id + '"'))
    expect(forms.length).toBeGreaterThan(0)
    for (const item of forms) expect(item).toContain('name="expected_version" value="' + version + '"')
  }
})

it('PROD-52 visar bara knappen vid en giltig testmärkning på samma tomma bolag', async () => {
  io.userId = platformAdmin
  io.governance.mockResolvedValue([companyA, companyB].map(cid => ({
    ...company(cid, 'Test'), canHardDelete: true, customers: 0,
  })))
  io.marks.mockResolvedValue({ marks: [
    { companyId: companyA, id: id(550), exempt: true, removedAt: null },
    { companyId: companyB, id: id(551), exempt: false, removedAt: null },
    { companyId: companyB, id: id(552), exempt: true, removedAt: '2026-01-01' },
  ] })
  const html = renderToStaticMarkup(await open())
  const forms = html.split('<form').map(item => item.split('</form>')[0]).filter(item => item.includes('name="test_mark"'))
  expect(forms).toHaveLength(1)
  expect(forms[0]).toContain('name="company_id" value="' + companyA + '"')
  expect(forms[0]).toContain('name="test_mark" value="' + id(550) + '"')
  expect(forms[0]).toContain('name="expected_version" value="9"')
})
