import type { FacilityWorkQueueRow } from '@/lib/facility/workQueue'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

// The duplicate customer/site FKs and absent grid-owner FK were independently
// reproduced against the actual PostgREST endpoint with limit=0. This adapter
// returns those observed schema errors and synthetic rows, never live data.
const state = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; select?: string; filters: Array<[string, unknown]> }>,
  failOwners: false,
  requestReadFailure: null as 'joined' | 'both' | null,
  requestStatus: 'waiting_response',
  workQueue: [] as FacilityWorkQueueRow[],
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ userId: 'actor-a', email: 'admin@example.test', permissions: ['customers.write', 'metering.read'] }), isPlatformAdminContext: () => false }))
// Positive manual-form fixtures have the actual command permission.
// The page passes a permission list or a requirement object (customers.intake page key).
const writesCustomers = vi.hoisted(() => async (required: string[] | { anyOf?: string[]; allOf?: string[] }) =>
  (Array.isArray(required) ? required : [...(required.allOf ?? []), ...(required.anyOf ?? [])]).every(permission => permission === 'customers.write'))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: writesCustomers, canPresentOperationalAction: writesCustomers, canPresentAdminLink: () => false }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'company-a' }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: 'company-a', companyName: null, isPlatformAdmin: false }) }))
vi.mock('@/lib/facility/workQueue', () => ({ listFacilityWorkQueue: async () => state.workQueue, facilityMissingFieldLabel: (value: string) => value, facilityStatusLabel: (value: string) => value }))
vi.mock('@/app/admin/facility-requests/actions', () => ({ markFacilityLookupSentManuallyAction: async () => {}, completeFacilityLookupAction: async () => {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: (table: string) => {
  const call: { table: string; select?: string; filters: Array<[string, unknown]> } = { table, filters: [] }
  state.calls.push(call)
  const row = { id: 'request-a', company_id: 'company-a', customer_id: 'customer-a', customer_site_id: 'site-a', grid_owner_id: 'owner-a', status: state.requestStatus, channel: 'manual_phone', requested_fields: ['facility_id'], created_at: '2026-10-01T12:00:00Z', customer: { full_name: 'Syntetisk Kund Alfa' }, site: { street: 'Syntetisk adress Alfa', city: 'Teststad' } }
  const query: Record<string, unknown> = {
    select: (select: string) => { call.select = select; return query },
    eq: (key: string, value: unknown) => { call.filters.push([key, value]); return query },
    in: (key: string, value: unknown) => { call.filters.push([key, value]); return query },
    order: () => query, limit: () => query,
    then: (resolve: (value: unknown) => unknown) => {
      let result: { data: unknown; error: unknown }
      if (table === 'grid_owner_information_requests') {
        const ambiguous = call.select?.includes('customer:customers(') || call.select?.includes('site:customer_sites(')
        const absent = call.select?.includes('grid_owner:grid_owners(')
        const allowedStatuses = call.filters.find(([key]) => key === 'status')?.[1]
        const matchesStatus = !Array.isArray(allowedStatuses) || allowedStatuses.includes(row.status)
        if (state.requestReadFailure === 'both') {
          return Promise.resolve({ data: null, error: { code: '57014', message: 'Synthetic internal read error' } }).then(resolve)
        }
        const forceCompatibilityFallback = state.requestReadFailure === 'joined' && call.select?.includes('customer:')
        result = ambiguous || absent || forceCompatibilityFallback
          ? { data: null, error: { code: absent ? 'PGRST200' : 'PGRST201' } }
          : { data: matchesStatus ? [call.select?.includes('customer:') ? row : { ...row, customer: null, site: null }] : [], error: null }
      } else if (table === 'companies') {
        result = { data: [{ id: 'company-a', status: 'active' }], error: null }
      } else {
        result = state.failOwners
          ? { data: null, error: { code: 'unavailable' } }
          : { data: [{ id: 'owner-a', name: 'Syntetiskt Nät Alfa', ediel_id: '12345', owner_code: 'SYN' }], error: null }
      }
      return Promise.resolve(result).then(resolve)
    },
  }
  return query
} }) }))
import FacilityRequestsPage from '@/app/admin/facility-requests/page'

beforeEach(() => {
  state.calls = []
  state.failOwners = false
  state.requestReadFailure = null
  state.requestStatus = 'waiting_response'
  state.workQueue = []
  vi.stubGlobal('React', React)
})

