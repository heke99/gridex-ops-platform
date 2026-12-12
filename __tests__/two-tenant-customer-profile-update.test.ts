// Two-tenant matrix CUS-16: POST /api/v1/customer/profile-update resolves the
// facility and the customer inside the calling integration client's company and
// the portal identity's customer. A portal customer of company B who names the
// facility reference of a company A customer gets 404 before any write; neither
// the A site address nor the A customer profile changes. The synthetic
// PostgREST fake is the one used by customer-profile-update-receipt-recovery.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY_A = '16160000-0000-4000-8000-00000000000a'
const COMPANY_B = '16160000-0000-4000-8000-00000000000b'
const CUSTOMER_A = '16160000-0000-4000-8000-0000000000a1'
const CUSTOMER_B = '16160000-0000-4000-8000-0000000000b1'
const SITE_A = '16160000-0000-4000-8000-0000000000a2'
const SITE_B = '16160000-0000-4000-8000-0000000000b2'
const m = vi.hoisted(() => ({
  tenant: 'b' as 'a' | 'b',
  tables: {} as Record<string, Row[]>,
  failCompletionInsert: 0,
  failLedgerCompletion: 0,
  failCase: 0,
  contactChanges: vi.fn(),
  applied: vi.fn(),
  cases: vi.fn(),
  nextId: 0,
}))

function query(table: string) {
  let mode: 'select' | 'insert' | 'update' = 'select'
  let pending: Row = {}
  const filters: Array<(row: Row) => boolean> = []
  const run = async () => {
    const rows = m.tables[table] ?? (m.tables[table] = [])
    if (mode === 'insert') {
      if (table === 'customer_portal_completions' && m.failCompletionInsert > 0) {
        m.failCompletionInsert -= 1
        return { data: null, error: { code: '08006', message: 'synthetic receipt connection failure' } }
      }
      const unique = table === 'customer_portal_write_idempotency'
        ? ['company_id', 'api_client_id', 'customer_id', 'route', 'idempotency_key']
        : table === 'customer_portal_completions' && pending.completion_type === 'profile_update' && pending.idempotency_key
          ? ['company_id', 'api_client_id', 'customer_id', 'completion_type', 'idempotency_key']
          : null
      if (unique && rows.some(row => unique.every(field => row[field] === pending[field]))) return { data: null, error: { code: '23505' } }
      const row = {
        id: `row-${++m.nextId}`, created_at: '2026-11-01T08:00:00Z',
        ...(table === 'customer_portal_completions' ? { completion_reference: `completion_${m.nextId}`, linked_case_id: null } : {}),
        ...pending,
      }
      rows.push(row)
      return { data: row, error: null }
    }
    const matched = rows.filter(row => filters.every(filter => filter(row)))
    if (mode === 'update') {
      if (table === 'customer_portal_write_idempotency' && pending.status === 'completed' && m.failLedgerCompletion > 0) {
        m.failLedgerCompletion -= 1
        return { data: null, error: { code: '08006', message: 'synthetic ledger failure' } }
      }
      matched.forEach(row => Object.assign(row, pending))
    }
    return { data: matched[0] ?? null, error: null }
  }
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return b },
    is: (field: string, value: unknown) => { filters.push(row => (row[field] ?? null) === value); return b },
    insert: (value: Row) => { mode = 'insert'; pending = value; return b },
    update: (value: Row) => { mode = 'update'; pending = value; return b },
    delete: () => b,
    maybeSingle: run,
    single: run,
    then: (resolve: (value: unknown) => unknown) => run().then(resolve),
  }
  return b
}

vi.mock('server-only', () => ({}))
// OPS-1711-14: receipt, case and link are one command (SQL: gridex_record_profile_update_receipt_v1).
// A failure inside the command stores nothing; a stored legacy submitted receipt gets its case once.
async function rpc(name: string, args: Row) {
  if (name !== 'gridex_record_profile_update_receipt_v1') return { data: null, error: { code: '42883' } }
  const rows = m.tables.customer_portal_completions
  let saved = rows.find(row => row.company_id === args.p_company_id && row.api_client_id === args.p_api_client_id
    && row.customer_id === args.p_customer_id && row.completion_type === 'profile_update' && row.idempotency_key === args.p_idempotency_key)
  const replayed = Boolean(saved)
  if (!saved && m.failCompletionInsert > 0) {
    m.failCompletionInsert -= 1
    return { data: null, error: { code: '08006', message: 'synthetic receipt connection failure' } }
  }
  if (!saved) {
    saved = { id: `row-${++m.nextId}`, completion_reference: `completion_${m.nextId}`, created_at: '2026-11-01T08:00:00Z', linked_case_id: null,
      company_id: args.p_company_id, api_client_id: args.p_api_client_id, customer_id: args.p_customer_id, site_id: args.p_site_id,
      completion_type: 'profile_update', idempotency_key: args.p_idempotency_key, status: args.p_needs_review ? 'submitted' : 'accepted',
      submitted_payload: args.p_payload, result_payload: args.p_result }
  }
  if (saved.status === 'submitted' && !saved.linked_case_id) {
    if (m.failCase > 0) { m.failCase -= 1; return { data: null, error: { code: '08006', message: 'synthetic case failure' } } }
    m.cases(saved.id)
    saved.linked_case_id = 'case-synthetic'
  }
  if (!replayed) rows.push(saved)
  return { data: { ...saved, replayed }, error: null }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc } }))
