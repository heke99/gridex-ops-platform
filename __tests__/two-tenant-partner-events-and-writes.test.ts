// Two-tenant matrix PAR-05 / PAR-06, real handlers over an in-memory table
// fake that evaluates every filter the code sends (no filter means all rows).
// - PAR-05: GET /api/v1/events lists domain_events of the API client's own
//   company; an integration client of company B never receives an event of
//   company A, also when it names A's customer.
// - PAR-06: POST /api/partner/v1/sites resolves customer_reference inside the
//   client's company before any write; a company B partner client sending a
//   company A customer_reference gets 404 customer_not_found and nothing is
//   inserted. The same reference from a company A client creates the site.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './helpers/supabaseMock'

const id = (n: number) => `19000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const customerRefA = 'customer_a1a1a1a1a1a1a1a1a1a1a1a1'

const io = vi.hoisted(() => ({
  companyId: '',
  tables: {} as Record<string, Row[]>,
  writes: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createFakeSupabase: fake } = await import('./helpers/supabaseMock')
  return {
    supabaseService: {
      from(table: string) {
        const builder = fake({ tables: io.tables }).client.from(table)
        // supabase-js .single() on an existing row behaves like maybeSingle() here.
        return Object.assign(builder, { single: () => builder.maybeSingle() })
      },
    },
  }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({
    ok: true, context: { companyId: io.companyId },
    client: { id: `client-of-${io.companyId.slice(-1)}`, company_id: io.companyId, name: 'Synthetic partner', status: 'active', metadata: {},
      scopes: ['events.read', 'partner_sites.write'] },
  }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
// Idempotency claims are orthogonal to tenant scope; the write itself runs.
vi.mock('@/lib/api/strictRequest', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { companyId: string; customerId: string | null; execute: (claim: { recordId: string }) => Promise<{ statusCode: number; body: unknown }> }) => {
    io.writes.push({ companyId: input.companyId, customerId: input.customerId })
    return { ...await input.execute({ recordId: 'synthetic-claim' }), replayed: false }
  },
}))

let listEvents: typeof import('@/app/api/v1/events/route').GET
let handlePartnerApi: typeof import('@/lib/partner-api/core').handlePartnerApi
beforeAll(async () => {
  ;({ GET: listEvents } = await import('@/app/api/v1/events/route'))
  ;({ handlePartnerApi } = await import('@/lib/partner-api/core'))
}, 120_000)

const event = (eventId: string, companyId: string, customerId: string, label: string) => ({
  id: eventId, company_id: companyId, event_type: 'customer.created', aggregate_type: 'customer', aggregate_id: customerId,
  subject_customer_id: customerId, actor_user_id: null, source: 'synthetic', event_version: 1, idempotency_key: null,
  payload: { customer_reference: label, customer_number: label, status: 'active' },
  occurred_at: '2026-11-01T00:00:00.000Z', created_at: '2026-11-01T00:00:00.000Z',
})

beforeEach(() => {
  io.writes = []
  io.tables = {
    companies: [
      { id: companyA, status: 'active', external_tenant_reference: 'tenant-a' },
      { id: companyB, status: 'active', external_tenant_reference: 'tenant-b' },
    ],
    customers: [
      { id: customerA, company_id: companyA, customer_reference: customerRefA, external_customer_id: 'ext-a', customer_type: 'private', status: 'active' },
      { id: customerB, company_id: companyB, customer_reference: 'customer_b1b1b1b1b1b1b1b1b1b1b1b1', external_customer_id: 'ext-b', customer_type: 'private', status: 'active' },
    ],
    domain_events: [
      event(id(0xa2), companyA, customerA, 'company-a-event'),
      event(id(0xb2), companyB, customerB, 'company-b-event'),
    ],
    customer_sites: [],
  }
})

describe('PAR-05 GET /api/v1/events', () => {
  it('lists only company B events to a company B integration client', async () => {
    io.companyId = companyB
    const response = await listEvents(new NextRequest('https://api.example.test/api/v1/events?limit=10'))
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('company-b-event')
    expect(text).not.toContain('company-a-event')
    expect(text).not.toContain('tenant-a')
  })

  it('lists company A events to a company A integration client (positive control)', async () => {
    io.companyId = companyA
    const response = await listEvents(new NextRequest('https://api.example.test/api/v1/events?limit=10'))
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('company-a-event')
    expect(text).not.toContain('company-b-event')
  })
})

describe('PAR-06 POST /api/partner/v1/sites', () => {
  const createSite = () => handlePartnerApi(new NextRequest('https://ops.example.test/api/partner/v1/sites', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-site-1' },
    body: JSON.stringify({ customer_reference: customerRefA, street: 'Syntetgatan 1', postal_code: '11122', city: 'Synt' }),
  }), 'POST', ['sites'])

  it('returns 404 customer_not_found to a company B client for a company A customer and writes nothing', async () => {
    io.companyId = companyB
    const response = await createSite()
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(text).toContain('customer_not_found')
    expect(text).not.toContain(customerA)
    expect(io.tables.customer_sites).toEqual([])
    expect(io.writes).toEqual([])
  })

  it('creates the site for the same reference from a company A client (positive control)', async () => {
    io.companyId = companyA
    const response = await createSite()
    expect(response.status).toBe(201)
    expect(io.tables.customer_sites).toEqual([expect.objectContaining({ company_id: companyA, customer_id: customerA })])
    expect(io.writes).toEqual([{ companyId: companyA, customerId: customerA }])
  })
})
