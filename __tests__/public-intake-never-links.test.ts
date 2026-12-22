// Review 2026-12-16 round 2, section 6 (step 8 of the serial plan): the public
// /teckna-avtal form has no login, so a matching personnummer is no proof that
// the submitter is the existing customer. Public intake never links to an
// existing customer: it asks the canonical onboarding with policy create_only,
// which turns any identity match into a review case and adds nothing to the
// existing customer. Synthetic ids, no personal data.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  commands: [] as Array<Record<string, unknown>>,
  intakeUpdates: [] as Array<Record<string, unknown>>,
  intakeInserts: [] as Array<Record<string, unknown>>,
  events: [] as Array<Record<string, unknown>>,
  match: null as null | { id: string },
  onboardResult: null as Record<string, unknown> | null,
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
  let values: Record<string, unknown> = {}
  const response = () => {
    if (name === 'companies') return { data: COMPANY, error: null }
    if (name === 'canonical_public_contract_offers_v') return { data: OFFER, error: null }
    if (name === 'external_contract_intakes' && op === 'insert') return { data: { id: 'intake-1' }, error: null }
    if (name === 'customer_match_review_cases') return { data: { id: 'case-1' }, error: null }
    return { data: null, error: null }
  }
  const q: Record<string, unknown> = {}
  Object.assign(q, {
    select: () => q,
    eq: () => q,
    update: (v: Record<string, unknown>) => { op = 'update'; values = v; if (name === 'external_contract_intakes') state.intakeUpdates.push(v); return q },
    insert: (v: Record<string, unknown>) => { op = 'insert'; values = v; if (name === 'external_contract_intakes') state.intakeInserts.push(v); return q },
    maybeSingle: async () => response(),
    single: async () => response(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null, values }).then(resolve),
  })
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (name: string) => table(name), rpc: async () => ({ data: { allowed: true }, error: null }) } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: async (event: Record<string, unknown>) => { state.events.push(event) } }))
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({
    customer: state.match,
    auditMetadata: { matcher: 'customer_matching_service_v1', matched_customer_id: state.match?.id ?? null },
  }),
}))
vi.mock('@/lib/customers/canonicalOnboarding', () => ({
  canonicalIdempotencyKey: ({ sourceId }: { sourceId: string }) => `external_contract:${sourceId}`,
  onboardCustomerGraph: async (command: Record<string, unknown>) => {
    state.commands.push(command)
    return state.onboardResult
  },
}))

import { externalContractErrorFlash, sanitizeExternalContractFlash } from '@/lib/external-contracts/publicIntakeFlash'
import { createExternalContractIntake } from '@/lib/external-contracts/intake'

const input = (overrides: Record<string, unknown> = {}) => ({
  companySlug: 'bolag-a', offerReference: 'OFFER-1', customerType: 'private' as const,
  firstName: 'Test', lastName: 'Person', companyName: null, email: 'annan@example.test', phone: '0700000000',
  personalNumber: '19121212-1212', orgNumber: null, facilityId: '735999000000000006', meterPointId: null,
  street: 'Gata 1', postalCode: '11111', city: 'Stad', startType: 'switch' as const, moveInDate: null, priceAreaCode: 'SE3', requestedStartDate: null,
  ...overrides,
})

beforeEach(() => {
  state.commands = []
  state.intakeUpdates = []
  state.intakeInserts = []
  state.events = []
  state.match = null
  state.onboardResult = { ok: true, customer_id: 'customer-new', site_id: 'site-new', metering_point_id: null, contract_id: null, task_id: 'task-1', info_request_id: 'ir-1', customer_number: 'K1', correlation_id: 'corr-1' }
})

