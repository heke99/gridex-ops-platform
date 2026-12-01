// scenario: K08
// Completing the exact request the company asked for: the page shows only the
// requested field with a persistent label and the affected site, and the action
// sends that request id, site and only those fields to the bound database command.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const id = (n: number) => `5c3e0008-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), siteId = id(3), requestId = id(4), userId = id(5), sessionId = id(6), intentId = id(7)
const io = vi.hoisted(() => ({ rpc: vi.fn(), request: null as null | Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId], requestResponseCustomerIds: [customerId] }),
}))
vi.mock('@/lib/customer-portal/targetedRequest', () => ({ loadPortalTargetedRequest: async () => io.request }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: userId } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: userId, session_id: sessionId } }, error: null }),
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import PortalTargetedRequestPage from '@/app/portal/komplettera/[requestId]/page'
import { submitPortalTargetedRequest } from '@/app/portal/komplettera/[requestId]/actions'

beforeEach(() => {
  io.rpc.mockReset()
  io.request = { id: requestId, customerLabel: 'Kundnummer K-1', siteLabel: 'Synttorget 1, Stockholm', siteId, fields: ['facility_id'] }
})

it('renders only the requested field, labelled, for the request and its site', async () => {
  const html = renderToStaticMarkup(await PortalTargetedRequestPage({ params: Promise.resolve({ requestId }) }))
  expect(html).toContain('Synttorget 1, Stockholm')
  expect(html).toContain(`name="requestId" value="${requestId}"`)
  expect(html).toContain(`name="siteId" value="${siteId}"`)
  expect(html).toContain('Anläggnings-ID')
  expect(html).toContain('name="facility_id"')
  expect(html).not.toContain('name="customer.email"')
  expect(html).not.toContain('name="completion_type"')
})

it('sends exactly the bound request, site and requested field to the database command', async () => {
  io.rpc.mockResolvedValue({ data: { receipt_id: id(8) }, error: null })
  const form = new FormData()
  for (const [key, value] of Object.entries({ requestId, companyId, siteId, intentId, facility_id: ' 735999000000000010 ' })) form.set(key, value)
  expect(await submitPortalTargetedRequest(form)).toEqual({ status: 'saved', receiptId: id(8) })
  expect(io.rpc).toHaveBeenCalledWith('gridex_submit_portal_request_fields_v1', {
    p_actor_user_id: userId, p_session_id: sessionId, p_company_id: companyId, p_request_id: requestId,
    p_expected_site_id: siteId, p_intent_id: intentId, p_fields: { facility_id: '735999000000000010' },
  })
})

it('shows a safe message for an unavailable request', async () => {
  io.request = null
  const html = renderToStaticMarkup(await PortalTargetedRequestPage({ params: Promise.resolve({ requestId }) }))
  expect(html).toContain('Uppgiftsbegäran kan inte öppnas')
  expect(html).not.toContain('<form')
})
