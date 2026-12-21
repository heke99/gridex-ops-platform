// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
// Customer card data for the fullmakt link: company-bound reads, contracts
// without a valid fullmakt, signer kind and expired links.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ tenantSelect: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: mocks.tenantSelect }))

import { loadPoaSigningLinkCard, POA_SIGNING_LINK_PERMISSIONS } from '@/lib/customers/poaSigningLinkAdmin'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const now = new Date('2026-12-19T12:00:00Z')

function query(result: unknown) {
  const chain: Record<string, unknown> = {}
  for (const method of ['eq', 'in', 'order', 'limit']) chain[method] = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => result)
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return chain
}

const tables: Record<string, unknown> = {}
beforeEach(() => {
  vi.clearAllMocks()
  tables.customers = { data: { id: CUSTOMER, customer_type: 'business', company_name: 'B AB', org_number: '5566778899', email: 'b@example.invalid' }, error: null }
  tables.customer_contracts = { data: [
    { id: 'k1', contract_number: 'A-1', contract_name: 'Avtal 1', status: 'signed', customer_site_id: 's1' },
    { id: 'k2', contract_number: 'A-2', contract_name: 'Avtal 2', status: 'active', site_id: 's2' },
  ], error: null }
  tables.powers_of_attorney = { data: [
    { id: 'p1', company_id: COMPANY, customer_id: CUSTOMER, status: 'signed', accepted_at: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z', customer_site_id: 's1',
      customer_contract_id: 'k1', scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], created_at: '2026-01-01T00:00:00Z' },
    { id: 'p2', company_id: COMPANY, customer_id: CUSTOMER, status: 'revoked', accepted_at: '2026-01-01T00:00:00Z', revoked_at: '2026-02-01T00:00:00Z', customer_site_id: 's2' },
  ], error: null }
  tables.metering_points = { data: [{ id: 'm1', customer_site_id: 's1', site_id: 's1' }], error: null }
  tables.power_of_attorney_signing_links = { data: [
    { id: 'l1', customer_contract_id: 'k2', status: 'pending', signer_kind: 'authorized_representative', recipient_email: 'r@example.invalid',
      created_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-08T00:00:00Z', delivery: { outcome: 'sent' },
      terms_snapshot: { validity: { schema: 'gridex_poa_validity_choice_v1', starts: 'fixed_date', start_date: '2027-01-15', ends: 'months',
        months: 24, end_date: null } } },
  ], error: null }
  mocks.tenantSelect.mockImplementation((_company: string, table: string) => query(tables[table]))
})

describe('customer card fullmakt link data', () => {
  it('needs poa.write and customers.read together', () => {
    expect(POA_SIGNING_LINK_PERMISSIONS).toEqual({ allOf: ['poa.write', 'customers.read'] })
  })

  it('reads only within the company and marks contracts that already have a valid fullmakt', async () => {
    const card = await loadPoaSigningLinkCard(COMPANY, CUSTOMER, now)
    expect(mocks.tenantSelect.mock.calls.every(([company]) => company === COMPANY)).toBe(true)
    expect(card).toMatchObject({ customerName: 'B AB', signerKind: 'authorized_representative', customerEmail: 'b@example.invalid' })
    expect(card?.contracts).toEqual([
      { id: 'k1', label: 'A-1 · Avtal 1', siteId: 's1', hasValidPoa: true, facilityInformationPoa: false },
      { id: 'k2', label: 'A-2 · Avtal 2', siteId: 's2', hasValidPoa: false, facilityInformationPoa: false },
    ])
    expect(card?.links[0]).toMatchObject({ id: 'l1', status: 'pending', expired: true, delivery: 'sent',
      validityLabel: 'från 2027-01-15, 24 månader' })
  })

  it('returns nothing for a customer outside the company', async () => {
    tables.customers = { data: null, error: null }
    expect(await loadPoaSigningLinkCard(COMPANY, CUSTOMER, now)).toBeNull()
  })
})

