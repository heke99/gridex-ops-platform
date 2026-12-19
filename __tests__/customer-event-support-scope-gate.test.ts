// Support cases created from customer events belong to the opt-in customer
// support module: a credential without customer_support.write must be refused
// before any event, domain event or support case is written.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const TENANT = '0000000a-0000-4000-8000-000000000000'
const CLIENT = '0000000c-0000-4000-8000-000000000000'
const CUSTOMER = '000000a1-0000-4000-8000-000000000000'

const io = vi.hoisted(() => ({
  scopes: ['website_events.write'] as string[],
  recorded: 0,
  supportCases: 0,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({
    ok: true, client: { id: CLIENT, company_id: TENANT, scopes: io.scopes }, context: { companyId: TENANT }, rateLimit: null,
  }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/customerEvents', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/customerEvents')>(),
  recordWebsiteCustomerEvent: async () => {
    io.recorded += 1
    return { event_reference: 'evt', event_type: 'customer.support_request', replayed: false, _internal_customer_id: CUSTOMER }
  },
}))
vi.mock('@/lib/customer-cases/support', () => ({
  createSupportCaseFromCustomerEvent: async () => { io.supportCases += 1; return { reused: false } },
}))

const { POST: postEvents } = await import('@/app/api/v1/events/route')
const { POST: postCustomerEvents } = await import('@/app/api/v1/website/customer-events/route')

function request(path: string, eventType: string) {
  return new NextRequest(`https://app.gridex.se${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-support-key-0001' },
    body: JSON.stringify({
      event_type: eventType, event_reference: 'synthetic-ref', occurred_at: '2026-11-01T08:00:00Z',
      customer: { external_customer_id: 'synthetic-external' }, subject: { type: 'customer' }, data: {},
    }),
  })
}

const routes = [
  ['/api/v1/events', postEvents],
  ['/api/v1/website/customer-events', postCustomerEvents],
] as const

beforeEach(() => {
  io.scopes = ['website_events.write']
  io.recorded = 0
  io.supportCases = 0
})

describe.each(routes)('support events on %s', (path, post) => {
  it('refuses a support event without customer_support.write before any write', async () => {
    const response = await post(request(path, 'customer.support_request'))
    expect(response.status).toBe(403)
    expect((await response.json()).error.code).toBe('api_scope_missing')
    expect(io.recorded).toBe(0)
    expect(io.supportCases).toBe(0)
  })

  it('creates the support case when the credential has customer_support.write', async () => {
    io.scopes = ['website_events.write', 'customer_support.write']
    const response = await post(request(path, 'customer.support_request'))
    expect(response.status).toBe(200)
    expect(io.recorded).toBe(1)
    expect(io.supportCases).toBe(1)
  })

  it('keeps ordinary events working without the support scope', async () => {
    const response = await post(request(path, 'customer.synthetic_review'))
    expect(response.status).toBe(200)
    expect(io.recorded).toBe(1)
    expect(io.supportCases).toBe(0)
  })
})
