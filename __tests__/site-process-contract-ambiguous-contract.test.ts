// Related to AVT-102: without a caller-given contract the site context used to
// pick the newest signed contract silently, even when two contracts exist on
// the same facility, and accepted contradictory site link fields. Both are now
// review blockers; the chosen contract id is kept only as evidence so the
// switch-vs-move-in input (AVT-096) does not change.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/siteProcessContractDb'

const db = vi.hoisted(() => ({ current: null as ReturnType<typeof createFakeDb> | null }))

vi.mock('@/lib/supabase/service', async () => {
  const { fakeSupabaseService } = await import('./helpers/siteProcessContractDb')
  return {
    supabaseService: new Proxy({}, {
      get: (_target, property) => (fakeSupabaseService(db.current!) as Record<string | symbol, unknown>)[property],
    }),
  }
})
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ checkSupplierSwitchReadiness: vi.fn() }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformation', () => ({ requestMissingFacilityInformation: vi.fn() }))

import { isContractOperationallyReadyForSite } from '@/lib/customer-operations/customerSiteProcessContext'
import { evaluateCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const SITE = '33333333-3333-4333-8333-333333333333'
const OTHER_SITE = '33333333-3333-4333-8333-333333333399'
const CONTRACT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONTRACT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function contract(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, status: 'signed',
    signed_at: id === CONTRACT_A ? '2026-11-01T10:00:00Z' : '2026-12-01T10:00:00Z', requested_start_date: '2027-02-01', metadata: {},
    ...extra,
  }
}
const readiness = (id: string) => ({ company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, customer_contract_id: id, agreement_ready: true, agreement_signed: true })
const codes = (blockers: Array<{ code: string }>) => blockers.map((blocker) => blocker.code)

function seed(contracts: Array<Record<string, unknown>>) {
  db.current!.rows = {
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, metadata: {} }],
    customer_contracts: contracts,
    customer_contract_lifecycle_readiness_v: [readiness(CONTRACT_A), readiness(CONTRACT_B)],
  }
}

beforeEach(() => {
  db.current = createFakeDb()
})

describe('avtalsval utan angivet avtal', () => {
  it('två signerade avtal på samma anläggning är tvetydigt', async () => {
    seed([contract(CONTRACT_A), contract(CONTRACT_B)])
    const result = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE })
    expect(result.ready).toBe(false)
    expect(codes(result.blockers)).toContain('contract_ambiguous_for_site')
    expect(result.evidence.candidate_contract_ids).toEqual([CONTRACT_B, CONTRACT_A])

    const decision = await evaluateCustomerIntake({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE })
    expect(decision.state).toBe('needs_contract_or_poa')
    expect(codes(decision.blockers)).toContain('contract_ambiguous_for_site')
  })

  it('ett angivet avtal är inte tvetydigt även om ett annat finns', async () => {
    seed([contract(CONTRACT_A), contract(CONTRACT_B)])
    const result = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(result.ready).toBe(true)
    expect(result.contractId).toBe(CONTRACT_A)
  })

  it('ett enda avtal utan angivet id är klart', async () => {
    seed([contract(CONTRACT_A)])
    const result = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE })
    expect(result.ready).toBe(true)
  })

  it('motstridiga sitefält på avtalet stoppar', async () => {
    seed([contract(CONTRACT_A, { site_id: OTHER_SITE })])
    const result = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_A })
    expect(result.ready).toBe(false)
    expect(codes(result.blockers)).toContain('contract_site_link_conflict')
  })

  it('annat bolags avtal räknas inte', async () => {
    seed([contract(CONTRACT_A), contract(CONTRACT_B, { company_id: OTHER_COMPANY })])
    const result = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE })
    expect(result.ready).toBe(true)
    expect(result.contractId).toBe(CONTRACT_A)
    const other = await isContractOperationallyReadyForSite({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT_B })
    expect(other.ready).toBe(false)
    expect(codes(other.blockers)).toContain('contract_missing')
  })
})
