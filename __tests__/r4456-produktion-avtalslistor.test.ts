// r4456: NY.60, PB.01
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import fixture from '@/docs/fixtures/public-contracts-response-2026-08-04.3.json'
import { publicContractOfferCache } from '@/lib/website/publicContractOfferCache'

// Real routes, gate and cache. Only authentication, logging and the database are synthetic.
const A = '00000000-0000-4000-8000-000000000021', B = '00000000-0000-4000-8000-000000000031'
const io = vi.hoisted(() => ({ company: '', open: {} as Record<string, boolean>, broken: false, offers: [] as Array<Record<string, unknown>>, diagnostics: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, string>) => {
    const open = io.open[args.p_company_id] === true
    if (name === 'ediel_production_offer_open_v1') return io.broken ? { data: null, error: { code: '57014' } } : { data: open, error: null }
    if (name === 'public_contract_feed_fingerprint_v1') return { data: [{ fingerprint: (open ? 'a' : 'b').repeat(32) }], error: null }
    if (name === 'gridex_list_external_api_contracts') return { data: io.offers.map(data => ({ data })), error: null }
    if (name === 'gridex_resolve_partner_api_offer_v1') return { data: { offer_reference: args.p_offer_reference, energy_direction: args.p_offer_reference }, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  },
  from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data: { status: 'active', external_tenant_reference: fixture.meta.tenant_reference }, error: null }) }; return q },
} }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client', company_id: io.company }, context: { companyId: io.company }, rateLimit: { limit: 9, remaining: 8, resetAt: null } }),
  logIntegrationApiRequest: async () => undefined, currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: async () => undefined }))
vi.mock('@/lib/integrations/tenantContext', async original => ({ ...await original<typeof import('@/lib/integrations/tenantContext')>(),
  loadExternalTenantContext: async () => ({ tenant_reference: fixture.meta.tenant_reference }) }))
vi.mock('@/lib/website/publicContracts', async original => ({ ...await original<typeof import('@/lib/website/publicContracts')>(),
  listPublicContractOffers: async () => io.offers, publicContractResponse: (offer: unknown) => offer, diagnosePublicContractOffers: io.diagnostics }))
vi.mock('@/lib/external-contracts/publicationDto', async original => ({ ...await original<typeof import('@/lib/external-contracts/publicationDto')>(),
  mapContractPublicationToPublicDto: ({ publication }: { publication: { offer_reference: string } }) => ({ offer_reference: publication.offer_reference }) }))
vi.mock('@/lib/website/publicContractApi', async original => ({ ...await original<typeof import('@/lib/website/publicContractApi')>(),
  loadPublicationRevision: async () => ({ revision: 4, updatedAt: null, etag: '"same"' }) }))
import { GET as website } from '@/app/api/v1/website/public-contracts/route'
import { GET as api } from '@/app/api/v1/contracts/route'
import { requirePartnerOfferDirection } from '@/lib/partner-api/offerDirection'

const offer = (direction: string) => ({ offer_reference: `offer-${direction}`, energy_direction: direction })
beforeEach(() => {
  publicContractOfferCache.clear()
  io.company = A; io.open = {}; io.broken = false; io.offers = [offer('consumption'), offer('production')]
  io.diagnostics.mockImplementation(async () => ({ total: io.offers.length, visible: io.offers.length, hidden: 0, offers: io.offers.map(row => ({ ...row, blockers: [] })) }))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe.each([['the website', website], ['the API', api]] as const)('contract list for %s', (_name, route) => {
  const read = async (company: string, etag?: string) => {
    io.company = company
    const response = await route(new NextRequest('https://unit.test/feed?customer_type=private', { headers: etag ? { 'If-None-Match': etag } : {} }))
    const body = response.status === 304 ? null : await response.json()
    return { status: response.status, etag: response.headers.get('ETag')!, body, offers: body?.data?.map((row: { offer_reference: string }) => row.offer_reference) }
  }

  it('shows production offers for the company that has them on, and not for the other', async () => {
    io.open = { [A]: true }
    expect((await read(A)).offers).toEqual(['offer-consumption', 'offer-production'])
    expect((await read(B)).offers).toEqual(['offer-consumption'])
  })

  it('does not confirm an old answer after a shutdown or an opening', async () => {
    io.open = { [A]: true }
    const before = await read(A)
    expect((await read(A, before.etag)).status).toBe(304)
    io.open = {}
    const after = await read(A, before.etag)
    expect(after).toMatchObject({ status: 200, offers: ['offer-consumption'] })
    expect((await read(A, after.etag)).status).toBe(304)
    io.open = { [A]: true }
    expect(await read(A, after.etag)).toMatchObject({ status: 200, offers: ['offer-consumption', 'offer-production'] })
  })

  it('answers with an empty list and the reason when only production offers exist', async () => {
    io.offers = [offer('production')]
    expect(await read(A)).toMatchObject({ status: 200, offers: [], body: { meta: { feed_state: 'canonical_empty',
      empty_feed_authorization: { reason: 'canonical_no_visible_contracts', blockers: ['PRODUCTION_OFFERS_CLOSED'] } } } })
  })

  it('still refuses an empty list that the diagnostics contradict', async () => {
    io.offers = [offer('production')]
    io.diagnostics.mockResolvedValue({ total: 2, visible: 2, hidden: 0, offers: [] })
    expect((await read(A)).status).toBeGreaterThanOrEqual(500)
  })

  it('shows nothing when the setting cannot be read, but a list without production does not need it', async () => {
    io.broken = true
    expect((await read(A)).status).toBeGreaterThanOrEqual(500)
    publicContractOfferCache.clear(); io.offers = [offer('consumption')]
    expect((await read(A)).offers).toEqual(['offer-consumption'])
  })
})

describe('partner contracts', () => {
  const attempt = (companyId: string, direction: 'production' | 'consumption') => requirePartnerOfferDirection({ companyId, offerReference: direction, customerType: 'private', siteType: direction, field: 'site' })
  it('refuses production with its own code while off, and never consumption', async () => {
    io.open = { [A]: true }
    await expect(attempt(A, 'production')).resolves.toBeUndefined()
    await expect(attempt(B, 'production')).rejects.toMatchObject({ cause: { code: 'production_offers_closed', status: 422 } })
    await expect(attempt(B, 'consumption')).resolves.toBeUndefined()
  })
})
