// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7: "Anläggning klar" was
// reported when any metering point on the site had an identity, even when the
// contract's own point had none (customerIntakeOrchestrator.ts:182-234). With a
// contract, only that contract's metering point counts. Two companies; synthetic ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, type FakeSupabaseCall, type Row } from './helpers/supabaseMock'

const state: { tables: Record<string, Row[]>; calls: FakeSupabaseCall[] } = { tables: {}, calls: [] }

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const fake = createFakeSupabase({ tables: state.tables })
      const builder = fake.client.from(table)
      state.calls.push(...fake.calls)
      return builder
    },
  },
}))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformation', () => ({ requestMissingFacilityInformation: vi.fn() }))
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ checkSupplierSwitchReadiness: vi.fn() }))

import { evaluateSiteFacilityIdentity } from '@/lib/customer-operations/customerIntakeOrchestrator'

const COMPANY = '00000000-0000-4000-8000-0000000007a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000007b0'
const CUSTOMER = '00000000-0000-4000-8000-0000000007c1'
const SITE = '00000000-0000-4000-8000-0000000007d1'
const CONTRACT_OWN = '00000000-0000-4000-8000-0000000007e1'
const CONTRACT_OTHER = '00000000-0000-4000-8000-0000000007e2'
const CONTRACT_FOREIGN = '00000000-0000-4000-8000-0000000007e3'
const POINT_OWN = '00000000-0000-4000-8000-0000000007f1'
const POINT_OTHER = '00000000-0000-4000-8000-0000000007f2'

function meter(id: string, identity: string | null, overrides: Row = {}): Row {
  return {
    id, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, status: 'active',
    product_direction: 'consumption', metering_point_id: identity, ediel_metering_point_id: null, meter_point_id: null, ediel_reference: null,
    created_at: id === POINT_OTHER ? '2026-12-02T00:00:00Z' : '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function contract(id: string, point: string | null, company = COMPANY): Row {
  return { id, company_id: company, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, metering_point_id: point, energy_direction: 'consumption' }
}

beforeEach(() => {
  state.calls = []
  state.tables = {
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_id: null, normalized_facility_id: null }],
    // The other contract's production point has an identity; the own point has none.
    metering_points: [meter(POINT_OWN, null), meter(POINT_OTHER, '735999000000000111', { product_direction: 'production' })],
    customer_contracts: [
      contract(CONTRACT_OWN, POINT_OWN),
      { ...contract(CONTRACT_OTHER, POINT_OTHER), energy_direction: 'production' },
      contract(CONTRACT_FOREIGN, POINT_OTHER, OTHER_COMPANY),
    ],
  }
})

describe('facility identity for one contract', () => {
  it('is not ready when only another contract\'s metering point has an identity', async () => {
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_OWN })
    expect(result).toMatchObject({ siteExists: true, facilityReady: false, meteringPointIdentity: null })
  })

  it('is ready with the identity of the contract\'s own metering point', async () => {
    state.tables.metering_points[0].metering_point_id = '735999000000000222'
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_OWN })
    expect(result).toMatchObject({ facilityReady: true, meteringPointIdentity: '735999000000000222', meteringPointId: POINT_OWN })
  })

  it('the other contract is ready with its own point', async () => {
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_OTHER })
    expect(result).toMatchObject({ facilityReady: true, meteringPointIdentity: '735999000000000111', meteringPointId: POINT_OTHER })
  })

  it('the site\'s own facility id is enough for any contract', async () => {
    state.tables.customer_sites[0].facility_id = '735999000000000333'
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_OWN })
    expect(result).toMatchObject({ facilityReady: true, facilityId: '735999000000000333', meteringPointIdentity: null })
  })

  it('a contract of another company is not found and lends no identity', async () => {
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_FOREIGN })
    expect(result).toMatchObject({ facilityReady: false, meteringPointIdentity: null })
    for (const call of state.calls.filter((entry) => entry.table === 'customer_contracts' || entry.table === 'metering_points')) {
      expect(call.filters).toContainEqual({ method: 'eq', column: 'company_id', value: COMPANY })
    }
  })

  it('a contract on another site lends no identity', async () => {
    state.tables.customer_contracts[0] = { ...contract(CONTRACT_OWN, POINT_OTHER), customer_site_id: '00000000-0000-4000-8000-0000000007d9', site_id: '00000000-0000-4000-8000-0000000007d9' }
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_OWN })
    expect(result).toMatchObject({ facilityReady: false, meteringPointIdentity: null })
  })

  it('without a contract the earlier site-wide answer is kept', async () => {
    const result = await evaluateSiteFacilityIdentity({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE })
    expect(result).toMatchObject({ facilityReady: true, meteringPointIdentity: '735999000000000111' })
  })
})
