import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, identities: [] as Row[] }))
const COMPANY_A = '00000000-0000-4000-8000-00000000000a'
const USER = '20000000-0000-4000-8000-000000000001'

// The real sync route runs. The transport double implements PostgREST filter
// semantics faithfully: ILIKE treats "_" and "%" as wildcards (as PostgreSQL
// does), and customers.normalized_email is the stored generated column
// lower(btrim(email)).
function likeToRegExp(pattern: string): RegExp {
  let source = ''
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]
    if (char === '\\' && index + 1 < pattern.length) source += pattern[++index].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    else if (char === '%') source += '.*'
    else if (char === '_') source += '.'
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`, 'is')
}

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let limit: number | null = null
  let written: Row | null = null
  const api = {
    select: () => api,
    eq: (field: string, value: unknown) => { filters.push((row) => row[field] === value); return api },
    ilike: (field: string, value: string) => {
      const pattern = likeToRegExp(value)
      filters.push((row) => pattern.test(String(row[field] ?? '')))
      return api
    },
    in: (field: string, values: unknown[]) => { filters.push((row) => values.includes(row[field])); return api },
    or: (expression: string) => {
      const matches = expression.split(',').map((clause) => clause.split('.eq.'))
      filters.push((row) => matches.some(([field, value]) => row[field] === value))
      return api
    },
    limit: (value: number) => { limit = value; return api },
    upsert: (payload: Row) => {
      written = { id: 'identity-created', ...payload }
      state.identities.push(written)
      return api
    },
    rows: () => {
      const rows = (state.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
      return limit === null ? rows : rows.slice(0, limit)
    },
    maybeSingle: async () => ({ data: written ?? api.rows()[0] ?? null, error: null }),
    single: async () => ({ data: written ?? api.rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: api.rows(), error: null }),
  }
  return api
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => builder(table) } }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client-a', company_id: COMPANY_A }, context: { companyId: COMPANY_A } }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/api/strictRequest', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/api/strictRequest')>(),
  claimPortalWriteIdempotency: async () => ({ replay: false, recordId: 'idempotency-record' }),
  completePortalWriteIdempotency: async () => undefined,
  failPortalWriteIdempotency: async () => undefined,
}))

function customer(id: string, email: string, overrides: Row = {}): Row {
  return {
    id, company_id: COMPANY_A, customer_number: id, email,
    normalized_email: email.trim().toLowerCase() || null,
    personal_number: null, org_number: null, ...overrides,
  }
}

async function sync(factors: Row) {
  const { POST } = await import('@/app/api/v1/customer-portal/sync/route')
  return POST(new NextRequest('https://example.test/api/v1/customer-portal/sync', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': 'portal-sync-email-exact-01',
      'x-gridex-customer-portal-user-id': USER,
      'x-gridex-auth-user-id': USER,
    },
    body: JSON.stringify({ external_customer_id: 'web-customer-1', customer_portal_user_id: USER, auth_user_id: USER, ...factors }),
  }))
}

describe('portal sync email candidates use exact normalized equality', () => {
  beforeEach(() => {
    state.tables = { customers: [], customer_sites: [], customer_portal_identities: [] }
    state.identities = []
  })

  it('does not let "_" in an email act as a wildcard and exhaust the candidate bound', async () => {
    // 21 other customers whose addresses differ from the caller's in one character.
    state.tables.customers = [
      ...Array.from({ length: 21 }, (_, index) => customer(`other-${index}`, `anna${String.fromCharCode(97 + index)}berg@example.test`)),
      customer('target', 'anna_berg@example.test', { personal_number: '199001011234' }),
    ]
    const response = await sync({ email: 'anna_berg@example.test', personal_number: '199001011234' })
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({ status: 'linked', customer_number: 'target' })
    expect(state.identities[0]).toMatchObject({ customer_id: 'target', company_id: COMPANY_A })
  })

  it('still matches a stored address that differs only in case or surrounding space', async () => {
    state.tables.customers = [customer('target', '  Anna.Berg@Example.TEST ', { customer_number: 'K-1' })]
    const response = await sync({ email: 'anna.berg@example.test', customer_number: 'K-1' })
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({ status: 'linked', customer_number: 'K-1' })
  })
})
