import fs from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
const ids = vi.hoisted(() => ({
  actor: '66000000-0000-4000-8000-000000000001', company: '66000000-0000-4000-8000-000000000002',
  anotherCompany: '66000000-0000-4000-8000-000000000003', request: '66000000-0000-4000-8000-000000000004',
}))
const io = vi.hoisted(() => ({ forecast: false, state: "pending", origin: "staff_bulk_metering_v1", cancelled: false, monthly: false, platform: false, companyId: ids.company, permissions: ['metering.write'], failed: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string) => { if ((io.monthly || io.forecast) && name === 'gridex_read_e66_request_correlation_reviews_v1') return {data: [], error: null}; throw new Error('An ordinary non-metering request must not read E66 history') } } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ permissions: io.permissions, userId: ids.actor }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: io.platform, companyId: io.companyId }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('header', null, title) }))
vi.mock('@/components/admin/CustomerName', () => ({ default: () => 'Syntetisk kund' }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not-found') } }))
vi.mock('@/app/admin/cis/actions', () => ({ updateGridOwnerDataRequestStatusAction: vi.fn(), updateOutboundRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE66Action: vi.fn(), prepareUtiltsE73Action: vi.fn(), sendEdielMessageAction: vi.fn() }))
vi.mock('@/lib/masterdata/db', () => ({ listGridOwners: async () => [], listMeteringPointsBySiteIds: async () => [] }))
vi.mock('@/lib/cis/db', () => ({ listOutboundDispatchEventsByRequestIds: async () => [], listOutboundRequestsByCustomerId: async () => [] }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: ids.actor, email: 'operator@example.test' } } }) },
  from: (table: string) => {
    const data = table === 'grid_owner_data_requests' ? { id: ids.request, customer_id: 'synthetic-customer', company_id: ids.company, status: io.cancelled ? 'cancelled' : io.failed ? 'failed' : io.state, failure_reason: io.failed ? 'STORED-NETOWNER-TRANSPORT-DIAGNOSTIC' : null, authorization_document_id: 'synthetic-document', request_scope: io.monthly || io.forecast ? 'meter_values' : 'RAW-REQUEST-SCOPE', notes: 'Kunden behöver komplettera fullmakten.', created_at: '2026-11-15T08:00:00Z', request_payload: io.monthly ? {
      billing_month: '2026-07', time_zone: 'Europe/Stockholm',
      requested_period_start: '2026-06-30T22:00:00.000Z', requested_period_end: '2026-07-31T22:00:00.000Z',
    } : io.forecast ? { requestedMessageCode: 'S02' } : { marker: 'RAW-REQUEST-MARKER' },
    ...(io.monthly ? {
      metering_point_id: 'point', automation_origin: io.origin,
      automation_key: `meter-values:${ids.company}:point:2026-07`,
      requested_period_start:'2026-06-30', requested_period_end:'2026-07-31',
    } : {}), response_payload: { marker: 'RAW-RESPONSE-MARKER' } } : table === 'customer_authorization_documents' ? { id: 'synthetic-document', title: 'Signerad fullmakt', file_name: 'fullmakt.pdf' } : []
    const q = { select: () => q, eq: () => q, order: () => q, maybeSingle: async () => ({ data, error: null }), then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) }
    return q
  },
}) }))
import Page from '@/app/admin/operations/grid-owner-requests/[id]/page'
beforeEach(() => { io.state = 'pending'; io.forecast = false; io.origin = 'staff_bulk_metering_v1'; io.cancelled = false; io.monthly = false; io.platform = false; io.companyId = ids.company; io.permissions = ['metering.write']; io.failed = false; vi.stubGlobal('React', React) })
it('omits payloads and technical controls from server HTML for an ordinary company', async () => {
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  if (process.env.GRIDEX_UI_FIXTURE_DIR) fs.writeFileSync(`${process.env.GRIDEX_UI_FIXTURE_DIR}/grid-owner-company.html`, html)
  expect(html).toContain('Syntetisk kund')
  expect(html).toContain('/api/admin/customer-documents/synthetic-document?mode=open')
  expect(html).toContain('Spara status')
  for (const text of ['RAW-REQUEST-MARKER', 'RAW-RESPONSE-MARKER', 'RAW-REQUEST-SCOPE', 'UTILTS', 'Payloads', 'Förbered E73', 'dispatch_step']) expect(html).not.toContain(text)
})
it('retains raw diagnostics in a collapsed superadmin disclosure', async () => {
  io.platform = true
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  if (process.env.GRIDEX_UI_FIXTURE_DIR) fs.writeFileSync(`${process.env.GRIDEX_UI_FIXTURE_DIR}/grid-owner-platform.html`, html)
  expect(html).toContain('RAW-REQUEST-MARKER')
  expect(html).toContain('RAW-RESPONSE-MARKER')
  // The diagnostic fixture uses RAW-REQUEST-SCOPE, rejected by the supplier queue.
  expect(html).not.toContain('Begär mätvärden<')
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Tekniska uppgifter/)
})
it('denies a direct link to a request from another company', async () => {
  io.companyId = ids.anotherCompany
  await expect(Page({ params: Promise.resolve({ id: ids.request }) })).rejects.toThrow('not-found')
})

