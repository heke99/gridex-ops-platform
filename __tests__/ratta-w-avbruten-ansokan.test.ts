// OPS-124: en avbruten ansökan på /teckna-avtal fortsätter på samma ärende vid nytt försök. Bara påhittade uppgifter.
import { beforeEach, expect, it, vi } from 'vitest'
import type { RestMemory, Row } from './fixtures/rest-memory-write'

const io = vi.hoisted(() => ({ db: null as unknown as RestMemory, graph: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { restMemory, restMemoryClient } = await import('./fixtures/rest-memory-write')
  io.db = restMemory()
  return { supabaseService: restMemoryClient(io.db) }
})
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: vi.fn() }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ customer: null, auditMetadata: {} }) }))
vi.mock('@/lib/customers/canonicalOnboarding', () => ({
  canonicalIdempotencyKey: ({ sourceId }: { sourceId: string }) => `external_contract:${sourceId}`, onboardCustomerGraph: io.graph,
}))
const { createExternalContractIntake } = await import('@/lib/external-contracts/intake')

const input = {
  companySlug: 'bolag-a', offerReference: 'OFFER-1', customerType: 'private' as const, firstName: 'Test', lastName: 'Person', companyName: null,
  email: 'test@example.invalid', phone: null, personalNumber: '19121212-1212', orgNumber: null, facilityId: '735999000000000006', meterPointId: null,
  street: 'Gata 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', requestedStartDate: null,
}
const intake = () => io.db.tables.external_contract_intakes[0]
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

beforeEach(async () => {
  io.db.tables = {
    companies: [{ id: 'company-a', slug: 'bolag-a', name: 'Bolag A', status: 'active', production_status: 'live', live_approved_at: '2026-01-01T00:00:00Z' }],
    canonical_public_contract_offers_v: [{ company_id: 'company-a', source_contract_offer_id: 'offer-1', contract_product_id: 'p-1', contract_product_version_id: 'pv-1',
      contract_publication_version_id: 'pub-1', legal_bundle_version_id: 'lb-1', canonical_offer_reference: 'OFFER-1', offer_reference: 'OFFER-1', public_name: 'Rörligt',
      contract_type: 'variable', energy_direction: 'consumption', canonical_pricing_snapshot: {}, valid_from: null, valid_to: null, publication_status: 'published',
      is_public: true, website_enabled: true, website_cta_enabled: true }],
    external_contract_intakes: [],
  }
  io.graph.mockReset().mockResolvedValue({ ok: true, customer_id: 'customer-1', contract_id: 'contract-1', task_id: 'case-1' })
  // Skapa ansökan och låtsas att processen dog mitt i.
  await createExternalContractIntake(input)
  Object.assign(intake(), { status: 'processing', created_customer_id: null, created_case_id: null })
  io.graph.mockClear()
})

it('tar över en avbruten ansökan och fortsätter på samma ärende', async () => {
  intake().updated_at = minutesAgo(60)
  const result = await createExternalContractIntake(input)
  expect(result).toMatchObject({ intakeId: intake().id, status: 'needs_review', customerId: 'customer-1' })
  expect(io.db.tables.external_contract_intakes).toHaveLength(1)
  expect((io.graph.mock.calls[0][0] as Row).idempotency_key).toBe(`external_contract:${intake().id}`)
})
it('låter bara ett av två samtidiga försök fortsätta', async () => {
  intake().updated_at = minutesAgo(60)
  await Promise.all([createExternalContractIntake(input), createExternalContractIntake(input)])
  expect(io.graph).toHaveBeenCalledTimes(1)
})
it('motprov: en pågående ansökan lämnas i fred', async () => {
  intake().updated_at = minutesAgo(1)
  expect(await createExternalContractIntake(input)).toMatchObject({ status: 'processing' })
  expect(io.graph).not.toHaveBeenCalled()
})
