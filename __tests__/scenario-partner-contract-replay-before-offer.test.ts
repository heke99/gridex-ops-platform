// scenario: 10
// Effektivisering 10 (shared path with OPS-1811-27): an identical contract registration
// replay returns the stored result from the idempotency ledger before today's default
// offer is read; without a stored receipt the offer error stays and nothing is written.
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  replay: false,
  stored: false,
  offers: vi.fn(async () => ['offer-public-1']),
  rpc: vi.fn(async () => ({ data: { contract_reference: 'contract-1', customer: { customer_reference: 'cust-1' }, site: { site_reference: 'site-1' } }, error: null })),
  client: { id: 'client-1', company_id: 'company-1', name: 'Partner', status: 'active', scopes: ['partner_contracts.write'], metadata: {} },
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: io.client }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
  integrationCredential: () => ({ ok: false }),
}))
vi.mock('@/lib/partner-api/defaultOffer', () => ({ readDefaultPartnerOfferReferences: io.offers }))
vi.mock('@/lib/partner-api/offerDirection', () => ({ requirePartnerOfferDirection: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/api/strictRequest', async (original) => ({
  ...await original<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { invalidRequest?: Error; execute: () => Promise<{ statusCode: number; body: unknown }> }) => {
    const stored = { statusCode: 201, body: { entity_id: 'contract-1' }, replayed: true }
    if (io.replay && io.stored) return stored
    // Like the real ledger: a not-started write releases the key and rethrows its cause.
    return input.execute().catch((error: unknown) => {
      throw error instanceof Error && error.name === 'IdempotentWriteNotStartedError' ? (error as Error & { cause: unknown }).cause : error
    })
  },
}))

import { handleSimplePartnerApi } from '@/lib/partner-api/simple'

const body = {
  customer: { customer_type: 'private', first_name: 'Anna', last_name: 'Test', soc_id: '199001011234', email: 'anna@example.invalid', invoice_address: 'Gatan 1', zip_code: '11122', city: 'Stockholm' },
  site: { site_electricity_type: 'CONSUMPTION', address: 'Gatan 1', zip_code: '11122', city: 'Stockholm' },
}
const post = () => handleSimplePartnerApi(new NextRequest('https://example.test/api/partner/v1/contract', {
  method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'contract-proof-1' }, body: JSON.stringify(body),
}), 'POST', ['contract'])

beforeEach(() => { io.offers.mockReset(); io.offers.mockImplementation(async () => ['offer-public-1']); io.rpc.mockClear() })

it('a replay after the offer set changed returns the stored receipt without a new write', async () => {
  io.replay = true; io.stored = true
  io.offers.mockResolvedValueOnce(['offer-a', 'offer-b'])
  const response = await post()
  expect(response?.status).toBe(201)
  expect(await response?.json()).toMatchObject({ entity_id: 'contract-1' })
  expect(io.offers).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('without a stored receipt the changed offer set is still refused and nothing is written', async () => {
  io.replay = false; io.stored = false
  io.offers.mockResolvedValueOnce(['offer-a', 'offer-b'])
  const response = await post()
  expect(response?.status).toBe(409)
  expect(await response?.json()).toMatchObject({ error: { code: 'default_offer_not_configured' } })
  expect(io.rpc).not.toHaveBeenCalled()
})

it('a first registration resolves the default offer once and writes with it', async () => {
  io.replay = false; io.stored = false
  const response = await post()
  const json = await response?.clone().json()
  expect([response?.status, json]).toEqual([201, expect.anything()])
  expect(io.offers).toHaveBeenCalledTimes(1)
  expect(io.rpc).toHaveBeenCalledWith('gridex_create_partner_contract_v1', expect.objectContaining({
    p_company_id: 'company-1', p_payload: expect.objectContaining({ offer_reference: 'offer-public-1' }),
  }))
})
