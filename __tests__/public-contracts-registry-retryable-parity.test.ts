// AUD-API-2026-12-02 (coordinator decision 1): the public error registry marked
// PUBLIC_CONTRACT_SCHEMA_OUTDATED retryable, while the route deliberately answers a schema
// mismatch with retryable=false and no Retry-After (a deployment must change first). The
// registry follows the tested route behaviour; transient availability stays retryable in both.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ data: null as unknown, error: null as unknown })),
  auth: vi.fn(),
  log: vi.fn(async () => undefined),
  usage: vi.fn(async () => undefined),
  offers: vi.fn(),
  diagnostics: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: mocks.auth,
  logIntegrationApiRequest: mocks.log,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: mocks.usage }))
vi.mock('@/lib/website/publicContracts', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/website/publicContracts')>(),
  listPublicContractOffers: mocks.offers,
  diagnosePublicContractOffers: mocks.diagnostics,
}))

import { GET } from '@/app/api/v1/website/public-contracts/route'

const client = { id: '00000000-0000-4000-8000-000000000020', company_id: '00000000-0000-4000-8000-000000000021', scopes: ['website_contracts.read'] }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rpc.mockResolvedValue({ data: null, error: null })
  mocks.auth.mockResolvedValue({
    ok: true, client,
    context: { companyId: client.company_id, correlationId: '00000000-0000-4000-8000-000000000022' },
    rateLimit: { limit: 100, remaining: 99, resetAt: null },
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => vi.restoreAllMocks())

import { publicApiErrorDefinition } from '@/lib/integrations/publicApiErrorRegistry'

async function refusal(error: unknown) {
  mocks.rpc.mockResolvedValueOnce({ data: null, error })
  const response = await GET(new NextRequest('https://unit.test/api/v1/website/public-contracts'))
  return { status: response.status, retryAfter: response.headers.get('Retry-After'), body: await response.json() }
}

describe('public contracts registry/route retryable parity', () => {
  it.each([
    ['schema mismatch', { code: '42703', message: 'schema mismatch' }],
    ['transient upstream', { code: '57P01' }],
  ])('%s: the route answer matches its registry entry', async (_label, error) => {
    const { status, retryAfter, body } = await refusal(error)
    const definition = publicApiErrorDefinition(body.error.code)
    expect(definition).not.toBeNull()
    expect(status).toBe(definition!.http_status)
    expect(body.error.retryable).toBe(definition!.retryable)
    expect(retryAfter !== null).toBe(definition!.retryable)
  })
})
