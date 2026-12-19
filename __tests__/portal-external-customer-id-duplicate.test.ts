// Samlad åtgärdsplan 2026-12-19, plan 4.3 punkt 4.5: the portal resolver must see
// a duplicate external customer id instead of picking the first row (.limit(1)).
// Two companies; synthetic ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Write = { table: string; op: 'insert' | 'update' | 'upsert' | 'delete'; payload: unknown }

const state: { tables: Record<string, Row[]>; writes: Write[]; rpcRows: Row[]; identityUpdateError: Row | null } = {
  tables: {},
  writes: [],
  rpcRows: [],
  identityUpdateError: null,
}

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let op: Write['op'] | null = null
  let limit: number | null = null
  const api = {
    select: () => api,
    eq: (field: string, value: unknown) => {
      filters.push((row) => row[field] === value)
      return api
    },
    not: (field: string) => {
      filters.push((row) => row[field] !== null && row[field] !== undefined)
      return api
    },
    limit: (value: number) => {
      limit = value
      return api
    },
    order: () => api,
    insert: (payload: unknown) => {
      op = 'insert'
      state.writes.push({ table, op, payload })
      return api
    },
    update: (payload: unknown) => {
      op = 'update'
      state.writes.push({ table, op, payload })
      return api
    },
    upsert: (payload: unknown) => {
      op = 'upsert'
      state.writes.push({ table, op, payload })
      return api
    },
    delete: () => {
      op = 'delete'
      state.writes.push({ table, op, payload: null })
      return api
    },
    rows() {
      const rows = (state.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
      return limit === null ? rows : rows.slice(0, limit)
    },
    maybeSingle: async () => ({ data: op ? { id: 'written' } : api.rows()[0] ?? null, error: null }),
    single: async () => ({ data: op ? { id: 'written' } : api.rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: Row | null }) => unknown) => resolve({
      data: op ? [] : api.rows(),
      error: table === 'customer_portal_identities' && op === 'update' ? state.identityUpdateError : null,
    }),
  }
  return api
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async () => ({ data: state.rpcRows, error: null }),
  },
}))

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client-a', company_id: COMPANY_A } }),
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: () => null,
}))

vi.mock('@/lib/customer-portal/customerAssertion', () => ({
  CUSTOMER_ASSERTION_HEADER: 'x-gridex-customer-assertion',
  gateCustomerAssertion: async () => ({ allowed: true }),
}))

const COMPANY_A = '00000000-0000-4000-8000-00000000045a'
const COMPANY_B = '00000000-0000-4000-8000-00000000045b'
const CUSTOMER_A1 = '10000000-0000-4000-8000-0000000045a1'
const CUSTOMER_A2 = '10000000-0000-4000-8000-0000000045a2'
const CUSTOMER_B1 = '10000000-0000-4000-8000-0000000045b1'
const clientA = { id: 'client-a', company_id: COMPANY_A } as never

const identifiers = (externalCustomerId: string) => ({
  externalCustomerId, customerNumber: null, email: null, authUserId: null, customerPortalUserId: null,
})

beforeEach(() => {
  state.writes = []
  state.rpcRows = []
  state.identityUpdateError = null
  state.tables = {
    customers: [
      { id: CUSTOMER_A1, company_id: COMPANY_A, customer_number: 'A-1', email: 'a1@example.test', status: 'active', external_customer_id: 'ext-one' },
      { id: CUSTOMER_A2, company_id: COMPANY_A, customer_number: 'A-2', email: 'a2@example.test', status: 'active', external_customer_id: null },
      { id: CUSTOMER_B1, company_id: COMPANY_B, customer_number: 'B-1', email: 'b1@example.test', status: 'active', external_customer_id: 'ext-one' },
    ],
    customer_profiles: [],
    tenant_portal_customer_links: [],
    customer_portal_identities: [],
    customer_portal_accounts: [],
  }
})

describe('portal resolution by external customer id', () => {
  it('resolves the one customer with the id in the client company (another company with the same id does not count)', async () => {
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client: clientA, identifiers: identifiers('ext-one') })
    expect(result).toMatchObject({ ok: true, customer: { customer_id: CUSTOMER_A1, company_id: COMPANY_A } })
  })

  it('resolves nobody when two customers of the company share the id', async () => {
    state.tables.customers[1].external_customer_id = 'ext-one'
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client: clientA, identifiers: identifiers('ext-one') })
    expect(result.ok).toBe(false)
    expect(state.writes).toEqual([])
  })

  it('resolves nobody when two active portal identities with the id point to different customers', async () => {
    state.tables.customer_portal_identities = [
      { id: 'ident-1', company_id: COMPANY_A, customer_id: CUSTOMER_A1, status: 'active', external_customer_id: 'ext-shared' },
      { id: 'ident-2', company_id: COMPANY_A, customer_id: CUSTOMER_A2, status: 'active', external_customer_id: 'ext-shared' },
    ]
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client: clientA, identifiers: identifiers('ext-shared') })
    expect(result.ok).toBe(false)
  })

  it('still resolves two identity rows of the id that point to the same customer', async () => {
    state.tables.customer_portal_identities = [
      { id: 'ident-1', company_id: COMPANY_A, customer_id: CUSTOMER_A2, status: 'active', external_customer_id: 'ext-same' },
      { id: 'ident-2', company_id: COMPANY_A, customer_id: CUSTOMER_A2, status: 'active', external_customer_id: 'ext-same' },
    ]
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client: clientA, identifiers: identifiers('ext-same') })
    expect(result).toMatchObject({ ok: true, customer: { customer_id: CUSTOMER_A2 } })
  })
})
