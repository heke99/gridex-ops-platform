// AUD-API-2026-12-02 (coordinator decision 2): requireIntegrationApiAccess used the raw client
// x-request-id as the tenant context correlationId (echoed as correlation_id in Website errors),
// and logIntegrationApiRequest stored it as the request log id when the route passed none. Both
// now apply lib/api/requestId.ts: an invalid value is replaced by a new server UUID.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Write = { table: string; kind: 'insert' | 'update'; value: Record<string, unknown>; filters: string[] }
const m = vi.hoisted(() => ({
  afterTasks: [] as Array<() => unknown>, writes: [] as Write[], rpcCalls: [] as string[],
  outcome: 'allowed' as 'allowed' | 'rate_limited', insertError: null as null | { code: string; message: string },
  clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}))
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => unknown) => { m.afterTasks.push(task) },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    let write: Write | null = null
    const chain: Record<string, unknown> = {}
    const filter = (name: string) => (...args: unknown[]) => { write?.filters.push(`${name}:${args.join('|')}`); return chain }
    chain.insert = (value: Record<string, unknown>) => { write = { table, kind: 'insert', value, filters: [] }; return chain }
    chain.update = (value: Record<string, unknown>) => { write = { table, kind: 'update', value, filters: [] }; return chain }
    chain.eq = filter('eq'); chain.or = filter('or'); chain.lt = filter('lt'); chain.like = filter('like')
    // API module switches: no company has turned a module off.
    chain.select = () => chain
    chain.then = (resolve: (value: unknown) => unknown) => {
      if (write) m.writes.push(write)
      const error = write?.kind === 'insert' && table === 'integration_api_requests' ? m.insertError : null
      return Promise.resolve({ data: null, error }).then(resolve)
    }
    return chain
  },
  rpc: async (name: string) => {
    m.rpcCalls.push(name)
    if (name !== 'authenticate_integration_request_v1') return { data: null, error: null }
    const allowed = m.outcome === 'allowed'
    return { data: [{
      auth_outcome: allowed ? 'allowed' : 'rate_limited', error_code: allowed ? null : 'rate_limited', tenant_status: 'active',
      client_id: m.clientId, company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', client_name: 'Synthetic', client_status: 'active',
      key_prefix: 'gx_live_test', secret_hash: 'h', scopes: ['customer_contracts.read'], allowed_ips: [], allowed_origins: [],
      metadata: {}, rate_limit_per_minute: 60, expires_at: null,
      request_count: allowed ? 1 : 7, route_limit: 6, reset_at: new Date(Date.now() + 30_000).toISOString(),
    }], error: null }
  },
} }))
import { logIntegrationApiRequest, requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const INVALID = ['<script>alert(1)</script>', 'id with spaces', 'x'.repeat(129)]
const VALID = 'client.req-42:A_b'
let clientSeq = 0
function request(requestId?: string) {
  return new NextRequest('https://ops.example.test/api/v1/customer/contracts', {
    headers: { authorization: 'Bearer gx_live_test_synthetic_secret_value', ...(requestId === undefined ? {} : { 'x-request-id': requestId }) },
  })
}
const client = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } as never

beforeEach(() => {
  m.afterTasks = []; m.writes = []; m.rpcCalls = []; m.outcome = 'allowed'; m.insertError = null
  m.clientId = `cccccccc-cccc-4ccc-8ccc-${String(++clientSeq).padStart(12, '0')}`
})

describe('client x-request-id in integration authentication and request log', () => {
  it.each(INVALID)('correlationId replaces %j with a server UUID', async (value) => {
    const result = await requireIntegrationApiAccess(request(value), ['customer_contracts.read'])
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.context.correlationId).toMatch(UUID)
  })
  it('correlationId keeps a valid client value', async () => {
    const result = await requireIntegrationApiAccess(request(VALID), ['customer_contracts.read'])
    if (!result.ok) throw new Error('expected access')
    expect(result.context.correlationId).toBe(VALID)
  })

  async function loggedId(value: string | undefined, requestId?: string) {
    await logIntegrationApiRequest({ client, request: request(value), statusCode: 200, startedAt: Date.now(), ...(requestId ? { requestId } : {}) })
    for (const task of m.afterTasks.splice(0)) await task()
    return m.writes.find(write => write.table === 'integration_api_requests')?.value.request_id
  }
  it.each(INVALID)('the request log replaces %j with a server UUID', async (value) => {
    expect(await loggedId(value)).toMatch(UUID)
  })
  it('the request log keeps a valid client value and a route-issued id', async () => {
    expect(await loggedId(VALID)).toBe(VALID)
    m.writes = []
    expect(await loggedId('<bad>', 'route-issued-id')).toBe('route-issued-id')
  })
})
