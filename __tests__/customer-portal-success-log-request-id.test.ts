// A successful Customer Portal JSON call must log the same server-issued request id that the
// response returns in request_id and X-Request-ID. A valid client x-request-id is only kept as
// metadata.client_request_id (the Staff API convention) for support correlation.
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const logged = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(async (input: Record<string, unknown>) => { logged.push(input) }),
}))

import { customerPortalJson, logCustomerPortalSuccess } from '@/lib/customer-portal/externalApi'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const client = { id: 'client_synthetic', company_id: 'company_synthetic' } as unknown as IntegrationApiClient

// Same shape as the /api/v1/customer/* routes: log success, then return the JSON body.
async function route(request: NextRequest) {
  await logCustomerPortalSuccess({ request, client, startedAt: Date.now(), resultCount: 1 })
  return customerPortalJson({ data: { ok: true } })
}

describe('customer portal success log request id', () => {
  it('logs the server request id returned in body and header, client value as correlation only', async () => {
    logged.length = 0
    const response = await route(new NextRequest('https://portal.example.invalid/api/v1/customer/me', { headers: { 'x-request-id': 'client.req-42' } }))
    const header = response.headers.get('X-Request-ID')
    const body = await response.json()
    expect(header).toMatch(UUID)
    expect(body.request_id).toBe(header)
    expect(logged).toHaveLength(1)
    expect(logged[0].requestId).toBe(header)
    expect((logged[0].metadata as Record<string, unknown>).client_request_id).toBe('client.req-42')
  })

  it('does not reuse one request id across concurrent requests', async () => {
    logged.length = 0
    // Each HTTP request runs in its own async resource, as in the Next.js server.
    const inOwnRequest = () => new Promise<Response>((resolve) => setTimeout(() => resolve(
      route(new NextRequest('https://portal.example.invalid/api/v1/customer/me')))))
    const [a, b] = await Promise.all([inOwnRequest(), inOwnRequest()])
    const ids = [a.headers.get('X-Request-ID'), b.headers.get('X-Request-ID')]
    expect(ids[0]).not.toBe(ids[1])
    expect(logged.map((entry) => entry.requestId).sort()).toEqual([...ids].sort())
    expect((logged[0].metadata as Record<string, unknown>).client_request_id).toBeUndefined()
  })
})
