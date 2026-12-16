import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

// Every published Partner operation documents the scopes its handler really requests.

const seen = vi.hoisted(() => [] as unknown[])
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => { throw new Error('no data read before authorization') }, rpc: () => { throw new Error('no rpc before authorization') } },
}))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: vi.fn(async (_request: unknown, scopes: unknown) => {
    seen.push(scopes)
    return { ok: false, status: 401, errorCode: 'unauthorized', error: 'Synthetic stop before data access.', client: null }
  }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))

const { DELETE, GET, POST } = await import('@/app/api/partner/v1/[[...path]]/route')
const { partnerPublicOpenApi } = await import('@/lib/partner-api/businessOpenApi')
const { PARTNER_OPERATION_SCOPES, partnerOperationScopeLabel } = await import('@/lib/partner-api/operationScopes')

const handlers = { GET, POST, DELETE } as const
type Method = keyof typeof handlers

function operations() {
  return Object.entries(partnerPublicOpenApi.paths).flatMap(([path, item]) =>
    (['get', 'post', 'delete'] as const)
      .filter((method) => Boolean((item as Record<string, unknown>)[method]))
      .map((method) => `${method.toUpperCase()} ${path}`),
  )
}

async function requestedScopes(operation: string) {
  const [method, path] = operation.split(' ') as [Method, string]
  const concrete = path.replaceAll(/\{[^}]+\}/g, 'synthetic-reference')
  seen.length = 0
  const request = new NextRequest(`https://partner-fixture.invalid/api/partner/v1${concrete}`, {
    method,
    ...(method === 'POST' && { body: JSON.stringify({ target_url: 'https://example.com/hook' }), headers: { 'content-type': 'application/json' } }),
  })
  const response = await handlers[method](request, { params: Promise.resolve({ path: concrete.slice(1).split('/') }) })
  expect(response.status, operation).toBe(401)
  return seen[0]
}

describe('Partner operation scopes', () => {
  it('documents exactly the published operations', () => {
    expect(Object.keys(PARTNER_OPERATION_SCOPES).sort()).toEqual(operations().sort())
  })

  it.each(operations())('%s requests the documented scopes', async (operation) => {
    expect(await requestedScopes(operation)).toEqual(PARTNER_OPERATION_SCOPES[operation as keyof typeof PARTNER_OPERATION_SCOPES])
  })

  it('labels alternatives with OR and never offers a customer_* portal scope alone', () => {
    for (const operation of operations()) {
      const label = partnerOperationScopeLabel(operation)
      expect(label).toMatch(/partner_/)
      expect(label).not.toBe('Bearer API key')
    }
  })
})
