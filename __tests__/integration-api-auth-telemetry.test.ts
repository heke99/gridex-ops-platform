// API-131, API-132, API-133, API-136: authentication telemetry stays off the response path,
// is coalesced per client, reports failed log writes, and a 429 event records the effective limit.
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

function request(path = '/api/v1/customer/contracts') {
  return new NextRequest(`https://ops.example.test${path}`, { headers: { authorization: 'Bearer gx_live_test_synthetic_secret_value' } })
}
async function drainAfter() {
  const tasks = m.afterTasks.splice(0)
  for (const task of tasks) await task()
}

let clientSeq = 0
beforeEach(() => {
  m.afterTasks = []; m.writes = []; m.rpcCalls = []; m.outcome = 'allowed'; m.insertError = null
  m.clientId = `cccccccc-cccc-4ccc-8ccc-${String(++clientSeq).padStart(12, '0')}`
  vi.restoreAllMocks()
})

describe('integration API authentication telemetry', () => {
  it('answers a 429 before the rate-limit event and client cooldown are written (API-131)', async () => {
    m.outcome = 'rate_limited'
    const result = await requireIntegrationApiAccess(request(), ['customer_contracts.read'])
    expect(result).toMatchObject({ ok: false, status: 429 })
    expect(m.writes).toEqual([])
    await drainAfter()
    expect(m.writes.map(write => `${write.kind}:${write.table}`)).toEqual([
      'insert:integration_api_rate_limit_events', 'update:integration_api_clients',
    ])
  })

  it('records the effective evaluated limit, configured value and cost in a 429 event (API-136)', async () => {
    m.outcome = 'rate_limited'
    await requireIntegrationApiAccess(request(), ['customer_contracts.read'])
    await drainAfter()
    const event = m.writes.find(write => write.table === 'integration_api_rate_limit_events')!.value
    expect(event).toMatchObject({ request_count: 7, limit_per_minute: 6 })
    expect(event.metadata).toMatchObject({ rate_limit_per_minute: 60, effective_limit: 6, rate_limit_cost: expect.any(Number) })
  })

  it('writes last_used_at once per client within the coalescing window and only when stale (API-132)', async () => {
    await requireIntegrationApiAccess(request(), ['customer_contracts.read'])
    await requireIntegrationApiAccess(request('/api/v1/customer/invoices'), ['customer_contracts.read'])
    expect(m.writes).toEqual([])
    await drainAfter()
    const usage = m.writes.filter(write => write.table === 'integration_api_clients')
    expect(usage).toHaveLength(1)
    expect(usage[0].value).toHaveProperty('last_used_at')
    expect(usage[0].filters.some(filter => filter.startsWith('or:') && filter.includes('last_used_at.lt.'))).toBe(true)
  })

  it('reports a rejected API log insert instead of ending silently (API-133)', async () => {
    m.insertError = { code: '42501', message: 'synthetic insert rejection' }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await logIntegrationApiRequest({ request: request(), statusCode: 500, startedAt: Date.now(),
      client: { id: m.clientId, company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } as never })
    await drainAfter()
    expect(errors).toHaveBeenCalledWith('[api-log] integration_api_request_log_failed', expect.objectContaining({
      event: 'integration_api_request_log_failed', code: '42501',
    }))
  })
})
