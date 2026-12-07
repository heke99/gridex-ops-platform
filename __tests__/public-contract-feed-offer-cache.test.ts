import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import fixture from '@/docs/fixtures/public-contracts-response-2026-08-04.3.json'
import {
  createPublicContractOfferCache,
  publicContractOfferCache,
} from '@/lib/website/publicContractOfferCache'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

// Real GET route and real offer cache. Only auth, logging and database/feed
// I/O are synthetic; the assertions count the heavy feed loads that reach the
// database layer per request.
const io = vi.hoisted(() => ({
  auth: vi.fn(), company: vi.fn(), rpc: vi.fn(), offers: vi.fn(), revision: vi.fn(),
  log: vi.fn(async (input: unknown) => void input), usage: vi.fn(async () => undefined),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: (table: string) => {
      if (table !== 'companies') throw new Error('Unexpected direct read: ' + table)
      return { select: () => ({ eq: (_column: string, value: string) => ({ single: () => io.company(value) }) }) }
    },
  },
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: io.auth, logIntegrationApiRequest: io.log,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: io.usage }))
vi.mock('@/lib/website/publicContracts', async original => ({
  ...await original<typeof import('@/lib/website/publicContracts')>(),
  listPublicContractOffers: io.offers,
  publicContractResponse: () => fixture.data[0],
}))
vi.mock('@/lib/website/publicContractApi', async original => ({
  ...await original<typeof import('@/lib/website/publicContractApi')>(),
  loadPublicationRevision: io.revision,
}))
import { GET } from '@/app/api/v1/website/public-contracts/route'

const companyA = '00000000-0000-4000-8000-000000000021'
const companyB = '00000000-0000-4000-8000-000000000031'
const authFor = (companyId: string) => ({
  ok: true,
  client: { id: companyId.replace(/1$/, '0'), company_id: companyId, scopes: ['website_contracts.read'] },
  context: { companyId }, rateLimit: { limit: 100, remaining: 99, resetAt: null },
})
const request = (customerType = 'private', headers: Record<string, string> = {}) =>
  new NextRequest(`https://unit.test/api/v1/website/public-contracts?customer_type=${customerType}`, { headers })
const fingerprint = (value: string) => io.rpc.mockResolvedValue({ data: [{ fingerprint: value.repeat(32) }], error: null })
const loggedCacheStates = () => io.log.mock.calls
  .map(([input]) => (input as { metadata?: { offers_cache?: string } }).metadata?.offers_cache)
  .filter(Boolean)

beforeEach(() => {
  vi.clearAllMocks()
  publicContractOfferCache.clear()
  io.auth.mockResolvedValue(authFor(companyA))
  fingerprint('a')
  io.company.mockImplementation(async () => ({ data: { status: 'active', external_tenant_reference: fixture.meta.tenant_reference }, error: null }))
  io.revision.mockResolvedValue({ revision: fixture.meta.publication_revision, updatedAt: fixture.meta.publication_updated_at })
  io.offers.mockResolvedValue([{}])
})

