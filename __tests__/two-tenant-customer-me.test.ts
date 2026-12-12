// Two-tenant matrix CUS-10: GET /api/v1/customer/me for an integration client
// of company B that presents company A's customer identifiers (external
// customer id, customer number, e-mail). The route handler,
// requireCustomerPortalApiContext and the portal customer resolver are real;
// supabaseService is the real supabase-js client bridged to PGlite loaded with
// the captured schema, so every lookup runs as SQL with the filters the app
// sends and resolve_portal_customer_identity_v1 runs the real SQL function.
// Company A has its own customer and portal link/identity rows, so a missing
// company filter would resolve A's customer. B gets 404 customer_not_found and
// no field of A; B's own identifiers resolve B's customer (positive control).
// Stubbed: API-key authentication (returns company B's client) and request
// logging.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import type { BridgeRequest, NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `1b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const fixture = {
  a: { company: companyA, customer: customerA, number: 'SYN-A-1001', external: 'ext-a-1001', email: 'a.customer@example.test', name: 'Synthetic Customer A' },
  b: { company: companyB, customer: customerB, number: 'SYN-B-2002', external: 'ext-b-2002', email: 'b.customer@example.test', name: 'Synthetic Customer B' },
}

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  reads: [] as BridgeRequest[],
  rpcs: [] as NativeCall[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: bridge(() => io.db, io.reads, io.rpcs) },
    }),
  }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({
    ok: true,
    client: { id: 'synthetic-client-b', company_id: companyB, name: 'Synthetic B', status: 'active', key_prefix: 'gx_syn_b', secret_hash: '',
      scopes: ['customer_profile.read'], allowed_ips: [], allowed_origins: [], metadata: {}, rate_limit_per_minute: 60, expires_at: null },
    rateLimit: { limit: 60, count: 1, remaining: 59, resetAt: null },
  }),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => null,
}))

let GET: (request: NextRequest) => Promise<Response>

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const values = (fn: (row: typeof fixture.a) => string) => [fn(fixture.a), fn(fixture.b)].join(', ')
  await io.db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Synthetic A', 'active'), ('${companyB}', 'Synthetic B', 'active');
insert into public.customers(id, company_id, full_name, customer_number, email, status, customer_type)
  values ${values(r => `('${r.customer}', '${r.company}', '${r.name}', '${r.number}', '${r.email}', 'active', 'private')`)};
insert into public.tenant_portal_customer_links(company_id, customer_id, provider, external_customer_id, status)
  values ${values(r => `('${r.company}', '${r.customer}', 'synthetic', '${r.external}', 'active')`)};
insert into public.customer_portal_identities(company_id, customer_id, external_customer_id, customer_number, email, status)
  values ${values(r => `('${r.company}', '${r.customer}', '${r.external}', '${r.number}', '${r.email}', 'active')`)};
set session_replication_role = origin;`)
  ;({ GET } = await import('@/app/api/v1/customer/me/route') as unknown as { GET: typeof GET })
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => { io.reads.length = 0; io.rpcs.length = 0 })

const me = (query: string) => GET(new NextRequest(`https://ops.example.test/api/v1/customer/me?${query}`, {
  headers: { authorization: 'Bearer synthetic-client-b-token' },
}))

describe('CUS-10 customer /me resolves only within the API client company', () => {
  it.each([
    ['external customer id', `external_customer_id=${fixture.a.external}`],
    ['customer number', `customer_number=${fixture.a.number}`],
    ['e-mail', `email=${encodeURIComponent(fixture.a.email)}`],
    ['all three', `external_customer_id=${fixture.a.external}&customer_number=${fixture.a.number}&email=${encodeURIComponent(fixture.a.email)}`],
  ])('returns 404 to company B\'s client presenting company A\'s %s', async (_label, query) => {
    const response = await me(query)
    expect(response.status).toBe(404)
    const body = await response.text()
    expect(body).toContain('customer_not_found')
    for (const value of [customerA, fixture.a.name, fixture.a.number, fixture.a.email, fixture.a.external]) expect(body).not.toContain(value)
    // Every table lookup and the resolver RPC were bound to company B.
    expect(io.reads.length).toBeGreaterThan(0)
    for (const read of io.reads.filter(entry => entry.method === 'GET')) expect(read.query).toContain(`company_id=eq.${companyB}`)
    for (const call of io.rpcs) expect(call.args.p_company_id).toBe(companyB)
  })

  it('returns B\'s own customer for B\'s identifiers (positive control)', async () => {
    const response = await me(`external_customer_id=${fixture.b.external}&customer_number=${fixture.b.number}`)
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain(fixture.b.number)
    expect(body).not.toContain(fixture.a.number)
  })
})
