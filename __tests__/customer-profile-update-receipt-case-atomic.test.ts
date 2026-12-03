// OPS-1711-14, OPS-1711-18: the API profile-update receipt, review case and link are one
// command; a failed case or link leaves no half-saved receipt, a retry never duplicates the
// case, and a failure after the contact change converges on retry with the same key.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-000000000001'
const CUSTOMER = '00000000-0000-4000-8000-000000000002'
const SITE = '00000000-0000-4000-8000-000000000003'
const KEY = 'synthetic-profile-recovery-001'
const m = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failCompletionInsert: 0,
  failLedgerCompletion: 0,
  failCase: 0,
  failLink: 0,
  failRpc: 0,
  rpcCalls: [] as Row[],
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
      if (table === 'customer_cases' && m.failCase > 0) {
        m.failCase -= 1
        return { data: null, error: { code: '08006', message: 'synthetic case failure' } }
      }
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
    if (mode === 'update' && table === 'customer_portal_completions' && 'linked_case_id' in pending && m.failLink > 0) {
      m.failLink -= 1
      return { data: null, error: { code: '08006', message: 'synthetic link failure' } }
    }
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
// In-memory model of gridex_record_profile_update_receipt_v1 (SQL proven separately): one
// transaction for receipt, case and link, keyed by tenant/client/customer/idempotency key.
async function rpc(name: string, args: Row) {
  m.rpcCalls.push({ name, ...args })
  if (name !== 'gridex_record_profile_update_receipt_v1') return { data: null, error: { code: '42883', message: 'unknown rpc' } }
  if (m.failRpc > 0) { m.failRpc -= 1; return { data: null, error: { code: '08006', message: 'synthetic receipt transaction failure' } } }
  const receipts = m.tables.customer_portal_completions
  const cases = m.tables.customer_cases ?? (m.tables.customer_cases = [])
  let saved = receipts.find(row => row.company_id === args.p_company_id && row.api_client_id === args.p_api_client_id
    && row.customer_id === args.p_customer_id && row.completion_type === 'profile_update' && row.idempotency_key === args.p_idempotency_key)
  const replayed = Boolean(saved)
  if (!saved) {
    saved = { id: `row-${++m.nextId}`, completion_reference: `completion_${m.nextId}`, created_at: '2026-11-01T08:00:00Z',
      company_id: args.p_company_id, api_client_id: args.p_api_client_id, customer_id: args.p_customer_id, site_id: args.p_site_id,
      completion_type: 'profile_update', idempotency_key: args.p_idempotency_key, status: args.p_needs_review ? 'submitted' : 'accepted',
      submitted_payload: args.p_payload, result_payload: args.p_result, linked_case_id: null }
  }
  const pendingCase = saved.status === 'submitted' && !saved.linked_case_id
    ? { id: `case-${++m.nextId}`, company_id: saved.company_id, customer_id: saved.customer_id, metadata: { completionId: saved.id } }
    : null
  if (!replayed) receipts.push(saved)
  if (pendingCase) { cases.push(pendingCase); saved.linked_case_id = pendingCase.id }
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
    ok: true, client: { id: 'synthetic-client', company_id: COMPANY, scopes: ['customer_contact.write', 'customer_facility_data.write'] },
    identity: { id: 'synthetic-identity', customer_id: CUSTOMER }, startedAt: Date.now(),
  }),
  logCustomerPortalSuccess: vi.fn(),
}))

const { POST } = await import('@/app/api/v1/customer/profile-update/route')

function send(body: Row = { profile: { email: 'new@example.test' } }) {
  return POST(new NextRequest('https://synthetic.example/api/v1/customer/profile-update', {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': KEY }, body: JSON.stringify(body),
  }))
}