it('keeps the status form hidden for a read-only company operator', async () => {
  io.permissions = ['metering.read']
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  expect(html).not.toContain('Spara status')
  expect(html).toContain('Svar mottaget')
  expect(html).toContain('Kunden behöver komplettera fullmakten.')
})

it('keeps the saved transport diagnostic in platform HTML and the safe failed-request next step in company HTML', async () => {
  io.failed = true
  const params = Promise.resolve({ id: ids.request })
  const company = renderToStaticMarkup(await Page({ params }))
  expect(company).toContain('Begäran misslyckades.')
  expect(company).toContain('Signerad fullmakt')
  expect(company).toContain('Kunden behöver komplettera fullmakten.')
  expect(company).toContain('Spara status')
  expect(company).not.toContain('STORED-NETOWNER-TRANSPORT-DIAGNOSTIC')
  expect(company).toContain('name="original_status"')
  io.platform = true
  const platform = renderToStaticMarkup(await Page({ params }))
  expect(platform).toContain('STORED-NETOWNER-TRANSPORT-DIAGNOSTIC')
})

it.each([false,true])('shows the Swedish request month for platform=%s', async platform => {
  io.platform = platform
  io.monthly = true
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  expect(html).toContain(platform
    ? '2026-07-01 → 2026-07-31'
    : 'Period: 2026-07-01 – 2026-07-31')
  if (io.cancelled) expect(html).not.toContain('Begär mätvärden<')
  expect(html).toContain('2026-07-01')
  expect(html).toContain('2026-07-31')
  if (!platform) expect(html).not.toContain('2026-06-30')
})

it('offers the supplier request without a prohibited outgoing E66 action', async () => {
  io.origin = 'metering_market_data_autopilot_v1'
  io.platform = true
  io.monthly = true
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  expect(html).toContain('Begär mätvärden<')
  expect(html).not.toContain('Förbered E66')
  expect(html).not.toContain('name="quantity"')
})

it.each([false,true])('preserves Stockholm history after cancellation for platform=%s', async platform => {
  io.platform = platform
  io.monthly = true
  io.origin = 'metering_market_data_autopilot_v1'
  io.cancelled = true
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ids.request }) }))
  expect(html).toContain(platform
    ? '2026-07-01 → 2026-07-31'
    : 'Period: 2026-07-01 – 2026-07-31')
  if (io.cancelled) expect(html).not.toContain('Begär mätvärden<')
  expect(html).toContain('2026-07-01')
  expect(html).toContain('2026-07-31')
  if (!platform) expect(html).not.toContain('2026-06-30')
})

it.each(['staff_bulk_metering_v1','customer_document_e73_calendar_v1'])('keeps %s in the dispatch flow that has the required token or environment',async origin=>{
  io.platform=true
  io.monthly=true
  io.origin=origin
  const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:ids.request})}))
  expect(html).not.toContain('Begär mätvärden<')
})

it.each(['sent','failed','received','rejected','cancelled'])('offers no new E73 for %s requests',async state=>{
  io.platform = true
  io.forecast = true
  io.state = state
  const html = renderToStaticMarkup(await Page({params: Promise.resolve({id:ids.request})}))
  expect(html).not.toContain('Begär mätvärden<')
})
it('keeps S02 forecast requests free from E66 promises',async()=>{
  io.platform = true
  io.forecast = true
  const html = renderToStaticMarkup(await Page({params:Promise.resolve({id:ids.request})}))
  expect(html).toContain('Begär mätvärden<')
  expect(html).not.toContain('Nätägaren svarar med mätvärden i E66')
})