// Owner decision 2026-12-19: a customer-wide fullmakt of the same company and customer
// covers facility information for every facility. The supplier switch needs a fullmakt
// linked to the contract, so the contract stays selectable for a link and the card says why.
describe('a fullmakt that is not linked to the contract', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000ff'
  const wide = (values: Record<string, unknown> = {}) => ({ id: 'w1', company_id: COMPANY, customer_id: CUSTOMER, status: 'signed',
    source: 'website_api', accepted_at: '2026-06-01T10:00:00Z', valid_from: '2026-06-01', valid_to: '2027-05-31',
    expires_at: '2027-05-31T22:00:00Z', site_id: null, customer_site_id: null, metering_point_id: null, document_id: 'doc-1',
    metadata: {}, scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], created_at: '2026-06-01T10:00:00Z', ...values })
  const flags = async (poas: unknown[]) => {
    tables.powers_of_attorney = { data: poas, error: null }
    const contracts = (await loadPoaSigningLinkCard(COMPANY, CUSTOMER, now))!.contracts
    expect(contracts.map((contract) => contract.hasValidPoa)).toEqual([false, false])
    return contracts.map((contract) => contract.facilityInformationPoa)
  }

  it('covers facility information for every facility, and a link can be sent for each contract', async () => {
    expect(await flags([wide()])).toEqual([true, true])
  })

  it('never counts another customer’s or company’s fullmakt', async () => {
    expect(await flags([wide({ customer_id: OTHER })])).toEqual([false, false])
    expect(await flags([wide({ company_id: OTHER })])).toEqual([false, false])
    expect(await flags([{ id: 'p9', company_id: OTHER, customer_id: CUSTOMER, status: 'signed',
      accepted_at: '2026-01-01T00:00:00Z', customer_site_id: 's1' }])).toEqual([false, false])
  })

  it('does not count an expired, revoked, ended, not yet started or unarchived customer-wide fullmakt', async () => {
    expect(await flags([wide({ valid_to: '2026-12-18', expires_at: '2026-12-18T23:00:00Z' })])).toEqual([false, false])
    expect(await flags([wide({ status: 'revoked', revoked_at: '2026-12-01T00:00:00Z' })])).toEqual([false, false])
    expect(await flags([wide({ status: 'expired' })])).toEqual([false, false])
    expect(await flags([wide({ valid_from: '2027-01-15' })])).toEqual([false, false])
    expect(await flags([wide({ document_id: null })])).toEqual([false, false])
    expect(await flags([wide({ source: 'ops_poa_signing_link', metadata: { poa_signing_link_archive_pending: true } })])).toEqual([false, false])
  })

  it('a site-bound fullmakt for another facility, or one bound only to a metering point, does not count', async () => {
    expect(await flags([wide({ customer_site_id: 's9', site_id: 's9' })])).toEqual([false, false])
    expect(await flags([wide({ metering_point_id: 'm1' })])).toEqual([false, false])
  })

  it('one bound to the facility but not to the contract covers facility information only there', async () => {
    expect(await flags([wide({ customer_site_id: 's1', site_id: 's1' })])).toEqual([true, false])
  })
})

describe('the fullmakt the contract’s switch can use', () => {
  const linked = (values: Record<string, unknown> = {}) => ({ id: 'c1', company_id: COMPANY, customer_id: CUSTOMER, status: 'signed',
    accepted_at: '2026-06-01T10:00:00Z', valid_from: '2026-06-01', valid_to: '2027-05-31', customer_site_id: 's1', site_id: 's1',
    customer_contract_id: 'k1', contract_id: null, metering_point_id: null, scope: 'supplier_switch',
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], created_at: '2026-06-01T10:00:00Z', ...values })
  const has = async (...poas: unknown[]) => {
    tables.powers_of_attorney = { data: poas, error: null }
    return (await loadPoaSigningLinkCard(COMPANY, CUSTOMER, now))!.contracts[0].hasValidPoa
  }

  it.each<[string, Record<string, unknown>, boolean]>([
    ['linked to the contract and facility', {}, true],
    ['starting later', { valid_from: '2027-01-15' }, true],
    ['for the facility’s metering point', { metering_point_id: 'm1' }, true],
    ['for a metering point of another facility', { metering_point_id: 'm9' }, false],
    ['for facility information only', { signed_scope_snapshot: ['facility_information_lookup'] }, false],
    ['of another company', { company_id: '00000000-0000-4000-8000-0000000000ff' }, false],
    ['with contradictory contract fields', { contract_id: 'k2' }, false],
    ['ended', { valid_to: '2026-12-18' }, false],
  ])('%s', async (_name, values, expected) => {
    expect(await has(linked(values))).toBe(expected)
  })

  it('the newest one governs, also when it is revoked', async () => {
    expect(await has(linked(), linked({ id: 'c2', status: 'revoked', revoked_at: '2026-07-01T00:00:00Z', created_at: '2026-07-01T00:00:00Z' }))).toBe(false)
  })
})
