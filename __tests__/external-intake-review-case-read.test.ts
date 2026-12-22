// Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 4): a failed read of the
// customer match review case must not be ignored. Before the fix the intake
// was set to needs_review without its case link, so nobody could find the
// case from the intake. Now the read error fails the intake (retryable: a
// failed intake is replayed on the same row). Synthetic ids, no personal data.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  intakeUpdates: [] as Array<Record<string, unknown>>,
  caseReads: [] as Array<Record<string, unknown>>,
  caseReadError: null as null | { code: string; message: string },
  caseMissing: false,
  events: [] as Array<Record<string, unknown>>,
}))

const COMPANY = { id: 'company-a', name: 'Bolag A', status: 'active', production_status: 'live', live_approved_at: '2026-01-01T00:00:00Z' }
const OFFER = {
  source_contract_offer_id: 'offer-1', contract_product_id: 'p-1', contract_product_version_id: 'pv-1',
  contract_publication_version_id: 'pub-1', legal_bundle_version_id: 'lb-1', canonical_offer_reference: 'OFFER-1',
  public_name: 'Rörligt', contract_type: 'variable', energy_direction: 'consumption', canonical_pricing_snapshot: {},
  valid_from: null, valid_to: null, publication_status: 'published', is_public: true, website_enabled: true, website_cta_enabled: true,
}

function table(name: string) {
  let op: 'select' | 'update' | 'insert' = 'select'
  const filters: Record<string, unknown> = {}
  const response = () => {
    if (name === 'companies') return { data: COMPANY, error: null }
    if (name === 'canonical_public_contract_offers_v') return { data: OFFER, error: null }
    if (name === 'external_contract_intakes' && op === 'insert') return { data: { id: 'intake-1' }, error: null }
    if (name === 'customer_match_review_cases') {
      state.caseReads.push({ ...filters })
      if (state.caseReadError) return { data: null, error: state.caseReadError }
      return { data: state.caseMissing ? null : { id: 'case-1' }, error: null }
    }
    return { data: null, error: null }
  }
  const q: Record<string, unknown> = {}
  Object.assign(q, {
    select: () => q,
    eq: (column: string, value: unknown) => { filters[column] = value; return q },
    update: (v: Record<string, unknown>) => { op = 'update'; if (name === 'external_contract_intakes') state.intakeUpdates.push(v); return q },
    insert: () => { op = 'insert'; return q },
    maybeSingle: async () => response(),
    single: async () => response(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
  })
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/external-contracts/publicFormRateLimit', () => ({ assertExternalContractRateLimit: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (name: string) => table(name) } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: async (event: Record<string, unknown>) => { state.events.push(event) } }))
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({ customer: { id: 'customer-existing' }, auditMetadata: { matcher: 'customer_matching_service_v1' } }),
}))
vi.mock('@/lib/customers/canonicalOnboarding', () => ({
  canonicalIdempotencyKey: ({ sourceId }: { sourceId: string }) => `external_contract:${sourceId}`,
  onboardCustomerGraph: async () => ({ ok: false, code: 'ambiguous_customer_match', correlation_id: 'corr-1', operation_id: 'op-1', candidate_customer_ids: ['customer-existing'] }),
}))

import { createExternalContractIntake } from '@/lib/external-contracts/intake'

const input = {
  companySlug: 'bolag-a', offerReference: 'OFFER-1', customerType: 'private' as const,
  firstName: 'Test', lastName: 'Person', companyName: null, email: 'annan@example.test', phone: '0700000000',
  personalNumber: '19121212-1212', orgNumber: null, facilityId: '735999000000000006', meterPointId: null,
  street: 'Gata 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', startType: null, requestedStartDate: null,
}

beforeEach(() => {
  state.intakeUpdates = []
  state.caseReads = []
  state.caseReadError = null
  state.caseMissing = false
  state.events = []
})

describe('review case read after an ambiguous public intake', () => {
  it('reads the case in the intake company and links it', async () => {
    const result = await createExternalContractIntake(input)
    expect(state.caseReads).toEqual([{ company_id: 'company-a', onboarding_operation_id: 'op-1' }])
    expect(result).toMatchObject({ status: 'needs_review', caseId: 'case-1' })
  })

  it('fails the intake instead of dropping the case link when the read fails', async () => {
    state.caseReadError = { code: '57014', message: 'synthetic timeout' }
    await expect(createExternalContractIntake(input)).rejects.toMatchObject({ message: 'synthetic timeout' })
    expect(state.intakeUpdates.some((update) => update.status === 'needs_review')).toBe(false)
    expect(state.intakeUpdates.at(-1)).toMatchObject({ status: 'failed' })
    expect(state.events).toHaveLength(0)
  })

  it('fails the intake when the ambiguous onboarding left no case to link', async () => {
    state.caseMissing = true
    await expect(createExternalContractIntake(input)).rejects.toThrow(/customer_match_review_case_missing/)
    expect(state.intakeUpdates.some((update) => update.status === 'needs_review')).toBe(false)
    expect(state.intakeUpdates.at(-1)).toMatchObject({ status: 'failed' })
    expect(state.events).toHaveLength(0)
  })
})
