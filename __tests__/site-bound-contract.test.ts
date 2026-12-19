// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7 (uppföljning): callers of
// the facility gate may hand it a contract only when the contract belongs to the
// same company, customer and site. Two companies; synthetic ids.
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

import { siteBoundContractId, soleSiteContractId } from '@/lib/customer-operations/siteBoundContract'

const COMPANY = '00000000-0000-4000-8000-0000000014a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000014b0'
const CUSTOMER = '00000000-0000-4000-8000-0000000014c1'
const OTHER_CUSTOMER = '00000000-0000-4000-8000-0000000014c2'
const SITE = '00000000-0000-4000-8000-0000000014d1'
const OTHER_SITE = '00000000-0000-4000-8000-0000000014d2'
const CONTRACT = '00000000-0000-4000-8000-0000000014e1'
const SECOND = '00000000-0000-4000-8000-0000000014e2'
const FOREIGN = '00000000-0000-4000-8000-0000000014e3'

function contract(id: string, overrides: Row = {}): Row {
  return { id, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, ...overrides }
}

const scope = { companyId: COMPANY, customerId: CUSTOMER, siteId: SITE }

beforeEach(() => {
  state.calls = []
  state.tables = {
    customer_contracts: [
      contract(CONTRACT),
      // The same customer and site ids in another company: never visible here.
      contract(FOREIGN, { company_id: OTHER_COMPANY }),
    ],
  }
})

describe('siteBoundContractId', () => {
  it('returns the contract of this company, customer and site, read inside the company', async () => {
    await expect(siteBoundContractId({ ...scope, contractId: CONTRACT.toUpperCase() })).resolves.toBe(CONTRACT)
    const read = state.calls.find((call) => call.table === 'customer_contracts')
    expect(read?.filters).toEqual(expect.arrayContaining([
      { method: 'eq', column: 'company_id', value: COMPANY },
      { method: 'eq', column: 'customer_id', value: CUSTOMER },
    ]))
  })

  it('ignores a contract of another company', async () => {
    await expect(siteBoundContractId({ ...scope, contractId: FOREIGN })).resolves.toBeNull()
    await expect(siteBoundContractId({ ...scope, companyId: OTHER_COMPANY, contractId: CONTRACT })).resolves.toBeNull()
  })

  it.each([
    ['another site', { customer_site_id: OTHER_SITE, site_id: OTHER_SITE }],
    ['conflicting site columns', { site_id: OTHER_SITE }],
    ['no site', { customer_site_id: null, site_id: null }],
    ['another customer', { customer_id: OTHER_CUSTOMER }],
  ])('ignores a contract on %s', async (_label, overrides) => {
    state.tables.customer_contracts = [contract(CONTRACT, overrides)]
    await expect(siteBoundContractId({ ...scope, contractId: CONTRACT })).resolves.toBeNull()
  })

  it('reads nothing for a missing or malformed contract id', async () => {
    await expect(siteBoundContractId({ ...scope, contractId: null })).resolves.toBeNull()
    await expect(siteBoundContractId({ ...scope, contractId: 'not-a-uuid' })).resolves.toBeNull()
    await expect(siteBoundContractId({ ...scope, siteId: 'not-a-uuid', contractId: CONTRACT })).resolves.toBeNull()
    expect(state.calls).toEqual([])
  })
})

describe('soleSiteContractId', () => {
  it('returns the expected contract when it is the only one of the customer on the site', async () => {
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBe(CONTRACT)
  })

  it('does not count a contract of another company on the same site id', async () => {
    // FOREIGN is in OTHER_COMPANY with the same customer and site ids.
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBe(CONTRACT)
    await expect(soleSiteContractId({ ...scope, expectedContractId: FOREIGN })).resolves.toBeNull()
  })

  it('gives no contract when a second contract is on the site', async () => {
    state.tables.customer_contracts.push(contract(SECOND))
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBeNull()
  })

  it('gives no contract when the second contract names the site in one column only', async () => {
    state.tables.customer_contracts.push(contract(SECOND, { customer_site_id: OTHER_SITE }))
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBeNull()
  })

  it('gives no contract when the expected contract is on another site', async () => {
    state.tables.customer_contracts = [contract(CONTRACT, { customer_site_id: OTHER_SITE, site_id: OTHER_SITE }), contract(SECOND)]
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBeNull()
  })

  it('a contract on another site does not make the site ambiguous', async () => {
    state.tables.customer_contracts.push(contract(SECOND, { customer_site_id: OTHER_SITE, site_id: OTHER_SITE }))
    await expect(soleSiteContractId({ ...scope, expectedContractId: CONTRACT })).resolves.toBe(CONTRACT)
  })

  it('gives no contract without an expected one', async () => {
    await expect(soleSiteContractId({ ...scope, expectedContractId: null })).resolves.toBeNull()
    expect(state.calls).toEqual([])
  })
})
