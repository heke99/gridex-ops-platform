// AUD-API-2026-12-02 F3: when the approval e-mail cannot be queued, requestCustomerIdentityChange
// embeds the underlying error text (database/provider message) in IdentityChangeError. The Staff
// API returned that text verbatim to the external caller. The status and code stay; the text is
// replaced by a fixed message and the cause is only logged by code.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, failure: null as null | { code: string; message: string; status: number } }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'customer_portal_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const terminal = async () => {
    if (action === 'insert') { m.row = { ...payload, id: 'ledger_synthetic' }; return { data: m.row, error: null } }
    if (action === 'update') { Object.assign(m.row!, payload); return { data: { id: 'ledger_synthetic' }, error: null } }
    return { data: m.row, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq() { return builder },
    is() { return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))

const COMPANY = '0000000a-0000-4000-8000-000000000000'
const CUSTOMER = '000000d1-0000-4000-8000-000000000000'
vi.mock('@/lib/staff-api/customers', async (original) => ({
  ...await original<typeof import('@/lib/staff-api/customers')>(),
  findStaffCustomer: async () => ({ id: CUSTOMER, company_id: COMPANY, customer_type: 'private' }),
}))
vi.mock('@/lib/customer-service/identityChange', async (original) => {
  const actual = await original<typeof import('@/lib/customer-service/identityChange')>()
  return {
    ...actual,
    requestCustomerIdentityChange: async () => {
      if (m.failure) throw new actual.IdentityChangeError(m.failure.code, m.failure.message, m.failure.status)
      return { status: 'applied', requestId: '000000e1-0000-4000-8000-000000000000' }
    },
  }
})
vi.mock('@/lib/staff-api/http', async (original) => {
  const actual = await original<typeof import('@/lib/staff-api/http')>()
  return {
    ...actual,
    withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Row) => Promise<Response>) => {
      try {
        return await handler({ companyId: COMPANY, actorUserId: '0000057a-0000-4000-8000-000000000000', apiClientId: '00000ca1-0000-4000-8000-000000000000', permissions: ['customers.write'], startedAt: Date.now() })
      } catch (error) { return actual.staffApiError(error) }
    },
  }
})

import { postStaffCustomerIdentityChange } from '@/lib/staff-api/customerHandlers'

function call() {
  return postStaffCustomerIdentityChange(new NextRequest('https://ops.example.invalid/api/v1/staff/customers/x/identity-change', {
    method: 'POST',
    headers: { 'idempotency-key': 'synthetic_identity_key_0001', 'content-type': 'application/json' },
    body: JSON.stringify({ field: 'personal_number', new_value: '811218-9876', reason: 'Fel nummer registrerat' }),
  }), { params: Promise.resolve({ ref: 'customer_synthetic_reference_000000' }) })
}

beforeEach(() => { m.row = null; m.failure = null; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('Staff identity change hides the e-mail failure cause', () => {
  it('returns 503 identity_change_email_failed without the database text', async () => {
    m.failure = { code: 'identity_change_email_failed', status: 503,
      message: 'Godkännandemejlet kunde inte skickas: duplicate key value violates unique constraint "email_outbox_company_id_idempotency_key_key"' }
    const response = await call()
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.error.code).toBe('identity_change_email_failed')
    expect(body.error.message).not.toMatch(/duplicate key|constraint|email_outbox/)
    expect(body.error.message).toMatch(/Godkännandemejlet kunde inte skickas/)
  })

  it('keeps the domain message for business rejections', async () => {
    m.failure = { code: 'identity_change_already_pending', status: 409,
      message: 'Det finns redan en begäran som väntar på kundens godkännande. Avbryt den först.' }
    const response = await call()
    expect(response.status).toBe(409)
    expect((await response.json()).error.message).toBe(m.failure.message)
  })
})
