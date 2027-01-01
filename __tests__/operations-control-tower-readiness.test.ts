import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import AdminOperationsPage from '@/app/admin/operations/page'

const fixture = vi.hoisted(() => ({
  guard: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
}))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/outbound/BillingExportQueueForm', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: async () => false, canPresentAdminAction: async () => false }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: fixture.guard }))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId, isPlatformAdmin: false }),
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
vi.mock('@/lib/masterdata/db', () => ({ listMeteringPointsBySiteIds: async () => [meteringPoint] }))
vi.mock('@/lib/ediel/summary', () => ({ getEdielSummary: async () => ({ totalMessages: 0 }) }))
vi.mock('@/lib/operations/switchActivationPresentation', () => ({
  readSwitchActivationPresentation: async () => ({ byRequestId: {}, unavailable: false }),
}))
vi.mock('@/lib/operations/db', () => ({
  listAllOperationTasks: async () => ({ tasks: [], page: 1, pages: 1, total: 0, open: 0, blocked: 0 }),
  listAllSupplierSwitchRequests: async () => [request],
  listPowersOfAttorneyByCustomerIds: async () => [power],
  listSupplierSwitchEventsByRequestIds: async () => [],
}))
vi.mock('@/lib/cis/db', () => ({
  listAllBillingUnderlays: async () => [],
  listAllGridOwnerDataRequests: async () => [],
  listAllMeteringValues: async () => [],
  listAllPartnerExports: async () => [],
  listPartnerExportsForUnderlays: async () => [],
  listOutboundRequests: async () => [],
}))
vi.mock('@/app/admin/operations/control-actions', () => ({
  bulkQueueReadyBillingExportsAction: async () => { throw new Error('Unexpected billing action') },
  runOperationsAutomationSweepAction: async () => { throw new Error('Unexpected sweep action') },
}))
vi.mock('@/app/admin/operations/actions', () => ({
  archiveSupplierSwitchEventFromAdminAction: async () => { throw new Error('Unexpected archive action') },
}))

const id = (serial: number) => `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const companyId = id(1)
const customerId = id(2)
const siteId = id(3)
const recordTime = '2026-01-01T10:00:00Z'
const site = {
  id: siteId, company_id: companyId, customer_id: customerId, site_name: 'Testanläggningen',
  status: 'active', grid_owner_id: id(4), grid_area_code: 'TST', price_area_code: 'SE3',
  created_at: recordTime, updated_at: recordTime,
}
const meteringPoint = {
  id: id(5), site_id: siteId, company_id: companyId, customer_id: customerId,
  meter_point_id: '735999000000000006', status: 'active',
}
const power = {
  id: id(6), site_id: siteId, company_id: companyId, customer_id: customerId,
  scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed', accepted_at: recordTime, signed_at: recordTime,
  valid_from: recordTime, created_at: recordTime,
}
const request = {
  id: id(7), site_id: siteId, company_id: companyId, customer_id: customerId,
  status: 'draft', request_type: 'switch', created_at: recordTime,
}

type SiteSupplyFields = {
  current_supplier_name: string | null
  current_supplier_unknown: boolean
  move_in_date: string | null
}

function useSiteProjection(supply: SiteSupplyFields) {
  const record: Record<string, unknown> = { ...site, ...supply }
  fixture.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    expect(url.pathname).toBe('/rest/v1/customer_sites')
    expect(url.searchParams.get('company_id')).toBe(`eq.${companyId}`)
    expect(init?.method).toBe('GET')
    const fields = url.searchParams.get('select')?.split(',') ?? []
    return Response.json([Object.fromEntries(fields.map(field => [field, record[field]]))])
  })
}

beforeEach(() => {
  fixture.guard.mockReset().mockResolvedValue({ companyId, userId: id(8) })
  fixture.fetch.mockReset()
})

it.each([
  { current_supplier_name: 'Syntetisk leverantör', current_supplier_unknown: false },
  { current_supplier_name: null, current_supplier_unknown: true },
])('uses the stored current supplier or explicit unknown flag with a recorded move-in date', async (supply) => {
  useSiteProjection({ ...supply, move_in_date: '2026-12-01' })
  const html = renderToStaticMarkup(await AdminOperationsPage())
  expect(html).toContain('Redo switch saknar outbound')
  expect(html).not.toContain('Switch blockerad för Testanläggningen')
  expect(html).not.toContain('Nuvarande leverantör saknas')
  expect(html).not.toContain('Inflyttningsdatum saknas')
  expect(fixture.guard).toHaveBeenCalledWith('operations.control_tower')
})

it('retains both actual missing-field blockers when confirmed by the database result', async () => {
  useSiteProjection({ current_supplier_name: null, current_supplier_unknown: false, move_in_date: null })
  const html = renderToStaticMarkup(await AdminOperationsPage())
  expect(html).toContain('Switch blockerad för Testanläggningen')
  expect(html).toContain('Nuvarande leverantör saknas')
  expect(html).toContain('Inflyttningsdatum saknas')
  expect(html).not.toContain('Redo switch saknar outbound')
})