it('keeps customer, site and grid-owner names with the actual relationship catalog', async () => {
  const html = renderToStaticMarkup(await FacilityRequestsPage())
  expect(html).toContain('Syntetisk Kund Alfa')
  expect(html).toContain('Syntetisk adress Alfa')
  expect(html).toContain('Syntetiskt Nät Alfa')
  const requestCalls = state.calls.filter(call => call.table === 'grid_owner_information_requests')
  expect(requestCalls).toHaveLength(1)
  expect(requestCalls[0].filters).toContainEqual(['company_id', 'company-a'])
  const companyCall = state.calls.find(call => call.table === 'companies')
  expect(companyCall?.filters).toContainEqual(['id', ['company-a']])
  const ownerCall = state.calls.find(call => call.table === 'grid_owners')
  expect(ownerCall?.filters).toContainEqual(['id', ['owner-a']])
})

it('retains the named request and manual forms if shared grid-owner names are unavailable', async () => {
  state.failOwners = true
  const html = renderToStaticMarkup(await FacilityRequestsPage())
  expect(html).toContain('Syntetisk Kund Alfa')
  expect(html).toContain('Markera skickad manuellt')
  expect(html).toContain('Registrera svar från nätägare')
})


it.each(['ready_to_send_manual_email', 'manual_email_queued', 'blocked_missing_poa', 'blocked_missing_grid_owner_contact'])(
  'keeps %s visible without offering a response the database would reject',
  async status => {
    state.requestStatus = status
    const html = renderToStaticMarkup(await FacilityRequestsPage())
    expect(html).toContain('Syntetisk Kund Alfa')
    expect(html).toContain('Markera skickad manuellt')
    expect(html).not.toContain('Registrera svar från nätägare')
  },
)

it('offers response registration for a received request that the database accepts', async () => {
  state.requestStatus = 'received'
  const html = renderToStaticMarkup(await FacilityRequestsPage())
  expect(html).toContain('Syntetisk Kund Alfa')
  expect(html).toContain('Registrera svar från nätägare')
  expect(html).not.toContain('Markera skickad manuellt')
})


it('keeps active requests usable after the compatibility read succeeds', async () => {
  state.requestReadFailure = 'joined'
  const html = renderToStaticMarkup(await FacilityRequestsPage())
  expect(html).toContain('Aktiva nätägarbegäranden')
  expect(html).toContain('Registrera svar från nätägare')
  expect(html).not.toContain('role="alert"')
  const requestCalls = state.calls.filter(call => call.table === 'grid_owner_information_requests')
  expect(requestCalls).toHaveLength(2)
  for (const call of requestCalls) expect(call.filters).toContainEqual(['company_id', 'company-a'])
})

it('distinguishes failed active-request reads from an empty result and preserves the work queue', async () => {
  state.workQueue = [{
    id: 'queue-a',
    companyId: 'company-a',
    customerId: 'queue-customer',
    customerNumber: null,
    customerLabel: 'Separat arbetsköpost',
    siteId: null,
    siteLabel: 'Syntetisk anläggning',
    meteringPointId: null,
    meteringPointLabel: null,
    facilityId: null,
    gridOwnerId: null,
    gridOwnerName: null,
    priceAreaCode: null,
    status: 'needs_facility_data',
    statusLabel: 'Saknar uppgifter',
    priority: 'high',
    missingFields: ['facility_id'],
    nextAction: 'Komplettera uppgifter',
    description: 'Oberoende arbetsköpost',
    createdAt: null,
    updatedAt: null,
    href: '/admin/customers/queue-customer',
  }]
  state.requestStatus = 'completed'
  const empty = renderToStaticMarkup(await FacilityRequestsPage())
  expect(empty).toContain('Separat arbetsköpost')
  expect(empty).not.toContain('Aktiva nätägarbegäranden')
  expect(empty).not.toContain('role="alert"')

  state.requestReadFailure = 'both'
  state.calls = []
  const unavailable = renderToStaticMarkup(await FacilityRequestsPage())
  expect(unavailable).toContain('Separat arbetsköpost')
  expect(unavailable).toContain('Aktiva nätägarbegäranden kunde inte läsas')
  expect(unavailable).toContain('role="alert"')
  expect(unavailable).not.toContain('Synthetic internal read error')
  expect(unavailable).not.toContain('Registrera svar från nätägare')
  const requestCalls = state.calls.filter(call => call.table === 'grid_owner_information_requests')
  expect(requestCalls).toHaveLength(2)
  for (const call of requestCalls) expect(call.filters).toContainEqual(['company_id', 'company-a'])
})

it('shows the message that a registered answer was not saved', async () => {
  const html = renderToStaticMarkup(await FacilityRequestsPage({ searchParams: Promise.resolve({ error: 'Svaret sparades inte.' }) }))
  expect(html).toMatch(/role="alert"[^>]*>Svaret sparades inte\.</)
  expect(renderToStaticMarkup(await FacilityRequestsPage())).not.toContain('Svaret sparades inte')
})
