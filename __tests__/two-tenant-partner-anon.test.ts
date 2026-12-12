// Two-tenant matrix PAR-04: anonymous callers of the partner API list surface
// (GET /api/partner/v1/customers/{id}/invoices, served by lib/partner-api/core
// behind its auth()). The route handler, the partner dispatchers and
// requireIntegrationApiAccess are real. An anonymous request (no token, a
// non-Bearer Authorization header, or an empty Bearer) gets 401 with nothing
// of company A in the body, before any database call: the service client
// records every call and must stay untouched. A presented Bearer token does
// reach the credential lookup (authenticate_integration_request_v1), so the
// 401s are the anonymous-credential check and not an unrelated failure
// (positive control; the stub answers with an error, giving 503).
// The credential SQL itself is not run here: it delegates to
// private.authenticate_integration_request_v1_secret_internal, which the GEN
// export (supabase/schema.sql) does not contain.
// Stubbed: the service client (recording) and the platform schema readiness probe.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const companyA = '1c000000-0000-4000-8000-00000000000a'
const customerA = '1c000000-0000-4000-8000-0000000000a2'

const io = vi.hoisted(() => ({ calls: [] as Array<{ kind: string; name: string }> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/platform/schemaReadiness')>(),
  assertPlatformSchemaReady: async () => undefined,
}))
vi.mock('@/lib/supabase/service', () => {
  const failure = { data: null, error: { code: 'XX000', message: 'synthetic: no database in this test' }, count: null }
  // Any chain resolves to an error result; every entry point is recorded.
  const chain: unknown = new Proxy(() => chain, {
    get: (_target, key) => key === 'then' ? (resolve: (value: unknown) => unknown) => resolve(failure) : chain,
    apply: () => chain,
  })
  return {
    supabaseService: {
      rpc: (name: string) => { io.calls.push({ kind: 'rpc', name }); return chain },
      from: (name: string) => { io.calls.push({ kind: 'from', name }); return chain },
      storage: { from: (name: string) => { io.calls.push({ kind: 'storage', name }); return chain } },
    },
  }
})

let GET: (request: NextRequest, context: { params: Promise<{ path?: string[] }> }) => Promise<Response>

beforeAll(async () => {
  ;({ GET } = await import('@/app/api/partner/v1/[[...path]]/route') as unknown as { GET: typeof GET })
}, 120_000)

beforeEach(() => { io.calls.length = 0 })

const listInvoices = (headers: Record<string, string>) =>
  GET(new NextRequest(`https://ops.example.test/api/partner/v1/customers/${customerA}/invoices`, { headers }),
    { params: Promise.resolve({ path: ['customers', customerA, 'invoices'] }) })

describe('PAR-04 partner API list as anon', () => {
  it.each([
    ['no Authorization header', {}, 'missing_api_token'],
    ['a non-Bearer Authorization header', { authorization: 'Basic c3ludGhldGljOnN5bnRoZXRpYw==' }, 'malformed_authorization'],
    ['an empty Bearer token', { authorization: 'Bearer ' }, undefined],
  ] as const)('returns 401 for %s before any database call', async (_label, headers, code) => {
    const response = await listInvoices({ ...headers })
    expect(response.status).toBe(401)
    const body = await response.text()
    if (code) expect(JSON.parse(body)).toMatchObject({ error: { code } })
    for (const value of [companyA, customerA]) expect(body).not.toContain(value)
    expect(io.calls).toEqual([])
  })

  it('sends a presented Bearer token to the credential lookup (positive control)', async () => {
    const response = await listInvoices({ authorization: 'Bearer gx_live_syn0_synthetic-token-0000000000000000' })
    expect(io.calls[0]).toEqual({ kind: 'rpc', name: 'authenticate_integration_request_v1' })
    expect(response.status).toBe(503)
  })
})
