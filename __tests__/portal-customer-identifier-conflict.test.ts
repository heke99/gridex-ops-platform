// H25: a customer event (and every portal API call) names its customer with several identifiers.
// When they point at different customers of the same company, the resolver must refuse instead
// of attributing the call to whichever identifier it happens to try first.
import { beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'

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
    rpc: async (_name: string, args: Row) => ({ data: canonicalCandidates(args), error: null }),
  },
}))


// Stand-in for resolve_portal_customer_identity_v1: one row per customer, scored by matched factors.
function canonicalCandidates(args: Row): Row[] {
  return (state.tables.customers ?? [])
    .filter((row) => row.company_id === args.p_company_id)
    .map((row) => ({
      ...row,
      matched_factor_count: Number(Boolean(args.p_email) && row.email === args.p_email)
        + Number(Boolean(args.p_customer_number) && row.customer_number === args.p_customer_number),
    }))
    .filter((row) => row.matched_factor_count > 0)
    .sort((a, b) => b.matched_factor_count - a.matched_factor_count)
}

const COMPANY = '00000000-0000-4000-8000-00000000000a'
const CUSTOMER_X = '10000000-0000-4000-8000-0000000000a1'
const CUSTOMER_Y = '10000000-0000-4000-8000-0000000000a2'
const client = { id: 'client-a', company_id: COMPANY } as never

function identifiers(overrides: Record<string, string | null>) {
  return { externalCustomerId: null, customerNumber: null, email: null, authUserId: null, customerPortalUserId: null, ...overrides }
}

beforeEach(() => {
  state.writes = []
  state.rpcRows = []
  state.identityUpdateError = null
  state.tables = {
    customers: [
      { id: CUSTOMER_X, company_id: COMPANY, customer_number: 'K-X', email: 'x@example.test', status: 'active' },
      { id: CUSTOMER_Y, company_id: COMPANY, customer_number: 'K-Y', email: 'y@example.test', status: 'active' },
    ],
    customer_profiles: [],
    tenant_portal_customer_links: [
      { id: 'link-x', company_id: COMPANY, customer_id: CUSTOMER_X, external_customer_id: 'web-X', provider: 'gridex_website', status: 'active' },
    ],
    customer_portal_identities: [],
    customer_portal_accounts: [],
  }
})

describe('H25: conflicting customer identifiers are refused', () => {
  it.each([
    ['external id of X and customer number of Y', { externalCustomerId: 'web-X', customerNumber: 'K-Y' }],
    ['e-mail of X and customer number of Y', { email: 'x@example.test', customerNumber: 'K-Y' }],
    ['external id of X and e-mail of Y', { externalCustomerId: 'web-X', email: 'y@example.test' }],
  ])('%s', async (_name, overrides) => {
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client, identifiers: identifiers(overrides) })
    expect(result).toMatchObject({ ok: false, status: 409, code: 'customer_identifier_conflict' })
    expect(state.writes).toEqual([])
  })

  it('still resolves when every identifier names the same customer', async () => {
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({
      client,
      identifiers: identifiers({ externalCustomerId: 'web-X', customerNumber: 'K-X', email: 'x@example.test' }),
    })
    expect(result).toMatchObject({ ok: true, customer: { customer_id: CUSTOMER_X } })
  })

  it('still resolves when a secondary identifier matches no customer', async () => {
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({
      client,
      identifiers: identifiers({ externalCustomerId: 'web-X', email: 'new-address@example.test' }),
    })
    expect(result).toMatchObject({ ok: true, customer: { customer_id: CUSTOMER_X } })
  })

  it('still resolves a single identifier', async () => {
    const { resolvePortalCustomer } = await import('@/lib/customer-portal/customerResolver')
    const result = await resolvePortalCustomer({ client, identifiers: identifiers({ customerNumber: 'K-Y' }) })
    expect(result).toMatchObject({ ok: true, customer: { customer_id: CUSTOMER_Y } })
  })
})
