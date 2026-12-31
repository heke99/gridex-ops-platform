import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const request = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const io = vi.hoisted(() => ({
  platform: true, company: '' as string | null, id: '', selected: '',
  filters: [] as string[][], messages: [] as Record<string, unknown>[], reads: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'operator', permissions: [], companyId: io.selected }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: io.selected, isPlatformAdmin: io.platform }),
}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: () => false, canPresentAdminLink: () => false }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
  from(table: string) {
    io.reads.push(table)
    const source = { company_id: io.company, id: io.id, status: 'submitted', request_type: 'switch',
      customer_id: 'customer', site_id: 'site', created_at: '2026-01-01T10:00:00Z' }
    const data = table === 'supplier_switch_requests' || table === 'grid_owner_data_requests' ? source
      : table === 'ediel_messages' ? io.messages : null
    // Deliberately return mixed results, even for an explicit company filter.
    const result = () => Promise.resolve({ data, error: null })
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq(column: string, value: string) { io.filters.push([table, column, value]); return q },
      maybeSingle: result, then: (resolve: (value: unknown) => unknown) => result().then(resolve),
    }
    return q
  },
}) }))
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not-found') } }))
vi.mock('@/lib/operations/db', () => ({ listPowersOfAttorneyByCustomerId: async () => [], listSupplierSwitchEventsByRequestIds: async () => [] }))
vi.mock('@/lib/masterdata/db', () => ({ listMeteringPointsBySiteIds: async () => [], listGridOwners: async () => [] }))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({ withEarlyStartEvidence: async (rows: unknown[]) => rows }))
vi.mock('@/lib/ediel/operations/moveInWatch', () => ({ readMoveInWatch: async () => null }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/CustomerName', () => ({ default: () => null }))
vi.mock('@/components/admin/operations/SwitchFollowUp', () => ({ default: () => null }))
vi.mock('@/components/admin/operations/SwitchT24Panel', () => ({ default: () => null, readSwitchT24Observation: async () => null }))
vi.mock('@/components/admin/operations/Z03InvoiceePanel', () => ({ default: () => null, readZ03InvoiceeForSwitch: async () => null }))
vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: vi.fn(), updateOutboundRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/operations/actions', () => ({ finalizeSupplierSwitchExecutionAction: vi.fn(), retryOutboundFromSwitchDetailAction: vi.fn(), updateSupplierSwitchStatusFromAdminAction: vi.fn(), validateSupplierSwitchBeforeProcessingAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareSwitchZ03Action: vi.fn(), prepareSwitchZ05Action: vi.fn(), prepareSwitchZ09Action: vi.fn(), sendEdielMessageAction: vi.fn() }))

import Page from '@/app/admin/operations/switches/[id]/page'
import { loadGridOwnerRequestForAdmin } from '@/lib/ediel/loadGridOwnerRequestForAdmin'

const switchPage = () => Page({ params: Promise.resolve({ id: request.toUpperCase() }) })
beforeEach(() => {
  vi.stubGlobal('React', React)
  Object.assign(io, { platform: true, selected: b, company: a, id: request, filters: [], reads: [] })
  io.messages = [[a, request, 'OWN-ROW'], [b, request, 'FOREIGN-ROW'], [a, other, 'OTHER-REQUEST'], [null, request, 'UNASSIGNED']]
    .map(([company, parent, ref]) => ({
      company_id: company, switch_request_id: parent, grid_owner_data_request_id: parent,
      external_reference: ref, id: ref, status: 'sent', direction: 'outbound', message_family: 'PRODAT',
      message_code: 'Z03', environment: 'test', created_at: '2026-01-01T10:00:00Z',
    }))
})
afterEach(() => { vi.unstubAllGlobals() })

it('binds the platform switch timeline to the actual case company and switch', async () => {
  const html = renderToStaticMarkup(await switchPage())
  expect(html).toContain('OWN-ROW')
  for (const ref of ['FOREIGN-ROW', 'OTHER-REQUEST', 'UNASSIGNED']) expect(html).not.toContain(ref)
  expect(io.filters).toContainEqual(['ediel_messages', 'company_id', a])
  expect(io.filters).toContainEqual(['ediel_messages', 'switch_request_id', request])
})

it.each([true, false])('keeps only messages belonging to the exact grid-owner request, platform=%s', async platform => {
  io.platform = platform
  if (!platform) io.selected = a
  const page = await loadGridOwnerRequestForAdmin(request.toUpperCase())
  expect((await page?.readRequestMessages())?.map(m => m.id)).toEqual(['OWN-ROW'])
  expect(io.filters).toContainEqual(['ediel_messages', 'company_id', a])
  expect(io.filters).toContainEqual(['ediel_messages', 'grid_owner_data_request_id', request])
})

it('rejects a foreign parent for a tenant with another active membership', async () => {
  io.platform = false
  expect(await loadGridOwnerRequestForAdmin(request)).toBeNull()
  await expect(switchPage()).rejects.toThrow('not-found')
  for (const table of ['grid_owner_data_requests', 'supplier_switch_requests']) expect(io.filters).toContainEqual([table, 'company_id', b])
  expect(io.reads).not.toContain('ediel_messages')
})

it('rejects a mismatched parent id before either timeline query', async () => {
  io.id = other
  expect(await loadGridOwnerRequestForAdmin(request)).toBeNull()
  await expect(switchPage()).rejects.toThrow('not-found')
  expect(io.reads).not.toContain('ediel_messages')
})

it('does not request company messages without a company on the parent', async () => {
  io.company = null
  const page = await loadGridOwnerRequestForAdmin(request)
  expect(await page?.readRequestMessages()).toEqual([])
  await switchPage()
  expect(io.reads).not.toContain('ediel_messages')
})