describe('public intake never links to an existing customer', () => {
  it('a personnummer that matches an existing customer gives a review case and nothing linked', async () => {
    state.match = { id: 'customer-existing' }
    state.onboardResult = { ok: false, code: 'ambiguous_customer_match', correlation_id: 'corr-1', operation_id: 'op-1', candidate_customer_ids: ['customer-existing'] }

    const result = await createExternalContractIntake(input())

    expect(state.commands).toHaveLength(1)
    expect(state.commands[0]).toMatchObject({ matching_policy: 'create_only', existing_customer_id: null })
    expect(result).toEqual({ intakeId: 'intake-1', status: 'needs_review', customerId: null, caseId: 'case-1' })
    const finalUpdate = state.intakeUpdates.at(-1) ?? {}
    expect(finalUpdate).toMatchObject({ status: 'needs_review', created_case_id: 'case-1' })
    expect(finalUpdate).not.toHaveProperty('created_customer_id')
    expect(String((finalUpdate.issues as string[]).at(-1))).toMatch(/matchar en befintlig kund/)
  })

  it('never asks the onboarding to link, even when the matcher found no customer', async () => {
    await createExternalContractIntake(input())

    expect(state.commands[0]).toMatchObject({ matching_policy: 'create_only', existing_customer_id: null })
  })

  it('several candidates are reported as several', async () => {
    state.onboardResult = { ok: false, code: 'ambiguous_customer_match', correlation_id: 'corr-1', operation_id: 'op-1', candidate_customer_ids: ['c-1', 'c-2'] }

    await createExternalContractIntake(input())

    expect(String((state.intakeUpdates.at(-1)?.issues as string[]).at(-1))).toMatch(/Flera möjliga kunder/)
  })
})

describe('public intake validates identity numbers', () => {
  it('an invalid personnummer is recorded as an issue', async () => {
    await createExternalContractIntake(input({ personalNumber: '19121212-1213' }))

    expect(state.intakeInserts[0]?.issues).toContain('Personnumret är inte giltigt.')
  })

  it('an invalid organisationsnummer is recorded as an issue', async () => {
    await createExternalContractIntake(input({ customerType: 'business', companyName: 'AB', personalNumber: null, orgNumber: '556000-0002' }))

    expect(state.intakeInserts[0]?.issues).toContain('Organisationsnumret är inte giltigt.')
  })

  it.each([['facilityId', 'Anläggnings-ID'], ['meterPointId', 'Mätpunkts-ID']])('a wrong check digit in %s is told to the customer and nothing is saved', async (field, label) => {
    const error = await createExternalContractIntake(input({ [field]: '735999000000000001' })).catch((caught) => caught)

    expect(externalContractErrorFlash(error)).toMatch(new RegExp(`^${label} ska ha 18 siffror`))
    expect(sanitizeExternalContractFlash('error', externalContractErrorFlash(error))?.message).toBe(error.message)
    expect([state.intakeInserts, state.commands]).toEqual([[], []])
  })

  it('without any id, grid area or price area the address is enough', async () => {
    await createExternalContractIntake(input({ facilityId: null, priceAreaCode: null }))

    expect(state.intakeInserts[0]?.issues).toEqual([])
    expect(state.commands[0]).toMatchObject({
      site: { facility_id: null, street: 'Gata 1', postal_code: '11111', city: 'Stad', price_area_code: null }, metering_point: null,
      task: { priority: 'normal', description: expect.stringContaining('hämtas från nätägaren med kundens fullmakt') },
    })
  })

  it('neither id nor address is told to staff, and two homes without id are two applications', async () => {
    await createExternalContractIntake(input({ facilityId: null, street: null }))
    await createExternalContractIntake(input({ facilityId: null }))
    await createExternalContractIntake(input({ facilityId: null, street: 'Gata 2' }))

    expect(state.intakeInserts[0]?.issues).toEqual(['Adress, postnummer och ort behövs när anläggnings-ID saknas.'])
    expect(new Set(state.intakeInserts.map((row) => row.idempotency_key)).size).toBe(3)
  })

  it('valid numbers give no identity issue', async () => {
    await createExternalContractIntake(input())
    await createExternalContractIntake(input({ customerType: 'business', companyName: 'AB', personalNumber: null, orgNumber: '556036-0793' }))

    for (const insert of state.intakeInserts) {
      expect(insert.issues).not.toContain('Personnumret är inte giltigt.')
      expect(insert.issues).not.toContain('Organisationsnumret är inte giltigt.')
      expect(insert.issues).toEqual([])
    }
  })
})
