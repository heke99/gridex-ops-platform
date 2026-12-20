// Plan row 3v (samlad åtgärdsplan 2026-12-19, section 13): without a contract
// the site process context chose the newest signed-or-later fullmakt, so a newer
// revoked or expired version ended the chain while the readiness view
// (sitePoaReadiness.server.ts) picked the newest usable one. Now both pick the
// newest usable fullmakt; a revoked or expired one never decides. A
// contract-bound operation keeps the Z03 gate rule (the newest relevant version
// governs whatever its status). Two companies: another company's fullmakt is
// never chosen.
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
const CONTRACT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const poaId = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`
const docId = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`

function poa(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: poaId(n), company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE,
    contract_id: null, customer_contract_id: null, metering_point_id: null,
    scope: 'supplier_switch', status: 'signed', signed_at: '2026-01-01T10:00:00Z', accepted_at: '2026-01-01T10:00:00Z',
    valid_from: '2026-01-01', valid_to: '2027-12-31', valid_until: null, expires_at: null, revoked_at: null,
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    scope_summary: { scopes: ['supplier_switch', 'facility_information_lookup'] }, fullmakt_snapshot: {},
    created_at: `2026-0${n}-01T10:00:00Z`,
    ...extra,
  }
}
const doc = (n: number, extra: Record<string, unknown> = {}) => ({
  id: docId(n), company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, power_of_attorney_id: poaId(n),
  customer_contract_id: null, status: 'active', ...extra,
})
const scope = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`, company_id: COMPANY, customer_id: CUSTOMER,
  authorization_document_id: docId(n), status: 'active', revoked_at: null, valid_from: '2026-01-01', valid_to: '2027-12-31',
  covers_current_supplier_contract: true, covers_grid_owner_data: true, covers_metering_data: true, ...extra,
})

function seed(poas: Array<Record<string, unknown>>, docs: Array<Record<string, unknown>>, scopes: Array<Record<string, unknown>>) {
  db.current!.rows = {
    customer_contracts: [{ id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, metering_point_id: null, status: 'signed' }],
    metering_points: [],
    powers_of_attorney: poas,
    customer_authorization_documents: docs,
    authorization_scopes: scopes,
  }
}

const resolve = (input: { companyId?: string; contractId?: string | null; requiredScope?: 'facility_information' | 'supplier_switch' } = {}) =>
  resolveAuthorizationForOperation({
    companyId: input.companyId ?? COMPANY, customerId: CUSTOMER, siteId: SITE,
    contractId: input.contractId ?? null, requiredScope: input.requiredScope ?? 'facility_information',
  })

beforeEach(() => {
  db.current = createFakeDb()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('site process context without a contract picks the newest usable fullmakt', () => {
  it('a newer revoked fullmakt does not end the chain; the older valid one decides', async () => {
    seed([poa(1), poa(2, { status: 'revoked', revoked_at: '2026-06-01T00:00:00Z' })], [doc(1), doc(2)], [scope(1), scope(2)])
    for (const requiredScope of ['facility_information', 'supplier_switch'] as const) {
      const result = await resolve({ requiredScope })
      expect(result.blockers).toEqual([])
      expect(result).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(1), authorizationId: docId(1) })
      expect(result.evidence.governing_power_of_attorney_id).toBe(poaId(1))
    }
  })

  it('a newer signed but revoked-by-timestamp fullmakt does not decide either', async () => {
    seed([poa(1), poa(2, { revoked_at: '2026-06-01T00:00:00Z' })], [doc(1), doc(2)], [scope(1), scope(2)])
    expect(await resolve()).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(1) })
  })

  it('a newer expired fullmakt does not decide; the older valid one does', async () => {
    seed([poa(1), poa(2, { valid_from: '2026-01-01', valid_to: '2026-11-30' })], [doc(1), doc(2)], [scope(1), scope(2)])
    expect(await resolve()).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(1) })
  })

  it('a newer usable fullmakt wins over an older usable one', async () => {
    seed([poa(1), poa(2)], [doc(1), doc(2)], [scope(1), scope(2)])
    expect(await resolve()).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(2), authorizationId: docId(2) })
  })

  it('with only revoked or expired fullmakter nothing is allowed and the newest rejection is recorded', async () => {
    seed([poa(1, { valid_to: '2026-06-30' }), poa(2, { status: 'revoked', revoked_at: '2026-06-01T00:00:00Z' })], [doc(1), doc(2)], [scope(1), scope(2)])
    const result = await resolve()
    expect(result.allowed).toBe(false)
    expect(result.powerOfAttorneyId).toBeNull()
    expect(result.blockers.map((b) => b.code)).toEqual(['valid_site_authorization_missing'])
    expect(result.evidence).toMatchObject({ governing_power_of_attorney_id: poaId(2), governing_rejection: 'revoked' })
  })

  it('never picks another company\'s newer valid fullmakt (two companies)', async () => {
    seed(
      [poa(1, { status: 'revoked', revoked_at: '2026-06-01T00:00:00Z' }), poa(2, { company_id: OTHER_COMPANY })],
      [doc(1), doc(2, { company_id: OTHER_COMPANY })],
      [scope(1), scope(2, { company_id: OTHER_COMPANY })],
    )
    const own = await resolve()
    expect(own.allowed).toBe(false)
    expect(own.powerOfAttorneyId).toBeNull()
    const other = await resolve({ companyId: OTHER_COMPANY })
    expect(other).toMatchObject({ allowed: true, powerOfAttorneyId: poaId(2) })
  })
})

describe('contract-bound operation keeps the Z03 gate rule', () => {
  it('a newer revoked fullmakt for the contract still governs the chain', async () => {
    const bound = { contract_id: CONTRACT, customer_contract_id: CONTRACT }
    seed([poa(1, bound), poa(2, { ...bound, status: 'revoked', revoked_at: '2026-06-01T00:00:00Z' })],
      [doc(1, { customer_contract_id: CONTRACT }), doc(2, { customer_contract_id: CONTRACT })], [scope(1), scope(2)])
    const result = await resolve({ contractId: CONTRACT, requiredScope: 'supplier_switch' })
    expect(result.allowed).toBe(false)
    expect(result.evidence).toMatchObject({ governing_power_of_attorney_id: poaId(2), governing_rejection: 'revoked' })
  })
})