beforeEach(() => {
  m.tables = {
    customers: [{ id: CUSTOMER, company_id: COMPANY, customer_type: 'private', email: 'old@example.test', metadata: {}, updated_at: '2026-10-01T00:00:00Z' }],
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_reference: 'facility-synthetic' }],
    customer_portal_completions: [],
    customer_portal_write_idempotency: [],
    customer_cases: [],
  }
  m.failLink = 0
  m.failRpc = 0
  m.rpcCalls = []
  m.failCompletionInsert = 0
  m.failLedgerCompletion = 0
  m.failCase = 0
  m.nextId = 0
  m.contactChanges.mockReset().mockImplementation(async (input: { customerPatch: Row }) => {
    Object.assign(m.tables.customers[0], input.customerPatch, { updated_at: '2026-11-01T08:00:00Z' })
  })
  m.applied.mockReset()
  m.cases.mockReset().mockImplementation(async (input: { completionId: string }) => {
    if (m.failCase > 0) { m.failCase -= 1; throw Object.assign(new Error('synthetic case failure'), { code: '08006' }) }
    const completion = m.tables.customer_portal_completions.find(row => row.id === input.completionId)!
    completion.linked_case_id = 'case-synthetic'
    return 'case-synthetic'
  })
})

const facility = { facility_data: { facility_reference: 'facility-synthetic', address: { street: 'Synthetic 1', postal_code: '12345', city: 'Synthetic' } } }
const conflict = { status: 'conflict', siteId: SITE, addressHash: 'synthetic-hash', normalized: {}, reason: 'verified_address_conflict' }

describe('OPS-1711-14 profile-update receipt and review case in one command', () => {
  it('stores receipt, case and link together for a change that needs review', async () => {
    m.applied.mockResolvedValue(conflict)
    const response = await send(facility)
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({ status: 'submitted', facility_updated: false })
    expect(m.tables.customer_portal_completions).toHaveLength(1)
    expect(m.tables.customer_cases).toHaveLength(1)
    expect(m.tables.customer_portal_completions[0].linked_case_id).toBe(m.tables.customer_cases[0].id)
    expect(m.rpcCalls).toMatchObject([{ name: 'gridex_record_profile_update_receipt_v1', p_company_id: COMPANY,
      p_api_client_id: 'synthetic-client', p_customer_id: CUSTOMER, p_idempotency_key: KEY, p_site_id: SITE, p_needs_review: true }])
  })

  it('never leaves a receipt without its case, and a retry after a failed link creates one case', async () => {
    m.applied.mockResolvedValue(conflict)
    m.failLink = 1
    m.failRpc = 1
    const failed = await send(facility)
    expect(failed.status).toBe(500)
    expect(m.tables.customer_portal_completions.filter(row => row.status === 'submitted' && !row.linked_case_id)).toEqual([])

    const retry = await send(facility)
    expect(retry.status).toBe(200)
    expect(m.tables.customer_cases).toHaveLength(1)
    expect(m.tables.customer_portal_completions).toMatchObject([{ linked_case_id: m.tables.customer_cases[0].id }])
  })

  it('stores an accepted receipt without a case', async () => {
    const response = await send()
    expect((await response.json()).data).toMatchObject({ status: 'accepted', profile_updated: true })
    expect(m.tables.customer_cases).toEqual([])
    expect(m.rpcCalls).toMatchObject([{ p_needs_review: false, p_site_id: null }])
  })
})

describe('OPS-1711-18 failure after the contact change', () => {
  it('converges on retry with the same key: one contact change, one receipt, address applied', async () => {
    m.applied.mockRejectedValueOnce(Object.assign(new Error('synthetic address failure'), { code: '08006' }))
      .mockResolvedValue({ status: 'updated', siteId: SITE, addressHash: 'synthetic-hash', normalized: {} })
    const body = { profile: { email: 'new@example.test' }, ...facility }
    const failed = await send(body)
    expect(failed.status).toBe(500)
    expect(m.tables.customers[0].email).toBe('new@example.test')
    expect(m.tables.customer_portal_completions).toEqual([])

    const retry = await send(body)
    expect(retry.status).toBe(200)
    expect((await retry.json()).data).toMatchObject({ status: 'accepted', profile_updated: true, facility_updated: true,
      address_result: { status: 'updated' } })
    expect(m.contactChanges).toHaveBeenCalledTimes(1)
    expect(m.tables.customer_portal_completions).toHaveLength(1)
    expect((await (await send(body)).json()).data.completion_reference).toBe(m.tables.customer_portal_completions[0].completion_reference)
  })
})