vi.mock('@/lib/customer-service/contactChangeTransaction', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/contactChangeTransaction')>(),
  applyCustomerContactChange: m.contactChanges,
}))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: m.applied }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueCustomerDataRequestAutomation: vi.fn() }))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({ ...await original<typeof import('@/lib/integrations/apiAuth')>(), logIntegrationApiRequest: vi.fn(), currentIntegrationApiResponseContext: () => null }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { id: `client-of-${m.tenant}`, company_id: m.tenant === 'a' ? COMPANY_A : COMPANY_B,
      scopes: ['customer_contact.write', 'customer_facility_data.write'] },
    identity: { id: `identity-of-${m.tenant}`, customer_id: m.tenant === 'a' ? CUSTOMER_A : CUSTOMER_B }, startedAt: Date.now(),
  }),
  logCustomerPortalSuccess: vi.fn(),
}))

let POST: typeof import('@/app/api/v1/customer/profile-update/route').POST
beforeAll(async () => {
  ({ POST } = await import('@/app/api/v1/customer/profile-update/route'))
}, 120_000)

let keySerial = 0
function send(tenant: 'a' | 'b', body: Row) {
  m.tenant = tenant
  return POST(new NextRequest('https://synthetic.example/api/v1/customer/profile-update', {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': `two-tenant-profile-${++keySerial}` },
    body: JSON.stringify(body),
  }))
}

const facility = (reference: string) => ({
  facility_data: { facility_reference: reference, address: { street: 'Synthetic 1', postal_code: '12345', city: 'Synthetic' } },
})

beforeEach(() => {
  m.tables = {
    customers: [
      { id: CUSTOMER_A, company_id: COMPANY_A, customer_type: 'private', email: 'a@example.test', metadata: {}, updated_at: '2026-10-01T00:00:00Z' },
      { id: CUSTOMER_B, company_id: COMPANY_B, customer_type: 'private', email: 'b@example.test', metadata: {}, updated_at: '2026-10-01T00:00:00Z' },
    ],
    customer_sites: [
      { id: SITE_A, company_id: COMPANY_A, customer_id: CUSTOMER_A, facility_reference: 'facility-of-a' },
      { id: SITE_B, company_id: COMPANY_B, customer_id: CUSTOMER_B, facility_reference: 'facility-of-b' },
    ],
    customer_portal_completions: [],
    customer_portal_write_idempotency: [],
  }
  m.nextId = 0
  m.contactChanges.mockReset().mockResolvedValue(undefined)
  m.applied.mockReset().mockResolvedValue({ status: 'updated', addressHash: 'synthetic-hash', normalized: {} })
  m.cases.mockReset()
})

describe('CUS-16 customer profile-update', () => {
  it('returns 404 to a company B customer naming the facility of a company A customer, before any write', async () => {
    const response = await send('b', { ...facility('facility-of-a'), profile: { email: 'changed@example.test' } })
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'resource_not_found' } })
    expect(m.applied).not.toHaveBeenCalled()
    expect(m.contactChanges).not.toHaveBeenCalled()
    expect(m.tables.customer_portal_completions).toEqual([])
  })

  it('applies a company B profile change only to customer B in company B', async () => {
    const response = await send('b', { profile: { email: 'changed@example.test' } })
    expect(response.status).toBe(200)
    expect(m.contactChanges).toHaveBeenCalledOnce()
    expect(m.contactChanges.mock.calls[0][0]).toMatchObject({ companyId: COMPANY_B, customerId: CUSTOMER_B })
  })

  it('updates the A facility for the company A customer (positive control)', async () => {
    const response = await send('a', facility('facility-of-a'))
    expect(response.status).toBe(200)
    expect(m.applied).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY_A, customerId: CUSTOMER_A, siteId: SITE_A }))
  })
})
