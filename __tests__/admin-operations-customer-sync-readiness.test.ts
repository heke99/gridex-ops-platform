import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import OperationsSyncPage from '@/app/admin/operations/sync/page'

const backend = vi.hoisted(() => ({
  guard: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  sites: [] as Record<string, unknown>[],
  powers: [] as Record<string, unknown>[],
  points: [] as Record<string, unknown>[],
  switches: [] as Record<string, unknown>[],
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: backend.guard,
  requireAdminAccess: vi.fn(async () => ({ userId: id(10), permissions: ['customers.read'] })),
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: vi.fn(async () => ({ companyId: company, isPlatformAdmin: false })),
}))
vi.mock('@/lib/supabase/server', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    createSupabaseServerClient: async () => createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: backend.fetch },
    }),
  }
})
vi.mock('@/lib/masterdata/db', () => ({
  listMeteringPointsBySiteIds: vi.fn(async () => backend.points),
}))
vi.mock('@/lib/operations/db', () => ({
  listAllSupplierSwitchRequests: vi.fn(async () => backend.switches),
}))
vi.mock('@/lib/cis/db', () => ({
  listAllGridOwnerDataRequests: vi.fn(async () => []),
  listAllMeteringValues: vi.fn(async () => []),
  listAllBillingUnderlays: vi.fn(async () => []),
  listOutboundRequests: vi.fn(async () => []),
}))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1)
const customer = id(2)
const siteA = id(3)
const siteB = id(4)
const created = '2026-01-01T10:00:00Z'

function site(siteId: string) {
  return {
    id: siteId,
    company_id: company,
    customer_id: customer,
    created_at: created,
    status: 'active',
    move_in_date: '2026-02-01', metadata: { process_type: 'move_in' },
    current_supplier_name: 'Syntetisk leverantör',
    grid_owner_id: id(7),
    grid_area_code: 'TST',
    price_area_code: 'SE3',
  }
}

function power(changes: Record<string, unknown> = {}) {
  return {
    id: id(8),
    company_id: company,
    customer_id: customer,
    site_id: siteA,
    scope: 'supplier_switch',
    signed_scope_snapshot: [],
    status: 'signed',
    accepted_at: created,
    signed_at: created,
    valid_from: created,
    created_at: created,
    ...changes,
  }
}

async function renderBoard() {
  const stream = await renderToReadableStream(await OperationsSyncPage())
  await stream.allReady
  const html = await new Response(stream).text()
  const article = html.match(/<article\b[^>]*>(.*?)<\/article>/)?.[1]
  expect(article).toContain('Syntetisk synkkund')
  return { html, article }
}

beforeEach(() => {
  backend.guard.mockReset().mockResolvedValue({ userId: id(10) })
  backend.sites = [site(siteA), site(siteB)]
  backend.points = [{
    id: id(6),
    company_id: company,
    customer_id: customer,
    site_id: siteA,
    status: 'active',
    meter_point_id: '735999000000000001',
  }]
  backend.powers = [power()]
  backend.switches = []
  backend.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('company_id')).toBe(`eq.${company}`)
    if (url.pathname === '/rest/v1/customers') {
      return Response.json([{ id: customer, company_id: company, full_name: 'Syntetisk synkkund', created_at: created }])
    }
    expect(url.searchParams.get('customer_id')).toBe(`in.(${customer})`)
    if (url.pathname === '/rest/v1/customer_sites') return Response.json(backend.sites)
    if (url.pathname === '/rest/v1/powers_of_attorney') return Response.json(backend.powers)
    if (url.pathname === '/rest/v1/customer_contracts') {
      return Response.json([{ id: id(9), company_id: company, customer_id: customer, site_id: siteA, status: 'signed', created_at: created }])
    }
    throw new Error('Unexpected read beyond the customer sync board')
  })
})

it('shows one ready customer when the same site has the meter and qualified power of attorney', async () => {
  const { html, article } = await renderBoard()
  expect(article).toContain('Redo för leverantörsbyte')
  expect(html).toMatch(/Redo för leverantörsbyte<\/p><p[^>]*>1<\/p>/)
  expect(backend.guard).toHaveBeenCalledWith('operations.sync')
})

it.each([
  ['a signed power for the other site', { site_id: siteB }],
  ['a legacy site-less power', { site_id: null }],
  ['a facility-data power instead of supplier switch', { scope: 'facility_information_lookup' }],
  ['explicit revocation recorded on a signed row', { revoked_at: '2026-02-01T10:00:00Z' }],
])('does not offer a switch using %s', async (_name, changes) => {
  backend.powers = [power(changes)]
  const { html, article } = await renderBoard()
  expect(article).toContain('Ingen komplett anläggning')
  expect(article).not.toContain('Redo för leverantörsbyte')
  expect(html).toMatch(/Redo för leverantörsbyte<\/p><p[^>]*>0<\/p>/)
})

it('still shows the persisted submitted case while awaiting its external answer', async () => {
  backend.powers = [power({ site_id: siteB })]
  backend.switches = [{
    id: id(11), company_id: company, customer_id: customer, site_id: siteA, status: 'submitted', created_at: created,
  }]
  const { article } = await renderBoard()
  expect(article).toContain('Väntar extern kvittens')
  expect(article).not.toContain('Ingen komplett anläggning')
})

it('rejects an actor lacking access before creating the read model', async () => {
  backend.guard.mockRejectedValueOnce(new Error('operations_sync_access_denied'))
  await expect(OperationsSyncPage()).rejects.toThrow('operations_sync_access_denied')
  expect(backend.fetch).not.toHaveBeenCalled()
})