describe('public contract feed reuses validated offers for an unchanged fingerprint', () => {
  it('loads the feed once for repeated full reads, while auth, fingerprint, identity, revision, log and usage stay per request', async () => {
    const first = await GET(request())
    const second = await GET(request())
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(second.headers.get('ETag')).toBe(first.headers.get('ETag'))
    const [firstBody, secondBody] = [await first.json(), await second.json()]
    expect(secondBody.data).toEqual(firstBody.data)
    expect(secondBody.request_id).not.toBe(firstBody.request_id)

    expect(io.offers).toHaveBeenCalledTimes(1)
    expect(io.auth).toHaveBeenCalledTimes(2)
    expect(io.rpc).toHaveBeenCalledTimes(2)
    expect(io.company).toHaveBeenCalledTimes(2)
    expect(io.revision).toHaveBeenCalledTimes(2)
    expect(io.usage).toHaveBeenCalledTimes(2)
    expect(loggedCacheStates()).toEqual(['miss', 'hit'])
  })

  it('reloads when the database fingerprint changes', async () => {
    await GET(request())
    fingerprint('b')
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(io.offers).toHaveBeenCalledTimes(2)
    expect(loggedCacheStates()).toEqual(['miss', 'miss'])
  })

  it('never shares offers across tenants or customer types with the same fingerprint', async () => {
    await GET(request('private'))
    await GET(request('business'))
    io.auth.mockResolvedValue(authFor(companyB))
    await GET(request('private'))
    expect(io.offers).toHaveBeenCalledTimes(3)
    expect(io.offers.mock.calls.map(([input]) => [input.client.company_id, input.customerType])).toEqual([
      [companyA, 'private'], [companyA, 'business'], [companyB, 'private'],
    ])
  })

  it('still rejects a company that became inactive even when the offers are cached', async () => {
    expect((await GET(request())).status).toBe(200)
    io.company.mockResolvedValueOnce({ data: { status: 'suspended', external_tenant_reference: fixture.meta.tenant_reference }, error: null })
    const response = await GET(request())
    expect(response.status).toBe(409)
    expect((await response.json()).error.code).toBe('ORGANIZATION_NOT_OPERATIONALLY_READY')
    expect(io.usage).toHaveBeenCalledTimes(1)
  })

  it('does not reuse a failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.offers.mockRejectedValueOnce({ code: '08006' })
    expect((await GET(request())).status).toBe(503)
    expect((await GET(request())).status).toBe(200)
    expect(io.offers).toHaveBeenCalledTimes(2)
  })

  it('collapses concurrent misses for the same key into one load', async () => {
    let release!: (value: PublicContractOffer[]) => void
    io.offers.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const pending = [GET(request()), GET(request()), GET(request())]
    await vi.waitFor(() => expect(io.offers).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(io.revision).toHaveBeenCalledTimes(3))
    release([{} as PublicContractOffer])
    const responses = await Promise.all(pending)
    expect(responses.map(response => response.status)).toEqual([200, 200, 200])
    expect(io.offers).toHaveBeenCalledTimes(1)
  })

  it('answers a matching If-None-Match with 304 without loading or caching the feed', async () => {
    const etag = (await GET(request())).headers.get('ETag')!
    publicContractOfferCache.clear()
    const response = await GET(request('private', { 'If-None-Match': etag }))
    expect(response.status).toBe(304)
    expect(io.offers).toHaveBeenCalledTimes(1)
    expect(io.company).toHaveBeenCalledTimes(1)
    expect(publicContractOfferCache.size()).toBe(0)
  })
})

describe('offer cache bounds', () => {
  const key = (feedEtag: string) => ({ companyId: companyA, customerType: 'private', feedEtag })

  it('expires entries after the TTL', async () => {
    let now = 1_000
    const cache = createPublicContractOfferCache({ ttlMs: 100, now: () => now })
    const loader = vi.fn(async () => [] as PublicContractOffer[])
    expect((await cache.load(key('"e"'), loader)).cache).toBe('miss')
    now += 99
    expect((await cache.load(key('"e"'), loader)).cache).toBe('hit')
    now += 1
    expect((await cache.load(key('"e"'), loader)).cache).toBe('miss')
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('stays within the configured number of entries', async () => {
    const cache = createPublicContractOfferCache({ maxEntries: 3 })
    for (let index = 0; index < 10; index += 1) {
      await cache.load(key(`"e${index}"`), async () => [])
    }
    expect(cache.size()).toBeLessThanOrEqual(3)
  })

  it('refuses a key without tenant or ETag', async () => {
    const cache = createPublicContractOfferCache()
    await expect(cache.load({ companyId: '', customerType: null, feedEtag: '"e"' }, async () => [])).rejects.toThrow('public_contract_offer_cache_key_invalid')
    await expect(cache.load({ companyId: companyA, customerType: null, feedEtag: '' }, async () => [])).rejects.toThrow('public_contract_offer_cache_key_invalid')
  })
})
