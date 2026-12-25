// r4456: 18.5. Exercise the same response mapper as website checkout with synthetic RPC outcomes.
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

it.each([
  ['unavailable', 'api_rate_limiter_unavailable', 503],
  ['rate_limited', 'rate_limited', 429],
] as const)('maps %s and attaches quota metadata only for actual exhaustion', async (outcome, code, status) => {
  const request = new NextRequest('https://example.test/api/v1/website/public-contracts', {
    headers: { authorization: 'Bearer gx_live_test_synthetic_secret_value' },
  })
  rpc.mockResolvedValueOnce({ error: null, data: [{
    auth_outcome: outcome, error_code: code, tenant_status: 'active',
    request_count: 7, route_limit: 6, reset_at: new Date(Date.now() + 30000).toISOString(),
  }] })
  const result = await requireIntegrationApiAccess(request, ['website_contracts.read'])
  expect(rpc).toHaveBeenLastCalledWith('authenticate_integration_request_v1', expect.objectContaining({
    p_route: request.nextUrl.pathname, p_required_all: ['website_contracts.read'],
  }))
  expect(result).toMatchObject({ ok: false, status, errorCode: code })
  if (result.ok) throw new Error('Expected an HTTP error')
  if (status === 429) {
    expect(result.retryAfterSeconds).toBeGreaterThan(0)
    expect(result.rateLimit).toMatchObject({ count: 7, limit: 6, remaining: 0 })
  } else {
    expect(result.retryAfterSeconds).toBeUndefined()
    expect(result.rateLimit).toBeUndefined()
  }
})
