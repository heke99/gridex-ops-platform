import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A platform admin can turn an API module off per company; routes of that
// module then answer 403 api_module_disabled and nothing else changes.

const m = vi.hoisted(() => ({
  scopes: ['customer_portal.read', 'website_contracts.read', 'customer_support.read', 'customer_support.write'] as string[],
  disabled: [] as string[],
  readError: null as { code: string; message: string } | null,
  reads: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/server', async (original) => ({ ...await original<typeof import('next/server')>(), after: () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Record<string, unknown> = { table }
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.update = () => chain
      chain.insert = () => chain
      chain.eq = (key: string, value: unknown) => { filters[key] = value; return chain }
      chain.like = (key: string, value: unknown) => { filters[`${key}~`] = value; return chain }
      chain.or = () => chain
      chain.lt = () => chain
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (table !== 'company_capabilities') return Promise.resolve({ data: null, error: null }).then(resolve)
        m.reads.push(filters)
        return Promise.resolve({
          data: m.readError ? null : m.disabled.map((key) => ({ capability_code: `api_module_${key}` })),
          error: m.readError,
        }).then(resolve)
      }
      return chain
    },
    rpc: async (name: string) => {
      if (name !== 'authenticate_integration_request_v1') return { data: null, error: null }
      return { data: [{
        auth_outcome: 'allowed', error_code: null, tenant_status: 'active',
        client_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        client_name: 'Synthetic', client_status: 'active', key_prefix: 'gx_live_test', secret_hash: 'h',
        scopes: m.scopes, allowed_ips: [], allowed_origins: [], metadata: {}, rate_limit_per_minute: 60,
        expires_at: null, request_count: 1, route_limit: 60, reset_at: null,
      }], error: null }
    },
  },
}))

const { requireIntegrationApiAccess } = await import('@/lib/integrations/apiAuth')
const { blockingApiModule, scopeModuleIndex } = await import('@/lib/integrations/apiModuleGate')
const { expandIntegrationApiScopes } = await import('@/lib/integrations/apiAuth')

function call(scopes: Parameters<typeof requireIntegrationApiAccess>[1]) {
  return requireIntegrationApiAccess(new NextRequest('https://gate-fixture.invalid/api/v1/customer/support/cases', {
    headers: { authorization: 'Bearer gx_live_test_synthetic' },
  }), scopes)
}

beforeEach(() => {
  m.disabled = []
  m.readError = null
  m.reads = []
  m.scopes = ['customer_portal.read', 'website_contracts.read', 'customer_support.read', 'customer_support.write']
})

describe('API module gate in authentication', () => {
  it('allows every module when the company has turned none off', async () => {
    expect((await call(['customer_support.write'])).ok).toBe(true)
    expect(m.reads).toEqual([{ table: 'company_capabilities', company_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', enabled: false, 'capability_code~': 'api_module_%' }])
  })

  it('answers 403 api_module_disabled only for the module that is off', async () => {
    m.disabled = ['customer_support']
    const support = await call(['customer_support.write'])
    expect(support).toMatchObject({ ok: false, status: 403, errorCode: 'api_module_disabled' })
    expect((await call(['website_contracts.read'])).ok).toBe(true)
    expect((await call(['customer_sites.read'])).ok).toBe(true)
  })

  it('blocks bundle-expanded portal scopes when Mina sidor is off', async () => {
    m.disabled = ['customer_portal']
    expect(await call(['customer_sites.read'])).toMatchObject({ status: 403, errorCode: 'api_module_disabled' })
  })

  it('fails closed with 503 when the module state cannot be read', async () => {
    m.readError = { code: 'XX000', message: 'synthetic' }
    expect(await call(['customer_support.write'])).toMatchObject({ ok: false, status: 503, errorCode: 'api_module_state_unavailable' })
  })

  it('does not read module state for scopes outside every module', async () => {
    expect((await call(['some_unmodelled.read'])).ok).toBe(true)
    expect(m.reads).toEqual([])
  })
})

describe('blockingApiModule', () => {
  const index = scopeModuleIndex((values) => expandIntegrationApiScopes(values))

  it('passes an any-of requirement through a held alternative whose module is on', () => {
    expect(blockingApiModule({
      index, requiredAll: [], requiredAny: ['website_energy_area.resolve', 'partner_sites.write'],
      clientScopes: new Set(['partner_sites.write']), disabledModules: new Set(['website']),
    })).toBeNull()
  })

  it('blocks an any-of requirement when every held alternative is in a disabled module', () => {
    expect(blockingApiModule({
      index, requiredAll: [], requiredAny: ['website_energy_area.resolve', 'partner_sites.write'],
      clientScopes: new Set(['website_energy_area.resolve']), disabledModules: new Set(['website']),
    })).toBe('website')
  })
})
