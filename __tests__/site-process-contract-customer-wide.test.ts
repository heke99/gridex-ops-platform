// Owner decision 2026-12-19 (multi-facility fullmakt) in the site process
// context (AVT-097/098 boundary). Without a contract-bound operation, a
// fullmakt of the same company and customer without a facility link covers the
// chosen facility. A contract-bound operation keeps the Z03 gate rule
// (gridex_supplier_switch_power_of_attorney_v1): the fullmakt must be bound to
// the contract's facility, so a customer-wide fullmakt does not count there.
// Getting facility information is not the switch: for that purpose a fullmakt of the same
// company and customer that covers the facility is enough, also without a contract link.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

import { resolveAuthorizationForOperation } from '@/lib/customer-operations/customerSiteProcessContext'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const SITE = '33333333-3333-4333-8333-333333333333'
const OTHER_SITE = '33333333-3333-4333-8333-333333333399'
const CONTRACT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONTRACT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const MP_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
const MP_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'

function poaId(n: number) {
  return `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`
}
function docId(n: number) {
  return `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
}

function poa(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: poaId(n),
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    customer_site_id: SITE,
    contract_id: null,
    customer_contract_id: null,
    metering_point_id: null,
    scope: 'supplier_switch',
    status: 'signed',
    signed_at: '2026-01-01T10:00:00Z',
    accepted_at: '2026-01-01T10:00:00Z',
    valid_from: '2026-01-01',
    valid_to: '2027-12-31',
    valid_until: null,
    expires_at: null,
    revoked_at: null,
    signed_scope_snapshot: ['supplier_switch'],
    scope_summary: { scopes: ['supplier_switch'] },
    fullmakt_snapshot: {},
    created_at: `2026-01-01T10:00:${String(n % 60).padStart(2, '0')}Z`,
    ...extra,
  }
}

function doc(n: number, poaNumber: number, extra: Record<string, unknown> = {}) {
  return {
    id: docId(n),
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    power_of_attorney_id: poaId(poaNumber),
    customer_contract_id: null,
    status: 'active',
    ...extra,
  }
}

function scope(docNumber: number) {
  return {
    id: `66666666-6666-4666-8666-${String(docNumber).padStart(12, '0')}`,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    authorization_document_id: docId(docNumber),
    status: 'active',
    revoked_at: null,
    valid_from: '2026-01-01',
    valid_to: '2027-12-31',
    covers_current_supplier_contract: true,
    covers_grid_owner_data: true,
    covers_metering_data: true,
  }
}

function contract(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    customer_site_id: SITE,
    site_id: SITE,
    metering_point_id: id === CONTRACT_A ? MP_A : MP_B,
    status: 'signed',
    ...extra,
  }
}

function meter(id: string) {
  return { id, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, status: 'active' }
}

function seed(input: { poas: Array<Record<string, unknown>>; docs?: Array<Record<string, unknown>>; scopes?: Array<Record<string, unknown>> }) {
  db.current!.rows = {
    customer_contracts: [contract(CONTRACT_A), contract(CONTRACT_B)],
    metering_points: [meter(MP_A), meter(MP_B)],
    powers_of_attorney: input.poas,
    customer_authorization_documents: input.docs ?? [],
    authorization_scopes: input.scopes ?? [],
  }
}

const resolveFor = (contractId: string | null, extra: Record<string, unknown> = {}) =>
  resolveAuthorizationForOperation({
    companyId: COMPANY,
    customerId: CUSTOMER,
    siteId: SITE,
    contractId,
    requiredScope: 'supplier_switch',
    ...extra,
  })

beforeEach(() => {
  db.current = createFakeDb()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})


const wide = (n: number, extra: Record<string, unknown> = {}) => poa(n, { site_id: null, customer_site_id: null, ...extra })

describe('customer-wide fullmakt without a contract-bound operation', () => {
  it('covers the chosen facility and records the coverage', async () => {
    seed({ poas: [wide(1)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
    const result = await resolveFor(null)
    expect(result.blockers).toEqual([])
    expect(result.allowed).toBe(true)
    expect(result.powerOfAttorneyId).toBe(poaId(1))
    expect(result.authorizationId).toBe(docId(1))
    expect(result.evidence).toMatchObject({ site_id: SITE, facility_coverage: 'customer_wide', exact_site_only: false })
  })

  it('covers another facility of the same customer as well', async () => {
    seed({ poas: [wide(1)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
    const result = await resolveFor(null, { siteId: OTHER_SITE })
    expect(result.allowed).toBe(true)
    expect(result.evidence).toMatchObject({ site_id: OTHER_SITE, facility_coverage: 'customer_wide' })
  })

  it('accepts a site-specific authorization document of the customer-wide fullmakt for the chosen facility only', async () => {
    seed({ poas: [wide(1)], docs: [doc(1, 1, { site_id: SITE })], scopes: [scope(1)] })
    expect((await resolveFor(null)).allowed).toBe(true)
    const other = await resolveFor(null, { siteId: OTHER_SITE })
    expect(other.allowed).toBe(false)
    expect(other.blockers.map((b) => b.code)).toContain('authorization_document_missing_for_site')
  })

  it('refuses a customer-wide fullmakt of another customer or company', async () => {
    for (const extra of [{ customer_id: '22222222-2222-4222-8222-222222222299' }, { company_id: OTHER_COMPANY }]) {
      seed({ poas: [wide(1, extra)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
      const result = await resolveFor(null)
      expect(result.allowed).toBe(false)
      expect(result.powerOfAttorneyId).toBeNull()
    }
  })

  it('refuses a fullmakt bound to another facility, contradictory facility fields and a point-only row', async () => {
    for (const row of [
      poa(1, { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }),
      poa(1, { site_id: SITE, customer_site_id: OTHER_SITE }),
      wide(1, { metering_point_id: MP_A }),
      wide(1, { evidence_payload: { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: OTHER_SITE } } } }),
    ]) {
      seed({ poas: [row], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
      const result = await resolveFor(null)
      expect(result.allowed).toBe(false)
      expect(result.powerOfAttorneyId).toBeNull()
    }
  })

  // Plan row 3v: as the readiness view, the newest usable fullmakt decides; a
  // newer revoked version no longer ends the chain without a contract.
  it('a newer revoked customer-wide version does not decide; the older valid one does', async () => {
    seed({ poas: [poa(1), wide(2, { revoked_at: '2026-06-01T00:00:00Z', status: 'revoked' })], docs: [doc(1, 1)], scopes: [scope(1)] })
    const result = await resolveFor(null)
    expect(result.allowed).toBe(true)
    expect(result.evidence.governing_power_of_attorney_id).toBe(poaId(1))
  })

  it('with only a revoked customer-wide version, that version records why the chain stops', async () => {
    seed({ poas: [wide(2, { revoked_at: '2026-06-01T00:00:00Z', status: 'revoked' })], docs: [doc(2, 2, { site_id: null })], scopes: [scope(2)] })
    const result = await resolveFor(null)
    expect(result.allowed).toBe(false)
    expect(result.evidence).toMatchObject({ governing_power_of_attorney_id: poaId(2), governing_rejection: 'revoked' })
  })
})

describe('contract-bound operation keeps the Z03 gate facility rule', () => {
  it('does not count a customer-wide fullmakt even when it is linked to the contract', async () => {
    seed({ poas: [wide(1, { customer_contract_id: CONTRACT_A, contract_id: CONTRACT_A })], docs: [doc(1, 1, { site_id: null, customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.powerOfAttorneyId).toBeNull()
  })
})

describe('facility information for a contract (owner decision 2026-12-19, plan 8.1)', () => {
  const info = { requiredScope: 'facility_information' }

  it('accepts a customer-wide fullmakt, but never for the supplier switch', async () => {
    seed({ poas: [wide(1)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A, info)
    expect(result).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(1), authorizationId: docId(1), blockers: [] })
    expect(result.evidence).toMatchObject({ contract_id: CONTRACT_A, contract_bound: false, facility_coverage: 'customer_wide', required_scope: 'facility_information' })
    const forSwitch = await resolveFor(CONTRACT_A)
    expect(forSwitch.allowed).toBe(false)
    // Staff are told that the fullmakt exists, why it does not help and what to do.
    expect(forSwitch.blockers).toEqual([expect.objectContaining({ code: 'valid_site_authorization_missing', message: expect.stringContaining('Skicka en fullmaktslänk för avtalet') })])
  })

  it.each([['without a contract link', {}], ['linked to another contract of the facility', { customer_contract_id: CONTRACT_B }]])(
    'accepts a fullmakt bound to the facility %s, but never for the supplier switch', async (_name, extra) => {
      seed({ poas: [poa(1, extra)], docs: [doc(1, 1, extra)], scopes: [scope(1)] })
      expect(await resolveFor(CONTRACT_A, info)).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(1) })
      expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
    })

  it('uses the contract’s own fullmakt first', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A }), wide(2)], docs: [doc(1, 1), doc(2, 2, { site_id: null })], scopes: [scope(1), scope(2)] })
    const result = await resolveFor(CONTRACT_A, info)
    expect(result.powerOfAttorneyId).toBe(poaId(1))
    expect(result.evidence).toMatchObject({ contract_bound: true })
  })

  it.each([
    ['another customer', { customer_id: '22222222-2222-4222-8222-222222222299' }],
    ['another company', { company_id: OTHER_COMPANY }],
    ['another facility', { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }],
    ['a revoked fullmakt', { status: 'revoked', revoked_at: '2026-06-01T00:00:00Z' }],
    ['an ended fullmakt', { valid_to: '2026-12-18' }],
    ['contradictory contract fields', { site_id: SITE, customer_site_id: SITE, customer_contract_id: CONTRACT_A, contract_id: CONTRACT_B }],
  ])('refuses %s', async (_name, extra) => {
    seed({ poas: [wide(1, extra)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A, info)).allowed).toBe(false)
  })

  it('refuses a contract of another company', async () => {
    seed({ poas: [wide(1)], docs: [doc(1, 1, { site_id: null })], scopes: [scope(1)] })
    db.current!.rows.customer_contracts = [contract(CONTRACT_A, { company_id: OTHER_COMPANY })]
    const result = await resolveFor(CONTRACT_A, info)
    expect(result.blockers.map((b) => b.code)).toEqual(['authorization_contract_not_found_for_site'])
  })
})
