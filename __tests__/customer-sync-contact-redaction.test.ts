// H29: the price approver opens Kundsynk through pricing.read, and the database lets every member
// read customer rows. Contact and identity details (e-post, person-/orgnummer, adress) are shown
// only to a viewer who holds customers.read in the selected company, or to a platform admin.
import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OperationsSyncPage from '@/app/admin/operations/sync/page'

type Viewer = { userId: string; permissions: string[]; roles: string[]; isPlatformAdmin: boolean; companyId: string }

const backend = vi.hoisted(() => ({
  viewer: null as unknown as Viewer,
  fetch: vi.fn<typeof fetch>(),
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: vi.fn(async () => backend.viewer),
  requireAdminAccess: vi.fn(async () => backend.viewer),
  isPlatformAdminContext: (input: { isPlatformAdmin?: boolean }) => input.isPlatformAdmin === true,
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
vi.mock('@/lib/masterdata/db', () => ({ listMeteringPointsBySiteIds: vi.fn(async () => []) }))
vi.mock('@/lib/operations/db', () => ({ listAllSupplierSwitchRequests: vi.fn(async () => []) }))
vi.mock('@/lib/cis/db', () => ({
  listAllGridOwnerDataRequests: vi.fn(async () => []),
  listAllMeteringValues: vi.fn(async () => []),
  listAllBillingUnderlays: vi.fn(async () => []),
  listOutboundRequests: vi.fn(async () => []),
}))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1)
const customer = id(2)
const EMAIL = 'syntetisk.kund@example.invalid'
const PERSONAL_NUMBER = '19900101-0017'

async function renderPage(): Promise<string> {
  const stream = await renderToReadableStream(await OperationsSyncPage())
  await stream.allReady
  return new Response(stream).text()
}

function viewer(permissions: string[], isPlatformAdmin = false): Viewer {
  return { userId: id(10), permissions, roles: [], isPlatformAdmin, companyId: company }
}

beforeEach(() => {
  backend.fetch.mockReset().mockImplementation(async (target) => {
    const url = new URL(String(target))
    if (url.pathname === '/rest/v1/customers') {
      return Response.json([{
        id: customer, company_id: company, full_name: 'Syntetisk synkkund', customer_number: 'K-1001',
        email: EMAIL, personal_number: PERSONAL_NUMBER, created_at: '2026-01-01T10:00:00Z',
      }])
    }
    if (url.pathname === '/rest/v1/customer_sites') {
      return Response.json([{
        id: id(3), company_id: company, customer_id: customer, status: 'active', street: 'Syntetgatan 1',
        postal_code: '11111', city: 'Testby', facility_id: 'FAC-1', created_at: '2026-01-01T10:00:00Z',
      }])
    }
    return Response.json([])
  })
})

describe('H29: Kundsynk shows customer contact details only with customer read access', () => {
  it('hides e-post, personnummer and adress from the price approver', async () => {
    // pricing_approver: contracts.read, pricing.read, pricing.publish, reports.read, audit.read
    backend.viewer = viewer(['contracts.read', 'pricing.read', 'pricing.publish', 'reports.read', 'audit.read'])
    const html = await renderPage()
    expect(html).toContain('Syntetisk synkkund')
    expect(html).toContain('K-1001')
    expect(html).not.toContain(EMAIL)
    expect(html).not.toContain(PERSONAL_NUMBER)
    expect(html).not.toContain('Syntetgatan 1')
    expect(html).toContain('Kontaktuppgifter visas för roller med kundläsrätt')
  })

  it('hides them from a viewer who opens the page only through communication.read', async () => {
    backend.viewer = viewer(['communication.read'])
    const html = await renderPage()
    expect(html).not.toContain(EMAIL)
    expect(html).not.toContain(PERSONAL_NUMBER)
  })

  it('shows them to a viewer with customers.read', async () => {
    backend.viewer = viewer(['customers.read'])
    const html = await renderPage()
    expect(html).toContain(EMAIL)
    expect(html).toContain(PERSONAL_NUMBER)
    expect(html).not.toContain('Kontaktuppgifter visas för roller med kundläsrätt')
  })

  it('shows them to a platform admin', async () => {
    backend.viewer = viewer([], true)
    const html = await renderPage()
    expect(html).toContain(EMAIL)
  })
})
