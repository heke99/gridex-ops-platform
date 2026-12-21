// Migration 20261222841000 makes the conflict result of the facility completion reachable. Its
// callers must not treat it as success: the website application is not marked verified, and the
// parsed reply does not claim that the grid owner verified the values. Synthetic rows.
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, complete: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table) } }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${decodeURIComponent(url)}`) }, unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminAccess: async () => ({ userId: 'actor-a' }), isPlatformAdminContext: () => false,
  requireCompanyOperationalActionAccess: async () => ({ userId: 'actor-a' }), requirePlatformAdminActionAccess: vi.fn(),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn(), logUsageEvent: vi.fn() }))
vi.mock('@/lib/website/customerApplications', () => ({ repairWebsiteCustomerApplication: vi.fn() }))
vi.mock('@/lib/energy/resolver', () => ({ resolveEnergyContext: vi.fn() }))
vi.mock('@/lib/energy/gridOwnerRequests', () => ({ ensureGridOwnerInformationRequest: vi.fn() }))
vi.mock('@/app/admin/customers/actions.part-2', () => ({ createCustomerGraph: vi.fn() }))
vi.mock('@/app/admin/customers/actions.part-3', () => ({ buildCustomerParamsFromImportRow: vi.fn() }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: vi.fn() }))
vi.mock('@/lib/facility/facilityLookupWorkflow', () => ({ FacilityLookupPostCommitError: class extends Error {} }))
vi.mock('@/lib/customer-operations/facilityResponseOrchestrator', () => ({ completeFacilityLookupAndRunNextSteps: io.complete }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', async (original) => ({
  ...(await original<typeof import('@/lib/grid-owners/platformGridOwnerResolver')>()),
  normalizeGridOwnerIdToOps: async (value: unknown) => value, selectTenantUsableGridOwners: async () => [{ id: 'owner-a' }],
}))

import { markWebsiteApplicationFacilityDataReceivedAction } from '@/app/admin/website-applications/actions'
import { applyManualFacilityResponse } from '@/lib/customer-operations/manualFacilityResponseParser'

const FACILITY = '735999100000000001'
const conflict = { ok: false, requestId: 'request-a', status: 'needs_review', blockerCode: 'facility_identifier_conflict',
  customerId: 'customer-a', customerSiteId: 'site-a', intakeDecision: null, supplierSwitchResult: null }
const request = { id: 'request-a', company_id: 'tenant-a', customer_id: 'customer-a', customer_site_id: 'site-a', grid_owner_id: 'owner-a',
  status: 'waiting_manual_response', facility_verification_status: null }

beforeEach(() => {
  vi.clearAllMocks()
  io.complete.mockResolvedValue(conflict)
  io.db = createFakeDb({
    website_customer_applications: [{ id: 'application-a', company_id: 'tenant-a', customer_id: 'customer-a', customer_site_id: 'site-a',
      status: 'needs_facility_data', payload: {}, timeline: [], audit_log: [], facility_data_verified_at: null, resolution_status: null,
      grid_owner_information_request_id: 'request-a', updated_at: '2026-12-20T10:00:00Z' }],
    grid_owner_information_requests: [{ ...request }],
    customer_sites: [{ id: 'site-a', company_id: 'tenant-a', customer_id: 'customer-a', facility_id: null, grid_area_code: 'ALS', grid_owner_id: 'owner-a', protected_identity: false }],
    platform_grid_areas: [{ id: 'area', grid_area_code: 'ALS', grid_owner_id: 'platform-a', price_area: 'SE3', is_active: true, valid_from: null,
      valid_to: null, platform_grid_owners: { ops_grid_owner_id: 'owner-a', is_active: true } }],
  })
})

it('does not mark the website application verified when the answer was refused, and tells staff why', async () => {
  const form = new FormData()
  form.append('application_id', 'application-a')
  form.append('facility_id', FACILITY)
  const before = structuredClone(io.db.tables)
  await expect(markWebsiteApplicationFacilityDataReceivedAction(form)).rejects.toThrow(
    /^redirect:\/admin\/website-applications\/application-a\?error=Svaret sparades inte\. Anläggnings-ID i svaret skiljer sig/)
  expect(io.complete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'tenant-a', requestId: 'request-a', facilityId: FACILITY }))
  expect(io.db.tables).toEqual(before)
  expect(io.db.writes).toEqual([])
})

it.each([
  ['a conflict', () => io.complete.mockResolvedValue(conflict), ['facility_identifier_conflict']],
  ['a failed completion', () => io.complete.mockRejectedValue(new Error('facility_completion_failed')), ['completion_failed']],
])('does not leave the reply as verified by the grid owner after %s', async (_name, arrange, reasons) => {
  arrange()
  const result = await applyManualFacilityResponse({ companyId: 'tenant-a', request, senderCredible: true,
    extracted: { facility_id: FACILITY, grid_area_code: 'ALS', price_area_code: 'SE3', confidence: 1 } } as Parameters<typeof applyManualFacilityResponse>[0])
  expect(result).toMatchObject({ outcome: 'needs_review', reasons })
  expect(io.complete).toHaveBeenCalledTimes(1)
  expect(io.db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'needs_review', facility_verification_status: null, parsed_payload: { applied: false } })
})
