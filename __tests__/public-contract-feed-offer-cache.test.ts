import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as contractApi from '@/lib/website/publicContractApi'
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
  auth: vi.fn(), company: vi.fn(), rpc: vi.fn(), diagnose: vi.fn(), offers: vi.fn(), revision: vi.fn(),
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
  diagnosePublicContractOffers: io.diagnose,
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

  it('starts the live company read alongside the fingerprint on unconditional GETs after auth', async () => {
    let finish!: () => void
    io.rpc.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: [{ fingerprint: 'a'.repeat(32) }], error: null })
    }))
    const pending = GET(request())
    await vi.waitFor(() => expect(io.rpc).toHaveBeenCalledOnce())
    const readsBeforeFingerprint = io.company.mock.calls.length
    finish()
    expect((await pending).status).toBe(200)
    expect(readsBeforeFingerprint).toBe(1)
    expect(io.auth.mock.invocationCallOrder[0]).toBeLessThan(io.company.mock.invocationCallOrder[0])
    expect(io.company).toHaveBeenCalledOnce()
  })

  it('preserves a fingerprint failure when the parallel company check also fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.company.mockResolvedValueOnce({ data: { status: 'suspended' }, error: null })
    io.rpc.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
      return { data: null, error: { code: '57014' } }
    })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('2')
    expect(io.company).toHaveBeenCalledOnce()
    expect(io.offers).not.toHaveBeenCalled()
    expect(io.usage).not.toHaveBeenCalled()
  })

  it('uses the live fingerprint revision on full reads and avoids a second ETag over the body', async () => {
    const hash = vi.spyOn(contractApi, 'buildPublicContractRepresentationEtag')
    const row = { fingerprint: 'b'.repeat(32), publication_revision: 23, publication_updated_at: '2026-12-10T12:00:00+00:00' }
    io.rpc.mockResolvedValue({ data: [row], error: null })
    for (let index = 0; index < 2; index++) {
      const response = await GET(request())
      expect(response.status).toBe(200)
      expect(response.headers.get('etag')).toMatch(/^"pcf-/)
      expect((await response.json()).meta).toMatchObject({
        publication_revision: row.publication_revision, publication_updated_at: row.publication_updated_at,
      })
    }
    expect(io.rpc).toHaveBeenCalledTimes(2)
    expect(io.company).toHaveBeenCalledTimes(2)
    expect(io.offers).toHaveBeenCalledTimes(1)
    expect(io.revision).not.toHaveBeenCalled()
    expect(hash).not.toHaveBeenCalled()
    hash.mockRestore()
  })

  it('accepts the initial revision with no update timestamp', async () => {
    io.rpc.mockResolvedValueOnce({ data: [{ fingerprint: 'a'.repeat(32), publication_revision: 0, publication_updated_at: null }], error: null })
    const response = await GET(request())
    expect((await response.json()).meta).toMatchObject({ publication_revision: 0, publication_updated_at: null })
    expect(io.revision).not.toHaveBeenCalled()
  })

  it('keeps the representation ETag and fresh reads for diagnostics', async () => {
    const diagnostic = new NextRequest('https://unit.test/api/v1/website/public-contracts?diagnostics=true')
    io.rpc.mockResolvedValueOnce({ data: [{ fingerprint: 'a'.repeat(32), publication_revision: 0, publication_updated_at: null }], error: null })
    io.diagnose.mockResolvedValueOnce({ total: 1, visible: 1, hidden: 0, offers: [] })
    const response = await GET(diagnostic)
    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toMatch(/^"contracts-/)
    expect(io.auth).toHaveBeenCalledWith(diagnostic, ['website_contracts.read', 'website_contracts.diagnostics'])
    expect(io.diagnose).toHaveBeenCalledOnce()
    expect(io.revision).toHaveBeenCalledWith(companyA, 'website')
    expect(publicContractOfferCache.size()).toBe(0)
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
    expect(loggedCacheStates().sort()).toEqual(['miss', 'shared', 'shared'])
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

describe('renewal of a busy public contract feed', () => {
  const key = { companyId: companyA, customerType: 'business', feedEtag: '"a"' }
  const old = [{ id: 'previous' }] as PublicContractOffer[]
  const fresh = [{ id: 'renewed' }] as PublicContractOffer[]
  function setup(maxEntries = 4) {
    let now = 0
    const cache = createPublicContractOfferCache({ now: () => now, maxEntries })
    const at = (time: number) => { now = time }
    let resolve!: (value: PublicContractOffer[]) => void
    let reject!: (reason: unknown) => void
    const pending = new Promise<PublicContractOffer[]>((yes, no) => { resolve = yes; reject = no })
    const loader = vi.fn(async () => fresh).mockResolvedValueOnce(old).mockReturnValueOnce(pending)
    return { cache, at, loader, resolve, reject }
  }

  it('lets one caller renew, serves valid hits and joins the same load at the original deadline', async () => {
    const { cache, at, loader, resolve } = setup()
    await cache.load(key, loader)
    at(22_999)
    expect(await cache.load(key, loader)).toEqual({ offers: old, cache: 'hit' })
    at(23_000)
    const renewal = cache.load(key, loader)
    expect(await cache.load(key, loader)).toEqual({ offers: old, cache: 'hit' })
    expect(loader).toHaveBeenCalledTimes(2)
    at(29_999)
    expect(await cache.load(key, loader)).toEqual({ offers: old, cache: 'hit' })
    at(30_000)
    const waiting = cache.load(key, loader)
    await cache.load({ ...key, feedEtag: '"other"' }, async () => [])
    const another = cache.load(key, loader)
    at(31_000)
    resolve(fresh)
    expect(await renewal).toEqual({ offers: fresh, cache: 'miss' })
    for (const result of await Promise.all([waiting, another])) {
      expect(result).toEqual({ offers: fresh, cache: 'shared' })
    }
    expect(await cache.load(key, loader)).toEqual({ offers: fresh, cache: 'hit' })
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('does not renew ahead for sparse callers or let a different key trigger renewal', async () => {
    const { cache, at, loader } = setup()
    await cache.load(key, loader)
    at(22_000)
    await cache.load(key, loader)
    at(29_998)
    for (const other of [{ companyId: companyB }, { customerType: 'private' }, { feedEtag: '"b"' }]) {
      await cache.load({ ...key, ...other }, async () => fresh)
    }
    at(29_999)
    expect(await cache.load(key, loader)).toEqual({ offers: old, cache: 'hit' })
    expect(loader).toHaveBeenCalledOnce()
  })

  it.each([24_000, 30_000])('drops a failed renewal at %i ms without fallback or negative caching', async time => {
    const { cache, at, loader, reject } = setup()
    await cache.load(key, loader)
    at(22_500)
    await cache.load(key, loader)
    at(23_000)
    const renewal = cache.load(key, loader)
    await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(2)
    at(time)
    const failure = new Error('read failed')
    const callers = time < 30_000 ? [renewal] : [renewal, cache.load(key, loader)]
    reject(failure)
    for (const call of callers) await expect(call).rejects.toBe(failure)
    expect(cache.size()).toBe(0)
    expect(await cache.load(key, loader)).toEqual({ offers: fresh, cache: 'miss' })
  })

  it.each(['clear', 'evict'])('cannot replace or delete a newer entry after %s', async mode => {
    const { cache, at, loader, resolve, reject } = setup(1)
    await cache.load(key, loader)
    at(22_500)
    await cache.load(key, loader)
    at(23_000)
    const renewal = cache.load(key, loader)
    await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(2)
    if (mode === 'clear') cache.clear()
    else await cache.load({ ...key, companyId: companyB }, async () => [])
    expect((await cache.load(key, loader)).cache).toBe('miss')
    if (mode === 'clear') {
      resolve(old)
      expect((await renewal).offers).toBe(old)
    } else {
      reject(new Error('late failure'))
      await expect(renewal).rejects.toThrow('late failure')
    }
    expect(await cache.load(key, loader)).toEqual({ offers: fresh, cache: 'hit' })
    expect(cache.size()).toBe(1)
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
