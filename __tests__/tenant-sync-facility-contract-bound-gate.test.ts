// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7 (uppföljning): tenant
// facility sync hands the customer's contract to the customer data enqueue
// (and so the facility gate) only when it is the customer's sole contract on
// exactly the synced site. Another site, a second contract or another company
// keeps the old contract-less gate. Two companies; synthetic ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import { parseTenantCustomerSyncPayload } from '@/lib/customer-portal/customerSyncContract'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, enqueue: vi.fn(), siteFromAddress: vi.fn() }))

function query(table: string) {
  if (!Object.hasOwn(io.tables, table)) throw new Error(`Unexpected table: ${table}`)
  const filters: Array<(row: Row) => boolean> = []
  let maximum = Infinity
  let patch: Row | null = null
  const matching = () => io.tables[table].filter((row) => filters.every((filter) => filter(row))).slice(0, maximum)
  const port = {
    select: () => port,
    eq: (field: string, value: unknown) => { filters.push((row) => row[field] === value); return port },
    or: (expression: string) => {
      // Only the `a.eq.x,b.eq.y` form the module under test uses.
      const terms = expression.split(',').map((term) => term.split('.eq.'))
      filters.push((row) => terms.some(([field, value]) => row[field] === value))
      return port
    },
    order: () => port,
    limit: (value: number) => { maximum = value; return port },
    update: (value: Row) => { patch = value; return port },
    maybeSingle: async () => {
      const rows = matching()
      if (patch) rows.forEach((row) => Object.assign(row, patch))
      return { data: rows[0] ?? null, error: null }
    },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => {
      const rows = matching()
      if (patch) rows.forEach((row) => Object.assign(row, patch))
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }
  return port
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc: () => { throw new Error('Unexpected rpc') } } }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async () => undefined }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ createOrUpdateCustomerSiteFromAddress: io.siteFromAddress }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueCustomerDataRequestAutomation: io.enqueue }))
vi.mock('@/lib/customer-portal/customerResolver', () => ({ isMissingPortalSchemaError: () => false }))

import { syncTenantCustomerRecords, type TenantCustomerSyncPayload } from '@/lib/customer-portal/tenantSync'

const COMPANY = '00000000-0000-4000-8000-0000000014f1'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000014f2'
const CUSTOMER = '00000000-0000-4000-8000-0000000014f3'
const SITE = '00000000-0000-4000-8000-0000000014f4'
const OTHER_SITE = '00000000-0000-4000-8000-0000000014f5'
const CONTRACT = '00000000-0000-4000-8000-0000000014f6'
const SECOND = '00000000-0000-4000-8000-0000000014f7'

function contract(id: string, overrides: Row = {}): Row {
  return { id, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, metering_point_id: null,
    website_application_id: null, legal_bundle_version_id: null, created_at: '2026-12-01T00:00:00Z', ...overrides }
}

function client(companyId = COMPANY) {
  return { id: 'synthetic-client', company_id: companyId } as IntegrationApiClient
}

function identity(companyId = COMPANY) {
  return {
    id: null, company_id: companyId, customer_id: CUSTOMER, external_customer_id: 'synthetic-external', email: null,
    customer_number: 'synthetic-number', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
    match_method: 'external_customer_id', provider: null, customer: { id: CUSTOMER, company_id: companyId, status: 'active' },
  } as unknown as LinkedPortalIdentity
}

const payload = () => parseTenantCustomerSyncPayload({
  external_customer_id: 'synthetic-external',
  facility_data: [{ address: { street: 'Syntetgatan 1', postal_code: '11122', city: 'Stockholm' } }],
}) as TenantCustomerSyncPayload

function sync(companyId = COMPANY) {
  return syncTenantCustomerRecords({ client: client(companyId), identity: identity(companyId), payload: payload() })
}

function enqueued(): Row {
  expect(io.enqueue).toHaveBeenCalledOnce()
  return io.enqueue.mock.calls[0][0] as Row
}

beforeEach(() => {
  vi.clearAllMocks()
  io.enqueue.mockResolvedValue({ id: 'synthetic-job' })
  io.siteFromAddress.mockImplementation(async (input: { companyId: string }) => ({
    siteId: input.companyId === COMPANY ? SITE : OTHER_SITE, address: { status: 'updated' },
  }))
  io.tables = {
    customer_contracts: [contract(CONTRACT)],
    website_customer_applications: [],
    customer_sites: [
      { id: SITE, company_id: COMPANY, customer_id: CUSTOMER },
      { id: OTHER_SITE, company_id: OTHER_COMPANY, customer_id: CUSTOMER },
    ],
    metering_points: [],
  }
})

describe('tenant facility sync and the facility gate contract', () => {
  it('passes the customer\'s sole contract on the synced site', async () => {
    await sync()
    expect(enqueued()).toEqual({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, meteringPointId: null, contractId: CONTRACT })
  })

  it('passes no contract when the latest contract is on another site', async () => {
    io.tables.customer_contracts = [contract(CONTRACT, { customer_site_id: OTHER_SITE, site_id: OTHER_SITE })]
    await sync()
    expect(enqueued()).not.toHaveProperty('contractId')
  })

  it('passes no contract when a second contract is on the synced site', async () => {
    io.tables.customer_contracts.push(contract(SECOND, { created_at: '2026-11-01T00:00:00Z' }))
    await sync()
    expect(enqueued()).not.toHaveProperty('contractId')
  })

  it('reads the site\'s contracts inside the syncing company only', async () => {
    const THIRD = '00000000-0000-4000-8000-0000000014f8'
    io.tables.customer_contracts = [
      contract(SECOND, { company_id: OTHER_COMPANY, customer_site_id: OTHER_SITE, site_id: OTHER_SITE }),
      // Same customer and site ids in this company: would make the other
      // company's site ambiguous if the read crossed the tenant line.
      contract(THIRD, { customer_site_id: OTHER_SITE, site_id: OTHER_SITE, created_at: '2026-12-02T00:00:00Z' }),
    ]
    await sync(OTHER_COMPANY)
    expect(enqueued()).toEqual({ companyId: OTHER_COMPANY, customerId: CUSTOMER, siteId: OTHER_SITE, meteringPointId: null, contractId: SECOND })
  })
})
