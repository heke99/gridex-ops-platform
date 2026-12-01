// API-56: a saved profile change whose receipt failed is completed by a retry with the
// same key; the keyed receipt is reused instead of being duplicated.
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
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query } }))
vi.mock('@/lib/customer-service/contactChangeTransaction', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/contactChangeTransaction')>(),
  applyCustomerContactChange: m.contactChanges,
}))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: m.applied }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueCustomerDataRequestAutomation: vi.fn() }))
vi.mock('@/lib/customer-portal/db', () => ({ createPortalCompletionCase: m.cases }))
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

function ageLedger() {
  for (const row of m.tables.customer_portal_write_idempotency) row.started_at = new Date(Date.now() - 5 * 60_000).toISOString()
}

beforeEach(() => {
  m.tables = {
    customers: [{ id: CUSTOMER, company_id: COMPANY, customer_type: 'private', email: 'old@example.test', metadata: {}, updated_at: '2026-10-01T00:00:00Z' }],
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_reference: 'facility-synthetic' }],
    customer_portal_completions: [],
    customer_portal_write_idempotency: [],
  }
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

describe('profile-update receipt recovery', () => {
  it('completes the receipt on retry after the saved profile change lost its receipt write', async () => {
    m.failCompletionInsert = 1
    const failed = await send()
    expect(failed.status).toBe(500)
    expect(m.tables.customers[0].email).toBe('new@example.test')

    const retry = await send()
    const body = await retry.json()
    const replay = await send()

    expect(retry.status).toBe(200)
    expect(body.data).toMatchObject({ status: 'accepted', profile_updated: true })
    expect((await replay.json()).data).toEqual(body.data)
    expect(m.contactChanges).toHaveBeenCalledTimes(1)
    expect(m.tables.customer_portal_completions).toHaveLength(1)
    expect(m.tables.customer_portal_completions[0]).toMatchObject({ idempotency_key: KEY, api_client_id: 'synthetic-client', customer_id: CUSTOMER })
  })

  it('returns the stored receipt instead of a second one after an unconfirmed ledger completion', async () => {
    m.failLedgerCompletion = 2
    const uncertain = await send()
    expect(uncertain.status).toBe(503)
    const stored = m.tables.customer_portal_completions[0]

    ageLedger()
    const retry = await send()

    expect(retry.status).toBe(200)
    expect((await retry.json()).data).toMatchObject({ completion_reference: stored.completion_reference, profile_updated: true })
    expect(m.tables.customer_portal_completions).toHaveLength(1)
  })

  it('creates the missing review case once when a submitted receipt was stored without it', async () => {
    m.applied.mockResolvedValue({ status: 'conflict', siteId: SITE, addressHash: 'synthetic-hash', normalized: {}, reason: 'verified_address_conflict' })
    m.failCase = 1
    const facility = { facility_data: { facility_reference: 'facility-synthetic', address: { street: 'Synthetic 1', postal_code: '12345', city: 'Synthetic' } } }
    const failed = await send(facility)
    expect(failed.status).toBe(500)

    const retry = await send(facility)

    expect(retry.status).toBe(200)
    expect((await retry.json()).data).toMatchObject({ status: 'submitted', facility_updated: false, address_result: { status: 'conflict' } })
    expect(m.applied).toHaveBeenCalledTimes(1)
    expect(m.cases).toHaveBeenCalledTimes(2)
    expect(m.tables.customer_portal_completions).toMatchObject([{ linked_case_id: 'case-synthetic' }])
  })
})
