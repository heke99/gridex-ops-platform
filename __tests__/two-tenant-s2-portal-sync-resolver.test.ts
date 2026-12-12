// Two-tenant step 2: POST /api/v1/customer/sync resolves the customer from
// payload identifiers through requireCustomerPortalApiContextForIdentifiers
// (mode 'link', identifier-bound write allowed) and the real resolvePortalCustomer.
// A company B client presenting a company A customer's external id, customer
// number, e-mail or portal user never resolves, links or writes the company A
// customer: every lookup is bound to the authenticated client's company.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Write = { table: string; op: string; payload: unknown }
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, writes: [] as Write[], clientCompany: '' }))

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let op: string | null = null
  let limit: number | null = null
  const record = (kind: string) => (payload: unknown) => { op = kind; state.writes.push({ table, op: kind, payload }); return api }
  const api = {
    select: () => api,
    eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return api },
    in: (field: string, values: unknown[]) => { filters.push(row => values.includes(row[field])); return api },
    not: (field: string) => { filters.push(row => row[field] !== null && row[field] !== undefined); return api },
    ilike: (field: string, value: string) => { filters.push(row => String(row[field]).toLowerCase() === value.toLowerCase()); return api },
    or: () => api, order: () => api, is: () => api,
    limit: (value: number) => { limit = value; return api },
    insert: record('insert'), update: record('update'), upsert: record('upsert'), delete: () => record('delete')(null),
    rows() { const rows = (state.tables[table] ?? []).filter(row => filters.every(filter => filter(row))); return limit === null ? rows : rows.slice(0, limit) },
    maybeSingle: async () => ({ data: op ? { id: 'written' } : api.rows()[0] ?? null, error: null }),
    single: async () => ({ data: op ? { id: 'written' } : api.rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: op ? [] : api.rows(), error: null }),
  }
  return api
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => builder(table),
  rpc: async (name: string, args: Row) => { state.writes.push({ table: `rpc:${name}`, op: 'rpc', payload: args }); return { data: [], error: null } },
} }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client', company_id: state.clientCompany, scopes: ['customer_sync.write'] } }),
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/customerAssertion', () => ({
  CUSTOMER_ASSERTION_HEADER: 'x-gridex-customer-assertion',
  gateCustomerAssertion: async () => ({ allowed: true, verified: true }),
}))

const COMPANY_A = '1e000000-0000-4000-8000-00000000000a'
const COMPANY_B = '1e000000-0000-4000-8000-00000000000b'
const CUSTOMER_A1 = '1e000000-0000-4000-8000-0000000000a1'
const USER_A = '1e000000-0000-4000-8000-0000000000e1'

beforeEach(() => {
  state.writes = []
  state.tables = {
    customers: [{ id: CUSTOMER_A1, company_id: COMPANY_A, customer_number: 'A-1001', external_customer_id: 'web-a-1001', email: 'endast-a@example.test', status: 'active' }],
    customer_profiles: [],
    tenant_portal_customer_links: [{ id: 'link-a', company_id: COMPANY_A, customer_id: CUSTOMER_A1, provider: 'gridex_website', external_customer_id: 'web-a-1001', status: 'active' }],
    customer_portal_identities: [{ id: 'ident-a', company_id: COMPANY_A, customer_id: CUSTOMER_A1, provider: 'gridex_website', status: 'active',
      external_customer_id: 'web-a-1001', email: 'endast-a@example.test', auth_user_id: USER_A, customer_portal_user_id: USER_A, match_strength: 'strong', match_method: 'test' }],
    customer_portal_accounts: [{ id: 'acct-a', company_id: COMPANY_A, customer_id: CUSTOMER_A1, portal_user_id: USER_A, user_id: USER_A, status: 'active', is_active: true }],
  }
})

const presented = {
  'external customer id': { external_customer_id: 'web-a-1001' },
  'customer number': { customer_number: 'A-1001' },
  'e-mail': { email: 'endast-a@example.test' },
  'portal user': { authenticated_user_reference: USER_A },
}

async function resolveAs(companyId: string, payload: Row) {
  state.clientCompany = companyId
  const { requireCustomerPortalApiContextForIdentifiers, portalIdentifiersFromPayload } = await import('@/lib/customer-portal/externalApi')
  return requireCustomerPortalApiContextForIdentifiers(
    new NextRequest('https://app.gridex.se/api/v1/customer/sync', { method: 'POST' }),
    portalIdentifiersFromPayload({ ...payload, company_id: COMPANY_A }), ['customer_sync.write'], { mode: 'link', allowIdentifierBoundWrite: true })
}

describe('customer sync identifier resolution', () => {
  it.each(Object.entries(presented))('a company B client presenting the company A %s never resolves or writes the company A customer', async (_label, payload) => {
    const context = await resolveAs(COMPANY_B, payload)
    if (context.ok) {
      expect(context.identity.company_id).toBe(COMPANY_B)
      expect(context.identity.customer_id).not.toBe(CUSTOMER_A1)
    }
    expect(JSON.stringify(state.writes)).not.toContain(CUSTOMER_A1)
    expect(JSON.stringify(state.writes)).not.toContain(COMPANY_A)
  }, 120_000)

  it('the company A client resolves its own customer by external id (positive control)', async () => {
    const context = await resolveAs(COMPANY_A, presented['external customer id'])
    expect(context.ok).toBe(true)
    if (context.ok) expect(context.identity.customer_id).toBe(CUSTOMER_A1)
  }, 120_000)
})
