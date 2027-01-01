import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  clearCapwayTokenCache,
  resolveCapwayConnectionConfig,
} from '@/lib/integrations/billing/capway/auth'
import { createCapwayApticClient } from '@/lib/integrations/billing/capway/client'
import type { CapwayEnvironment } from '@/lib/integrations/billing/capway/types'

const ports = vi.hoisted(() => ({
  database: vi.fn<typeof fetch>(),
  provider: vi.fn<typeof fetch>(),
}))
const DIAGNOSTIC_REVISION = '2026-12-11T06:00:00.000Z'

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://capway-config-db.invalid', 'synthetic-db-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: ports.database },
    }),
  }
})

function connection(company: string, environment: CapwayEnvironment, status: string) {
  const baseUrl = `https://${company}-${environment}.invalid`
  return {
    id: `${company}-${environment}-connection`,
    company_id: company,
    environment,
    provider: 'capway_aptic',
    status,
    updated_at: DIAGNOSTIC_REVISION,
    settings: { auth_mode: 'oauth2', base_url: baseUrl, token_url: baseUrl + '/oauth' },
  }
}

let connections: ReturnType<typeof connection>[]

beforeEach(() => {
  connections = []
  clearCapwayTokenCache()
  ports.database.mockReset().mockImplementation(async input => {
    const url = new URL(String(input))
    expect(url.origin + url.pathname).toBe('https://capway-config-db.invalid/rest/v1/billing_provider_connections')
    const statuses = url.searchParams.get('status')
    return Response.json(connections.filter(row =>
      url.searchParams.get('company_id') === 'eq.' + row.company_id &&
      url.searchParams.get('provider') === 'eq.' + row.provider &&
      url.searchParams.get('environment') === 'eq.' + row.environment &&
      (!statuses || (statuses === 'in.(ready,active)' && ['ready', 'active'].includes(row.status)))))
  })
  ports.provider.mockReset().mockImplementation(async input =>
    new URL(String(input)).pathname === '/oauth'
      ? Response.json({ access_token: 'synthetic-provider-token', expires_in: 300 })
      : Response.json({ ok: true }),
  )
  vi.stubGlobal('fetch', ports.provider)
  vi.stubEnv('CAPWAY_APTIC_TEST_BASE_URL', 'https://capway-legacy-fallback.invalid')
  vi.stubEnv('CAPWAY_APTIC_TEST_TOKEN_URL', 'https://capway-legacy-fallback.invalid/oauth')
  vi.stubEnv('CAPWAY_APTIC_TEST_CLIENT_ID', 'synthetic-test-client')
  vi.stubEnv('CAPWAY_APTIC_TEST_CLIENT_SECRET', 'synthetic-test-secret')
  vi.stubEnv('CAPWAY_APTIC_PROD_CLIENT_ID', 'synthetic-prod-client')
  vi.stubEnv('CAPWAY_APTIC_PROD_CLIENT_SECRET', 'synthetic-prod-secret')
})

afterEach(() => {
  clearCapwayTokenCache()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['paused', 'disabled', 'incomplete', 'needs_review'])(
  'stops ordinary traffic for an explicit %s connection before OAuth or provider requests',
  async status => {
    connections = [
      connection('company-a', 'test', status),
      connection('company-a', 'production', 'active'),
      connection('company-b', 'test', 'ready'),
    ]

    await expect((async () => {
      const client = await createCapwayApticClient({ companyId: 'company-a', environment: 'test' })
      return client.ping()
    })()).rejects.toThrow(status)
    expect(ports.provider).not.toHaveBeenCalled()
  },
)

it.each(['ready', 'active'])('uses the matching company and environment when the connection is %s', async status => {
  connections = [
    connection('company-b', 'test', 'ready'),
    connection('company-a', 'production', 'ready'),
    connection('company-a', 'test', status),
  ]

  const client = await createCapwayApticClient({ companyId: 'company-a', environment: 'test' })
  await expect(client.ping()).resolves.toEqual({ ok: true })
  expect(ports.provider.mock.calls.map(([input]) => String(input))).toEqual([
    'https://company-a-test.invalid/oauth',
    'https://company-a-test.invalid/v1/Invoices/Ping',
  ])
})

it('keeps the legacy fallback if no matching connection row exists', async () => {
  connections = [connection('company-b', 'test', 'paused')]
  await expect(resolveCapwayConnectionConfig({ companyId: 'company-a', environment: 'test' }))
    .resolves.toMatchObject({ baseUrl: 'https://capway-legacy-fallback.invalid' })
})

it('allows an explicit diagnostic to read its own inactive row', async () => {
  connections = [connection('company-a', 'test', 'incomplete')]
  await expect(resolveCapwayConnectionConfig({
    companyId: 'company-a', environment: 'test', allowIncompleteStatus: true,
  })).resolves.toMatchObject({ baseUrl: 'https://company-a-test.invalid' })
})

const diagnostic = {
  companyId: 'company-a',
  environment: 'test' as const,
  allowIncompleteStatus: true,
  expectedConnection: {
    id: 'company-a-test-connection',
    status: 'incomplete',
    updatedAt: DIAGNOSTIC_REVISION,
  },
}

it.each([
  { label: 'removed row', rows: [] },
  { label: 'replaced row', rows: [{ ...connection('company-a', 'test', 'incomplete'), id: 'another-connection' }] },
  { label: 'new revision', rows: [
    { ...connection('company-a', 'test', 'incomplete'), updated_at: '2026-12-11T06:01:00.000Z' },
  ] },
  { label: 'new status', rows: [connection('company-a', 'test', 'paused')] },
])('refuses to prepare a bound connection probe for a $label', async ({ rows }) => {
  connections = [...rows, connection('company-b', 'test', 'ready')]
  await expect(resolveCapwayConnectionConfig(diagnostic)).rejects.toThrow(/ändrades/)
  expect(ports.provider).not.toHaveBeenCalled()
})

it('accepts the exact scoped revision of an inactive row for an explicit diagnostic', async () => {
  connections = [connection('company-a', 'test', 'incomplete')]
  await expect(resolveCapwayConnectionConfig(diagnostic)).resolves.toMatchObject({
    baseUrl: 'https://company-a-test.invalid',
  })
})

it('hämtar bolagets fakturakoder utan reservvärden och skiljer aktivt bortval från bortglömd kod', async () => {
  const row = connection('company-a', 'test', 'ready')
  connections = [row]
  const scope = { companyId: 'company-a', environment: 'test' as const }
  await expect(resolveCapwayConnectionConfig(scope)).resolves.toMatchObject({
    defaultService: null, defaultPaymentProductCode: null, defaultPreferredChannel: null,
    defaultPaymentCode: undefined, defaultPrintCode: undefined, defaultFormCode: undefined,
  })
  Object.assign(row.settings, { default_service: 'service-A', default_preferred_channel: 'channel-A',
    default_payment_product_code: 'product-A', default_print_code: null, default_payment_code: 'payment-A', default_form_code: 'form-A' })
  await expect(resolveCapwayConnectionConfig(scope)).resolves.toMatchObject({
    defaultService: 'service-A', defaultPreferredChannel: 'channel-A', defaultPaymentProductCode: 'product-A',
    defaultPaymentCode: 'payment-A', defaultPrintCode: null, defaultFormCode: 'form-A',
  })
  expect(ports.provider).not.toHaveBeenCalled()
})
