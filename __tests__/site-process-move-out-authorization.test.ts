// Owner decision 2026-12-19 (20261219590000): a move-out fullmakt gives the
// information rights of a switch fullmakt in the operational check
// (resolveAuthorizationForOperation): facility information from the grid owner,
// and metering data when it also states facility lookup. It never authorizes the
// supplier switch. Related fix (plan row 20v): a stated facility lookup counts as
// metering data here too, as in the shared rule (lib/customers/poaPurposes).
// Two companies: a fullmakt of one never authorizes the other.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/siteProcessContractDb'
import { poaCoverageFromScopes } from '@/lib/customers/poaPurposes'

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
const POA = '44444444-4444-4444-8444-000000000001'
const DOC = '55555555-5555-4555-8555-000000000001'

function seed(company: string, scopes: string[], scopeText = 'move_out') {
  const coverage = poaCoverageFromScopes(scopes)
  db.current!.rows = {
    customer_contracts: [],
    metering_points: [],
    powers_of_attorney: [{
      id: POA, company_id: company, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, contract_id: null, customer_contract_id: null,
      metering_point_id: null, scope: scopeText, status: 'signed', signed_at: '2026-01-01T10:00:00Z', accepted_at: '2026-01-01T10:00:00Z',
      valid_from: '2026-01-01', valid_to: '2027-12-31', valid_until: null, expires_at: null, revoked_at: null,
      signed_scope_snapshot: scopes, scope_summary: { scopes, source: 'partner_uploaded_document', scope_basis: 'partner_declared' },
      fullmakt_snapshot: {}, created_at: '2026-01-01T10:00:00Z',
    }],
    customer_authorization_documents: [{ id: DOC, company_id: company, customer_id: CUSTOMER, site_id: SITE, power_of_attorney_id: POA,
      customer_contract_id: null, status: 'active' }],
    authorization_scopes: [{ id: '66666666-6666-4666-8666-000000000001', company_id: company, customer_id: CUSTOMER, authorization_document_id: DOC,
      status: 'active', revoked_at: null, valid_from: '2026-01-01', valid_to: '2027-12-31',
      covers_grid_owner_data: coverage.coversGridOwnerData, covers_current_supplier_contract: coverage.coversCurrentSupplierContract,
      covers_metering_data: coverage.coversMeteringData }],
  }
}

const resolve = (requiredScope: 'supplier_switch' | 'facility_information' | 'metering_data', companyId = COMPANY) =>
  resolveAuthorizationForOperation({ companyId, customerId: CUSTOMER, siteId: SITE, contractId: null, requiredScope })

beforeEach(() => {
  db.current = createFakeDb()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('a move-out fullmakt in the operational authorization check', () => {
  it('authorizes facility information from the grid owner, in its own company only', async () => {
    seed(COMPANY, ['move_out'])
    const own = await resolve('facility_information')
    expect(own.blockers).toEqual([])
    expect(own).toMatchObject({ allowed: true, powerOfAttorneyId: POA, authorizationId: DOC })
    const other = await resolve('facility_information', OTHER_COMPANY)
    expect(other.allowed).toBe(false)
    expect(other.powerOfAttorneyId).toBeNull()
  })

  it('never authorizes the supplier switch, with or without facility lookup', async () => {
    for (const scopes of [['move_out'], ['move_out', 'facility_information_lookup']]) {
      seed(COMPANY, scopes)
      const result = await resolve('supplier_switch')
      expect(result.allowed).toBe(false)
      expect(result.powerOfAttorneyId).toBeNull()
      expect(result.blockers.map((blocker) => blocker.code)).toContain('valid_site_authorization_missing')
    }
  })

  it('authorizes metering data only when it also states facility lookup', async () => {
    seed(COMPANY, ['move_out'])
    expect((await resolve('metering_data')).allowed).toBe(false)
    seed(COMPANY, ['move_out', 'facility_information_lookup'])
    expect(await resolve('metering_data')).toMatchObject({ allowed: true, powerOfAttorneyId: POA })
    expect((await resolve('metering_data', OTHER_COMPANY)).allowed).toBe(false)
  })
})

describe('plan row 20v: facility lookup counts as metering data, as in the shared rule', () => {
  it('a switch fullmakt with facility lookup authorizes metering data; without it, it does not', async () => {
    seed(COMPANY, ['supplier_switch', 'facility_information_lookup'], 'supplier_switch')
    expect(await resolve('metering_data')).toMatchObject({ allowed: true, powerOfAttorneyId: POA })
    seed(COMPANY, ['supplier_switch'], 'supplier_switch')
    expect((await resolve('metering_data')).allowed).toBe(false)
    seed(OTHER_COMPANY, ['supplier_switch', 'facility_information_lookup'], 'supplier_switch')
    expect((await resolve('metering_data')).allowed).toBe(false)
  })
})

describe('the switch follows the signed list, as the Z03 gate does', () => {
  it('a row with switch scope text but a signed move-out list never authorizes the switch, though its scope covers the contract', async () => {
    // Only a crafted manual upload can store this (the scope column is fixed to supplier_switch there).
    seed(COMPANY, ['move_out'], 'supplier_switch')
    const result = await resolve('supplier_switch')
    expect(result.allowed).toBe(false)
    expect(result.powerOfAttorneyId).toBeNull()
    expect((await resolve('facility_information')).allowed).toBe(true)
    seed(COMPANY, ['supplier_switch', 'facility_information_lookup'], 'supplier_switch')
    expect(await resolve('supplier_switch')).toMatchObject({ allowed: true, powerOfAttorneyId: POA })
  })
})
