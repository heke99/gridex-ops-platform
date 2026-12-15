// scenario: K06, K22
// K06: the Status page gives a specific information request a direct action
// with the affected site and the requested field, not only a generic link.
// K22: answered/closed requests are filtered in the database before the page
// limit, so they never sit under "Öppna uppgiftsbegäranden".
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const id = (n: number) => `5c3e0006-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1)
const customerId = id(2)
const siteId = id(10)
const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), responders: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({
    companyId, customerIds: [customerId], requestResponseCustomerIds: io.responders,
    customers: [{ id: customerId, customer_number: 'K-1001' }],
  }),
  countPortalContracts: async () => 1,
  listPortalOpenCases: async () => ({ cases: [], nextCursor: null, continued: false, count: 0, unavailable: false }),
}))
vi.mock('@/lib/customer-portal/caseProjection', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/caseProjection')>(),
  customerMayReadPortalRecords: async () => true,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://portal-status.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})

import PortalStatusPage from '@/app/portal/status/page'

const request = (n: number, status: string) => ({
  id: id(100 + n), company_id: companyId, customer_id: customerId, site_id: siteId, metering_point_id: null,
  request_type: 'website_customer_onboarding', target_party_type: 'customer', status,
  requested_data_categories: ['facility_id'], notes: null, automation_origin: 'website_customer_application',
  created_at: '2026-11-20T10:00:00Z', updated_at: `2026-11-2${n}T10:00:00Z`,
})
const stored = [request(1, 'completed'), request(2, 'draft'), request(3, 'closed'), request(4, 'cancelled')]
const requestReads: URL[] = []

beforeEach(() => {
  requestReads.length = 0
  io.fetch.mockImplementation(async (target) => {
    const url = new URL(String(target))
    if (url.pathname.endsWith('/customer_sites')) {
      return Response.json([{ id: siteId, customer_id: customerId, street: 'Synttorget 1', postal_code: '11122', city: 'Stockholm', facility_id: null, site_name: null }])
    }
    expect(url.pathname).toBe('/rest/v1/customer_info_requests')
    requestReads.push(url)
    const excluded = url.searchParams.get('status')?.match(/^not\.in\.\((.*)\)$/)?.[1]?.split(',') ?? []
    const rows = stored.filter(row => !excluded.includes(row.status))
    return new Response(JSON.stringify(rows), { headers: { 'content-type': 'application/json', 'content-range': `0-${rows.length - 1}/${rows.length}` } })
  })
})

it('filters completed, closed and cancelled requests in the query before the limit', async () => {
  io.responders = [customerId]
  const html = renderToStaticMarkup(await PortalStatusPage())
  expect(requestReads).toHaveLength(1)
  expect(requestReads[0].searchParams.get('status')).toBe('not.in.(completed,closed,cancelled)')
  expect(requestReads[0].searchParams.get('company_id')).toBe(`eq.${companyId}`)
  expect(html.match(/Svara på uppgiftsbegäran/g) ?? []).toHaveLength(1)
  expect(html).not.toContain(id(101))
  expect(html).not.toContain(id(103))
})

it('links the open request directly with its site and requested field', async () => {
  io.responders = [customerId]
  const html = renderToStaticMarkup(await PortalStatusPage())
  expect(html).toContain(`href="/portal/komplettera/${id(102)}"`)
  expect(html).toContain('Synttorget 1, 11122, Stockholm')
  expect(html).toContain('Anläggnings-ID')
})

it('does not offer a response link to a customer without response rights', async () => {
  io.responders = []
  const html = renderToStaticMarkup(await PortalStatusPage())
  expect(html).not.toContain('/portal/komplettera/')
})

it('never shows staff notes on a request to the customer', async () => {
  io.responders = []
  const staffNote = 'Granska och skicka när fullmakt/rutt är klar.'
  stored[1] = { ...request(2, 'draft'), request_type: 'grid_owner_data_request', notes: staffNote as never }
  try {
    const html = renderToStaticMarkup(await PortalStatusPage())
    expect(html).not.toContain(staffNote)
  } finally {
    stored[1] = request(2, 'draft')
  }
})
